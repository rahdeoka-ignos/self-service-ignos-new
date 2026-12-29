// "Alur Softcopy": after the customer picks Story (free) or paid softcopy, the kiosk asks for
// their WhatsApp number and sends the Google Drive link, so staff do not have to open the admin
// for every session. Two ways to send, chosen in Admin → Pesan Softcopy:
//   - "manual":  the kiosk opens wa.me with the message filled in (WhatsApp of this computer).
//   - "gateway": this server sends it through a WhatsApp gateway (Fonnte); the customer never
//                sees the studio's WhatsApp. Failed or early sends wait in an outbox and retry.
//
// Settings live in data/softcopy-flow.json (git-ignored: it holds the gateway token).
import { reviewInviteAt } from "./reviewInvite.js";
import fs from "fs";
import { writeJsonAtomic } from "./safety.js";

export const ASK_PHONE = ["off", "optional", "required"];
export const METHODS = ["manual", "gateway"];
export const PROVIDERS = ["fonnte"];
export const RETRY_EVERY_MS = 60_000;
// A queued message is dropped after this long: a softcopy link days later is more confusing than useful.
export const OUTBOX_MAX_AGE_MS = 24 * 60 * 60 * 1000;
// Sends per session from the kiosk screen (a mistyped number can be corrected a few times).
export const MAX_SENDS_PER_SESSION = 3;
// The kiosk may only send for a session that just finished on it.
export const SESSION_SEND_WINDOW_MS = 3 * 60 * 60 * 1000;

/** The Drive link is not the one the customer got (new Google account): staff has to send it again. */
export const LINK_CHANGED = "link_changed";
const LINK_CHANGED_DAYS = 14;

/** What the session's softcopySend becomes when its link changed; null when nothing has to change. */
export function afterLinkChange(send, now = Date.now()) {
  if (!send || send.status === "queued") return null; // never sent by the kiosk, or the outbox still sends it (with the new link)
  return { ...send, status: LINK_CHANGED, error: null, updatedAt: new Date(now).toISOString() };
}

/** Is this session on the admin's "Belum terkirim dari kiosk" list? */
export function waitsForStaff(session, now = Date.now()) {
  const send = session?.softcopySend;
  if (session?.source !== "kiosk" || !session.customerPhone || !send) return false;
  // Counted from the change, not from the session: it may have waited in the queue for days.
  if (send.status === LINK_CHANGED) return now - Date.parse(send.updatedAt) <= LINK_CHANGED_DAYS * 86_400_000;
  return !["sent", "opened", "staff_sent"].includes(send.status) && now - Date.parse(session.timestamp) <= 86_400_000;
}

export const DEFAULT_SOFTCOPY_FLOW = Object.freeze({
  askPhone: "off",
  method: "manual",
  gateway: { provider: "fonnte", token: "" },
});

const pick = (value, allowed, fallback) => (allowed.includes(value) ? value : fallback);

export function parseSoftcopyFlow(raw) {
  const r = raw && typeof raw === "object" ? raw : {};
  const token = typeof r.gateway?.token === "string" ? r.gateway.token.trim() : "";
  return {
    askPhone: pick(r.askPhone, ASK_PHONE, DEFAULT_SOFTCOPY_FLOW.askPhone),
    method: pick(r.method, METHODS, DEFAULT_SOFTCOPY_FLOW.method),
    gateway: { provider: pick(r.gateway?.provider, PROVIDERS, "fonnte"), token },
  };
}

export function readSoftcopyFlow(file) {
  try {
    return parseSoftcopyFlow(JSON.parse(fs.readFileSync(file, "utf8")));
  } catch {
    return parseSoftcopyFlow(null);
  }
}

/** Saves a change from the admin page. An empty token keeps the saved one; clearToken removes it. */
export function writeSoftcopyFlow(file, patch = {}) {
  const current = readSoftcopyFlow(file);
  const token = patch.clearToken ? "" : (typeof patch.gateway?.token === "string" && patch.gateway.token.trim()) || current.gateway.token;
  if (token && !/^[A-Za-z0-9!@#$%^&*_+=.\-]{8,200}$/.test(token)) throw new Error("Token gateway tidak valid.");
  const next = parseSoftcopyFlow({
    askPhone: patch.askPhone ?? current.askPhone,
    method: patch.method ?? current.method,
    gateway: { provider: patch.gateway?.provider ?? current.gateway.provider, token },
  });
  if (next.method === "gateway" && !next.gateway.token) throw new Error("Isi token gateway WhatsApp dulu sebelum memilih kirim otomatis.");
  writeJsonAtomic(file, next);
  return next;
}

/** What the kiosk and the admin page may see: never the token itself. */
export function publicSoftcopyFlow(flow) {
  return { askPhone: flow.askPhone, method: flow.method, gateway: { provider: flow.gateway.provider, hasToken: Boolean(flow.gateway.token) } };
}

/** Indonesian mobile number in international form without "+": 0812… / 62812… / +62 812… → 62812…. */
export function normalizePhone(input) {
  let digits = String(input || "").replace(/[\s\-().]/g, "").replace(/^\+/, "");
  if (!/^\d+$/.test(digits)) throw new Error("Nomor WhatsApp hanya boleh berisi angka.");
  if (digits.startsWith("0")) digits = "62" + digits.slice(1);
  else if (digits.startsWith("8")) digits = "62" + digits;
  if (!/^628\d{7,11}$/.test(digits)) throw new Error("Nomor WhatsApp tidak valid. Contoh: 0812 3456 7890");
  return digits;
}

/** 6281234567890 → 0812****7890, for receipts and the kiosk screen. */
export function maskPhone(phone) {
  const local = String(phone || "").replace(/^62/, "0");
  if (local.length < 8) return local;
  return `${local.slice(0, 4)}${"*".repeat(local.length - 8)}${local.slice(-4)}`;
}

export function greetingFor(date = new Date()) {
  const hour = date.getHours();
  if (hour >= 5 && hour < 12) return "Selamat Pagi";
  if (hour >= 12 && hour < 15) return "Selamat Siang";
  if (hour >= 15 && hour < 19) return "Selamat Sore";
  return "Selamat Malam";
}

/** Same message as Admin → Pesan Softcopy builds, from the branding's WhatsApp texts. */
export function buildSoftcopyMessage({ branding, customerName, link, now = new Date() }) {
  const wa = branding?.whatsapp || {};
  const name = String(customerName || "").replace(/^@+/, "").trim() || "Kak";
  const greeting = (wa.headerGreeting || "Halo Kakak {customerName}").replace("{customerName}", name);
  const intro = wa.introText || "Berikut kami kirimkan link Google Drive softcopy foto hari ini, silahkan dicek ya kak.";
  const igTag = wa.instagramTag || branding?.instagram || "";
  const disclaimer = wa.footerDisclaimer || "Mohon segera disimpan dikarenakan link akan expired dalam waktu 7 hari. Terima kasih kak, ditunggu kedatangannya yang selanjutnya!";
  const lines = [`${greeting} ${greetingFor(now)}✨`, intro, "", link, ""];
  if (igTag) lines.push(`Jangan lupa tag kami yaa kak ${igTag}`);
  lines.push("Kami meminta izin kedepannya jika kita posting foto kakak yaa🙏😊", disclaimer);
  const review = reviewInviteAt(branding, "message");
  if (review) lines.push("", review.text, review.url);
  return lines.join("\n").normalize("NFC");
}

export const waLink = (phone, message) => `https://wa.me/${phone}?text=${encodeURIComponent(message)}`;

/** Fonnte: POST https://api.fonnte.com/send, token in the Authorization header. */
export async function sendViaFonnte({ token, phone, message, fetchImpl = fetch, timeoutMs = 15_000 }) {
  const body = new URLSearchParams({ target: phone, message, countryCode: "62" });
  const res = await fetchImpl("https://api.fonnte.com/send", {
    method: "POST",
    headers: { Authorization: token, "Content-Type": "application/x-www-form-urlencoded" },
    body,
    signal: AbortSignal.timeout(timeoutMs),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.status === false) {
    throw new Error(`Gateway menolak: ${data.reason || data.detail || `HTTP ${res.status}`}`);
  }
  return data;
}

export function sendViaGateway(flow, { phone, message }, deps = {}) {
  if (!flow.gateway.token) return Promise.reject(new Error("Token gateway WhatsApp belum diisi."));
  if (flow.gateway.provider === "fonnte") return sendViaFonnte({ token: flow.gateway.token, phone, message, ...deps });
  return Promise.reject(new Error(`Gateway ${flow.gateway.provider} belum didukung.`));
}

/**
 * Messages the gateway has not delivered yet: the Drive link was not ready (Drive offline, the
 * session waits in the upload queue) or the gateway/internet failed. Kept in a file so a restart
 * does not lose them.
 */
export function createSoftcopyOutbox(file, { now = Date.now } = {}) {
  const read = () => {
    try {
      const list = JSON.parse(fs.readFileSync(file, "utf8"));
      return Array.isArray(list) ? list : [];
    } catch {
      return [];
    }
  };
  const write = (list) => writeJsonAtomic(file, list);
  return {
    list: read,
    add(item) {
      const list = read().filter((m) => m.sessionId !== item.sessionId);
      list.push({ ...item, queuedAt: new Date(now()).toISOString(), attempts: 0 });
      write(list);
    },
    remove(sessionId) {
      write(read().filter((m) => m.sessionId !== sessionId));
    },
    /**
     * Try every waiting message once. getLink(sessionId) returns the Drive link or "" while it is
     * not ready; send(item, link) delivers; onDone(item, result) records the outcome.
     */
    async process({ getLink, send, onDone }) {
      const list = read();
      if (!list.length) return { sent: 0, waiting: 0, dropped: 0 };
      const keep = [];
      let sent = 0, dropped = 0;
      for (const item of list) {
        if (now() - Date.parse(item.queuedAt) > OUTBOX_MAX_AGE_MS) {
          dropped++;
          onDone?.(item, { status: "expired", error: item.lastError || "Link Drive tidak siap dalam 24 jam." });
          continue;
        }
        const link = getLink(item.sessionId);
        if (!link) { keep.push(item); continue; }
        try {
          await send(item, link);
          sent++;
          onDone?.(item, { status: "sent" });
        } catch (err) {
          keep.push({ ...item, attempts: (item.attempts || 0) + 1, lastError: err.message });
        }
      }
      // Items added while this ran are kept too.
      const doneIds = new Set(list.map((m) => m.sessionId));
      write([...keep, ...read().filter((m) => !doneIds.has(m.sessionId))]);
      return { sent, waiting: keep.length, dropped };
    },
  };
}
