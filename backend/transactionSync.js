// "Transaksi online": every booth sends its sessions (kiosk and Kasir) to the owner's notification
// server (ignos-notify, POST /api/v1/transactions), so the owner sees all branches and booths from
// home. Sent: what the owner page needs, including the customer's name and WhatsApp number and the
// Drive link (the server keeps the link 7 days, encrypted, owner-only). Never photos.
//
// Nothing is queued per event: every minute the booth compares its sessions with what it sent last
// (a hash per session in data/transaction-sync.json) and sends what is new or changed (payment
// recorded, Drive upload done) plus the ids of deleted sessions. Offline time just means a bigger
// batch later. Keep the payload in sync with ignos-notify app/Support/TransactionNormalizer.php.
import crypto from "crypto";
import fs from "fs";
import { writeJsonAtomic } from "./safety.js";
import { reportPeople, reportPrints, reportSoftcopy, nonNegative } from "./pricing.js";

export const SYNC_EVERY_MS = 60_000;
export const BATCH_SIZE = 100;
// Sessions older than this are not sent (first sync of an old kiosk sends only recent history).
export const SYNC_DAYS = 60;
const TOKEN_HEADER = "X-Pocip-Token";

const DRIVE_STATUS = {
  uploaded: "uploaded", archive_pending: "uploaded",
  upload_failed: "failed",
  queued: "waiting", ready: "waiting", offline_pending: "waiting", staging: "waiting",
};

/** 0812… / 62812… / +62 812… → 62812…, or null. */
export function cleanPhone(value) {
  let d = String(value || "").replace(/\D/g, "");
  if (d.startsWith("0")) d = "62" + d.slice(1);
  else if (d.startsWith("8")) d = "62" + d;
  return /^628\d{7,11}$/.test(d) ? d : null;
}

/**
 * The Instagram usernames a customer typed for the free softcopy (Story): "@Dewa.Ayu " → "Dewa.Ayu".
 * Kept as typed otherwise (the owner checks the Story by hand); empty ones and repeats are dropped,
 * at most 10 of at most 40 characters.
 */
export function cleanInstagram(list) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const v of list) {
    if (typeof v !== "string") continue;
    const name = v.replace(/[\u0000-\u001f\u007f]/g, "").trim().replace(/^@+/, "").trim().slice(0, 40);
    if (name && !out.some((o) => o.toLowerCase() === name.toLowerCase())) out.push(name);
    if (out.length >= 10) break;
  }
  return out;
}

/** The record sent for one session of data/sessions.json. */
export function buildTransaction(s, { booth = null } = {}) {
  const prints = reportPrints(s);
  const isKiosk = s.source !== "cashier";
  const softcopy = isKiosk ? reportSoftcopy(s) : null;
  // Only for the free softcopy, and only when there are any: adding the field to every record would
  // change the hash of every session already sent and make the booth send them all again.
  const instagram = softcopy?.free ? cleanInstagram(s.instagramUsernames) : [];
  return {
    id: String(s.id),
    timestamp: s.timestamp,
    booth,
    source: isKiosk ? "kiosk" : "cashier",
    customerName: s.customerName && s.customerName !== "Customer" ? String(s.customerName) : null,
    customerPhone: cleanPhone(s.customerPhone),
    // A session "hanya add-on" photographs nobody: 0, not 1 (its record is sent again once).
    peopleCount: reportPeople(s),
    coupleMode: Boolean(s.coupleMode),
    joinedBonus: Boolean(s.joinedBonus),
    softcopyType: softcopy ? (softcopy.free ? "story_free" : softcopy.paid ? "paid" : null) : null,
    softcopyCharge: softcopy?.revenue || 0,
    // Only for services of the booking web, for the same reason.
    ...(s.serviceName ? { serviceName: String(s.serviceName).slice(0, 80) } : {}),
    // An addition to a finished session: the panel shows both as one visit.
    ...(s.extraOf ? { extraOf: String(s.extraOf) } : {}),
    ...(instagram.length ? { instagramUsernames: instagram } : {}),
    prints: { regular: prints.regular, bonus: prints.bonus },
    a4Count: nonNegative(s.a4Count),
    addons: (Array.isArray(s.miscAddons) ? s.miscAddons : []).map((a) => ({ name: String(a.name || "Addon"), qty: Number(a.qty) || 1, price: nonNegative(a.price) })),
    basePrice: nonNegative(s.basePrice),
    addonsTotal: nonNegative(s.totalAddonsPrice),
    totalPrice: nonNegative(s.totalPrice),
    paymentMethod: ["cash", "qris", "transfer"].includes(s.paymentMethod) ? s.paymentMethod : null,
    // When the cash went into the drawer (Buka & tutup kasir). Only for payments taken here, for the same reason.
    ...(s.payment?.method && s.payment.paidAt ? { paidAt: s.payment.paidAt } : {}),
    // Payments that were taken back, for the owner. Only when there are any, for the same reason.
    ...(s.paymentVoids?.length ? { paymentVoids: s.paymentVoids.map((v) => ({ at: v.at, ...(v.paidAt ? { paidAt: v.paidAt } : {}), method: v.method ?? null, amount: nonNegative(v.amount), reason: String(v.reason || "").slice(0, 160) })) } : {}),
    driveStatus: isKiosk ? DRIVE_STATUS[s.driveStatus] || null : null,
    driveLink: s.driveWebViewLink || null,
  };
}

const hashOf = (tx) => crypto.createHash("sha256").update(JSON.stringify(tx)).digest("hex").slice(0, 24);

/** Which server (and branch token) the sync state belongs to; the token itself is not stored. */
export const targetOf = (config) =>
  crypto.createHash("sha256").update(`${String(config.url).replace(/\/+$/, "")}\n${config.token}`).digest("hex").slice(0, 24);

export function createTransactionSync(file, { now = Date.now } = {}) {
  // `sent` only describes the server it was sent to (`target`). Another server (moved from a test
  // server, reconnected with a new branch token) starts empty, so every session is sent again.
  const read = (target) => {
    let state = null;
    try {
      state = JSON.parse(fs.readFileSync(file, "utf8"));
    } catch {}
    if (!state || typeof state.sent !== "object" || state.target !== target) return { target, sent: {} };
    return state;
  };
  return {
    /** What has to be sent now: changed/new records (at most BATCH_SIZE) and deleted ids. */
    pending(sessions, { booth, target } = {}) {
      const { sent } = read(target);
      const since = now() - SYNC_DAYS * 86_400_000;
      const current = new Map();
      const changed = [];
      for (const s of sessions) {
        if (!s?.id || !s.timestamp || !(Date.parse(s.timestamp) >= since)) continue;
        const tx = buildTransaction(s, { booth });
        const hash = hashOf(tx);
        current.set(tx.id, hash);
        if (sent[tx.id] !== hash) changed.push({ tx, hash });
      }
      const all = new Set(sessions.map((s) => s?.id && String(s.id)));
      const deleted = Object.keys(sent).filter((id) => !all.has(id));
      return { target, changed: changed.slice(0, BATCH_SIZE), deleted: deleted.slice(0, BATCH_SIZE), more: changed.length > BATCH_SIZE };
    },
    /** Remember what the server accepted. */
    markSent({ target, changed, deleted }) {
      const state = read(target);
      for (const { tx, hash } of changed) state.sent[tx.id] = hash;
      for (const id of deleted) delete state.sent[id];
      writeJsonAtomic(file, state);
    },
  };
}

export async function sendTransactions({ config, transactions, deleted, fetchImpl = fetch, timeoutMs = 20_000 }) {
  const res = await fetchImpl(`${config.url}/api/v1/transactions`, {
    method: "POST",
    headers: { [TOKEN_HEADER]: config.token, Accept: "application/json", "Content-Type": "application/json" },
    body: JSON.stringify({ transactions, deleted }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.success === false) throw new Error(data.error || `Server notifikasi menjawab HTTP ${res.status}.`);
  return data;
}

/**
 * Every minute: send what changed. getConfig() → {url, token} or null (not connected: nothing to do).
 * Sends further batches right away while there is more (first sync of a busy booth).
 */
export function startTransactionSync({ sync, getConfig, getSessions, getBooth, send = sendTransactions, intervalMs = SYNC_EVERY_MS, setRepeat = setInterval, log = console }) {
  let running = false;
  let lastError = null;
  const run = async () => {
    if (running) return;
    running = true;
    try {
      const config = getConfig();
      if (!config?.url || !config?.token) return;
      for (let round = 0; round < 20; round++) {
        const batch = sync.pending(getSessions(), { booth: getBooth(), target: targetOf(config) });
        if (!batch.changed.length && !batch.deleted.length) break;
        await send({ config, transactions: batch.changed.map((c) => c.tx), deleted: batch.deleted });
        sync.markSent(batch);
        if (!batch.more) break;
      }
      if (lastError) log.log("[transaksi] Kirim transaksi ke server owner kembali normal.");
      lastError = null;
    } catch (err) {
      if (err.message !== lastError) log.warn(`[transaksi] Gagal mengirim transaksi (dicoba lagi tiap menit): ${err.message}`);
      lastError = err.message;
    } finally {
      running = false;
    }
  };
  setTimeout(run, 5_000);
  return { timer: setRepeat(run, intervalMs), runNow: run };
}
