// Booking web di kiosk: daftar booking hari ini, tagihan satu sesi, dan pembayarannya jadi nota di web.
//
// The studio's booking web (repo pocip-booking, app/Services/StudioKiosk.php) made a key for its
// kiosks; it arrives with the settings of the owner panel (backend/configSync.js). With it the kiosk
// reads today's bookings (kept in data/web-booking.json, so a short outage changes nothing) and sends
// every payment staff took here. A payment lives on its session in data/sessions.json (`payment`) and
// is sent until the web answers; the same token never makes a second receipt.
// Cancelling one (`cancelPayment`) voids the receipt in the web too, and one voided there opens the
// session here again.
// Without a key nothing is read or sent: a studio with only kiosks takes payments too, and they stay
// on the session with status "local".
import crypto from "node:crypto";
import fs from "node:fs";
import { writeJsonAtomic } from "./safety.js";
import { findService, nonNegative } from "./pricing.js";

export const REFRESH_EVERY_MS = 60_000;
export const PAY_METHODS = ["cash", "qris", "transfer"];
const TIMEOUT_MS = 6_000;
const KEY_HEADER = "X-Pocip-Kiosk";

const text = (v, max) => (typeof v === "string" ? v.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, max) : "");
const whole = (v, max = 1_000_000_000) => (Number.isInteger(v) && v >= 0 && v <= max ? v : null);
const item = (i) => ({ name: text(i?.name, 120) || "Tambahan", qty: Math.max(1, whole(i?.qty, 999) ?? 1), price: whole(i?.price) ?? 0 });

/** An item of a booking; a member bonus taken off there has a price below zero. */
const bookedItem = (i) => ({ ...item(i), price: Number.isInteger(i?.price) && Math.abs(i.price) <= 1_000_000_000 ? i.price : 0 });

/** { site, key } of the panel's `receipts`, or null. A key never travels over plain http, except to this computer. */
export function webBookingLink(receipts) {
  const { web, site, key } = receipts || {};
  if (web !== true || typeof site !== "string" || site.length > 200 || typeof key !== "string" || !/^pkk_[A-Za-z0-9]{40}$/.test(key)) return null;
  return /^https:\/\/[^\s/]+/i.test(site) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?(\/|$)/.test(site) ? { site: site.replace(/\/+$/, ""), key } : null;
}

/** One booking as this kiosk uses it, or null when it is not one (it may come from another computer of the studio). */
export function cleanBooking(raw) {
  const id = whole(raw?.id, Number.MAX_SAFE_INTEGER);
  const [total, paid, people] = [whole(raw?.total), whole(raw?.paid), whole(raw?.people, 99)];
  if (!id || total === null || paid === null || !people || !text(raw.name, 100)) return null;
  const counted = Math.max(people, whole(raw.counted, 99) ?? 0);
  return {
    id, time: text(raw.time, 20), name: text(raw.name, 100), service: text(raw.service, 80), product: text(raw.product, 120), room: text(raw.room, 80),
    kioskService: text(raw.kioskService, 80) || null, kind: raw.kind === "pasfoto" ? "pasfoto" : "photo",
    people, counted, maxPeople: Math.max(counted, whole(raw.maxPeople, 99) ?? 0), personPrice: whole(raw.personPrice) ?? 0,
    total, paid, items: (Array.isArray(raw.items) ? raw.items : []).slice(0, 40).map(bookedItem),
    sheets: whole(raw.sheets, 1000) ?? 0, sheetPrice: whole(raw.sheetPrice) ?? 0,
    notes: (Array.isArray(raw.notes) ? raw.notes : []).map((n) => text(n, 300)).filter(Boolean).slice(0, 5),
    webOnly: raw.webOnly === true,
  };
}

/** What a session costs with this booking (or without one): the fields of the session that change. */
export function bookingPatch(session, booking, pricing) {
  const service = findService(pricing, session.serviceId);
  const sheets = nonNegative(session.pasfotoSheets);
  const included = booking ? booking.sheets : service?.sheets ?? 0;
  const miscAddons = (session.miscAddons || []).filter((a) => a.kind !== "pasfoto");
  if (sheets > included) miscAddons.push({ name: "Tambahan lembar pas foto", qty: sheets - included, price: (booking?.sheetPrice || service?.sheetPrice) ?? 0, kind: "pasfoto" });
  const sum = (list) => (list || []).reduce((n, a) => n + a.qty * nonNegative(a.price), 0);
  const a4 = nonNegative(session.totalAddonsPrice) - sum(session.miscAddons);
  const basePrice = booking ? bookingBase(booking, session.peopleCount) : nonNegative(session.walkInPrice, session.basePrice);
  const totalAddonsPrice = sum(miscAddons) + a4;
  return { booking: booking || null, basePrice, miscAddons, totalAddonsPrice, totalPrice: basePrice + totalAddonsPrice + nonNegative(session.softcopyCharge) };
}

/** The booked price, plus people above the booking. Fewer people keep the booked price (Kasir web lowers it). */
export function bookingBase(booking, people) {
  return booking.total + Math.max(0, nonNegative(people) - booking.counted) * booking.personPrice;
}

const SERVICE_NAMES = { "photo-box": "Photo Box", "photo-studio": "Photo Studio" };

/** The bill of a kiosk session: `items` is the package, `extras` everything on top, `due` what is still to be paid. */
export function sessionBill(s) {
  const b = s.booking || null;
  const people = nonNegative(s.peopleCount);
  const extras = [];
  if (b && people > b.counted && b.personPrice) extras.push({ name: "Tambahan orang di studio", qty: people - b.counted, price: b.personPrice });
  const addons = (s.miscAddons || []).map((a) => item({ ...a, price: Math.round(nonNegative(a.price)) }));
  extras.push(...addons);
  const a4Count = nonNegative(s.a4Count);
  const a4 = nonNegative(s.totalAddonsPrice) - addons.reduce((n, a) => n + a.qty * a.price, 0);
  if (a4Count && a4 > 0) extras.push(item({ name: "Cetak A4", qty: a4Count, price: Math.round(a4 / a4Count) }));
  if (nonNegative(s.softcopyCharge)) extras.push(item({ name: "Softcopy tanpa Story", qty: 1, price: nonNegative(s.softcopyCharge) }));
  const items = b ? b.items : s.addonsOnly ? []
    : [item({ name: [s.serviceName || SERVICE_NAMES[s.serviceId] || "Sesi foto", people > 1 ? `${people} orang` : ""].filter(Boolean).join(" · "), qty: 1, price: nonNegative(s.basePrice) })];
  const paid = b?.paid ?? 0;
  const full = nonNegative(s.totalPrice);
  // A member bonus lowers what is still to be paid. The web gave the amount and checks it again with the receipt.
  const bonus = s.member?.state === "member" ? s.member.bonus : null;
  const discount = bonus && !bonus.booked ? Math.min(nonNegative(bonus.discount), Math.max(0, full - paid)) : 0;
  if (bonus && !bonus.booked) extras.push({ name: `Bonus member: ${bonus.label}`, qty: 1, price: 0 - discount, bonus: true });
  const total = full - discount;
  return { ...(s.extraOf ? { extraOf: { id: s.extraOf, time: s.extraOfTime || "" } } : {}), booking: b && { id: b.id, time: b.time, name: b.name, product: b.product, total: b.total, notes: b.notes }, items, extras, total, paid, due: Math.max(0, total - paid) };
}

/** What the web does not know yet of this bill, without the bonus: that is its own answer. */
const billItems = (bill) => (bill.booking ? bill.extras : [...bill.items, ...bill.extras]).filter((i) => !i.bonus);
const bonusOf = (bill) => bill.extras.reduce((n, i) => n - (i.bonus ? i.price : 0), 0);

/** The answer of the web about a member card as it is kept on the session, or null when it is not one. */
export function cleanMember(raw) {
  if (["off", "none"].includes(raw?.state)) return { state: raw.state };
  const code = (v) => (typeof v === "string" && /^[A-Z0-9]{8}$/.test(v) ? v : null);
  if (raw?.state === "ask") return code(raw.maybe?.code) ? { state: "ask", maybe: { code: raw.maybe.code, name: text(raw.maybe.name, 100) } } : null;
  const m = raw?.member;
  if (raw?.state !== "member" || !code(m?.code) || !/^https?:\/\/[^\s"<>]{1,200}$/.test(m.url)) return null;
  const label = (v) => text(v, 80);
  return {
    state: "member", code: m.code, name: text(m.name, 100), visit: Math.max(1, whole(m.visit, 999) ?? 1), steps: Math.max(1, whole(m.steps, 99) ?? 1), url: m.url,
    bonus: m.bonus && label(m.bonus.label) ? { label: label(m.bonus.label), discount: whole(m.bonus.discount) ?? 0, booked: m.bonus.booked === true } : null,
    next: m.next && label(m.next.label) ? { visit: whole(m.next.visit, 99) ?? 0, label: label(m.next.label) } : null,
  };
}

/** The member paragraph under the softcopy message, so the customer gets one message. */
export function memberLine(member) {
  if (member?.state !== "member") return "";
  return `\n\nKartu member Kakak${member.next ? `, kunjungan ke-${member.next.visit} dapat ${member.next.label}` : ""}:\n${member.url}`;
}

/** A payment staff took for this session. `body` is what the web gets, fixed at this moment; `web: false`: there is no web to tell. */
export function buildPayment(session, { method, received, branch, device, web = true, now = new Date() }) {
  const bill = sessionBill(session);
  const token = crypto.randomUUID();
  const paidWith = bill.due > 0 ? method : null;
  const cash = paidWith === "cash" ? { received: Math.max(bill.due, nonNegative(received, bill.due)) } : null;
  const name = session.customerName && session.customerName !== "Customer" ? session.customerName : bill.booking?.name;
  return {
    status: web ? "pending" : "local", method: paidWith, amount: bill.due, ...(cash ? { received: cash.received, change: cash.received - bill.due } : {}),
    paidAt: now.toISOString(), number: `KIOSK-${token.slice(0, 8).toUpperCase()}`,
    ...(web ? { body: {
      token, branch: session.branchId || branch || "", booking: bill.booking?.id ?? null, service: session.addonsOnly ? null : session.serviceId || "photo-box", name: name ? String(name).slice(0, 100) : null,
      people: nonNegative(session.peopleCount), session: session.id, device: String(device || "").slice(0, 40) || null,
      items: billItems(bill), total: bill.total,
      ...(session.addonsOnly || session.extraOf ? {} : { ...(session.member?.state === "member" ? { member: session.member.code, discount: bonusOf(bill) } : {}), ...(session.customerPhone ? { phone: session.customerPhone } : {}) }),
      payments: paidWith ? { [paidWith]: bill.due } : {}, received: cash?.received ?? null, at: now.toISOString(),
    } } : {}),
  };
}

const MAX_REASON = 160;
export const cancelReason = (v) => text(v, MAX_REASON);

/** The session without its payment, which stays in `paymentVoids`. `web`: "pending" while the web still has to be told. */
export function voidedPayment(session, { reason, web = "none", now = new Date() }) {
  const p = session.payment;
  const gone = { token: p.body?.token ?? null, number: p.number, method: p.method, amount: p.amount, paidAt: p.paidAt, at: now.toISOString(), reason: cancelReason(reason), web };
  return { payment: undefined, paymentMethod: undefined, cashReceived: undefined, cashChange: undefined, paymentVoids: [...(session.paymentVoids || []), gone].slice(-10) };
}

/** The payment as screens see it. */
export function publicPayment(p) {
  return p ? { status: p.status, method: p.method, amount: p.amount, received: p.received ?? null, change: p.change ?? 0, paidAt: p.paidAt, number: p.number, error: p.error || null } : null;
}

const rupiah = (n) => `${n < 0 ? "-" : ""}Rp ${nonNegative(Math.abs(n)).toLocaleString("id-ID")}`;
export const METHOD_LABELS = { cash: "Cash", qris: "QRIS", transfer: "Transfer" };

/** The receipt as a WhatsApp message. */
export function receiptMessage(session, studioName) {
  const bill = sessionBill(session);
  const p = session.payment;
  const lines = [...bill.items, ...bill.extras].map((i) => `${i.name}${i.qty > 1 ? ` x${i.qty}` : ""}: ${rupiah(i.qty * i.price)}`);
  return [`*Struk ${studioName}*`, p.number, "", ...lines, "", `*Total: ${rupiah(bill.total)}*`,
    bill.paid ? `Sudah dibayar saat booking: ${rupiah(bill.paid)}` : null, p.method ? `Dibayar ${METHOD_LABELS[p.method]}: ${rupiah(p.amount)}` : null,
    "", "Terima kasih sudah berfoto di studio kami."].filter((l) => l !== null).join("\n");
}

const dayOf = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/**
 * @param {{ file: string, getLink: () => {site: string, key: string}|null, getBranch: () => string,
 *   getSessions: () => object[], updateSession: (id: string, changes: object) => void, fetchImpl?: typeof fetch, onVoided?: (id: string) => void, now?: () => Date, log?: Console }} o
 */
export function createWebBooking({ file, getLink, getBranch, getSessions, updateSession, fetchImpl = fetch, onVoided = () => {}, now = () => new Date(), log = console }) {
  const empty = () => ({ date: dayOf(now()), branch: getBranch(), open: [], known: {}, at: null, error: null });
  const read = () => {
    try {
      const c = JSON.parse(fs.readFileSync(file, "utf8"));
      return c?.date === dayOf(now()) && c.branch === getBranch() && Array.isArray(c.open) ? c : empty();
    } catch { return empty(); }
  };

  async function call(method, path, body, timeoutMs = TIMEOUT_MS) {
    const link = getLink();
    if (!link) throw new Error("Kiosk belum tersambung ke web booking.");
    let res, data = null;
    try {
      res = await fetchImpl(link.site + path, { method, headers: { Accept: "application/json", [KEY_HEADER]: link.key, ...(body ? { "Content-Type": "application/json" } : {}) },
        body: body && JSON.stringify(body), redirect: "error", signal: AbortSignal.timeout(timeoutMs) });
      data = await res.json().catch(() => null);
    } catch { throw new Error("Web booking tidak bisa dihubungi."); }
    return { status: res.status, data };
  }

  /** Reads today's bookings. False when the web could not be asked; the last list stays. */
  let reading = null;
  function refresh() {
    if (!getLink()) return Promise.resolve(false);
    reading ??= (async () => {
      const cache = read();
      try {
        const { status, data } = await call("GET", `/api/kiosk/bookings?branch=${encodeURIComponent(cache.branch)}`);
        if (status !== 200 || !Array.isArray(data?.bookings)) throw new Error(text(data?.error, 200) || `Web booking menjawab HTTP ${status}.`);
        const open = data.bookings.map(cleanBooking).filter(Boolean);
        takeVoids(data.voided);
        writeJsonAtomic(file, { ...cache, member: data.member === true, open: open.map((b) => b.id), known: { ...cache.known, ...Object.fromEntries(open.map((b) => [b.id, b])) }, at: now().toISOString(), error: null });
        return true;
      } catch (err) {
        if (cache.error !== err.message) { log.warn(`[booking] ${err.message}`); writeJsonAtomic(file, { ...cache, error: err.message }); }
        return false;
      }
    })().finally(() => { reading = null; });
    return reading;
  }

  /** Receipts of this kiosk that were cancelled in Kasir web: their sessions are unpaid again. */
  function takeVoids(list) {
    for (const v of Array.isArray(list) ? list.slice(0, 200) : []) {
      const s = typeof v?.token === "string" && getSessions().find((x) => x.payment?.status === "sent" && x.payment.body?.token === v.token);
      if (!s) continue;
      updateSession(s.id, voidedPayment(s, { reason: text(v.reason, MAX_REASON) || "Dibatalkan di Kasir web", web: "done", now: now() }));
      onVoided(s.id);
    }
  }

  /** Tells the web that a receipt is cancelled. False: the web could not be asked. Throws with its words when it says no. */
  async function tellVoid({ token, reason }) {
    let reply;
    try { reply = await call("POST", "/api/kiosk/receipts/void", { token, reason }); } catch { return false; }
    if (reply.status === 200 && reply.data?.success) return true;
    if (reply.status >= 500 || [401, 408, 429].includes(reply.status)) return false;
    throw new Error(text(reply.data?.error, 300) || `Web booking menjawab HTTP ${reply.status}.`);
  }

  /**
   * The member card of a session, with the bonus for its bill as it is now. Null: the web could not be asked.
   * `answer`: { code } a card staff typed or confirmed, { new: true } somebody else than the web thought.
   */
  async function askMember(session, branch, answer = {}) {
    if (session.addonsOnly || session.extraOf) return { state: "none" };
    const bill = sessionBill({ ...session, member: undefined });
    const known = session.member?.state === "member" ? { code: session.member.code } : {};
    const name = session.customerName && session.customerName !== "Customer" ? session.customerName : null;
    let reply;
    try {
      reply = await call("POST", "/api/kiosk/member", { branch: session.branchId || branch || "", booking: bill.booking?.id ?? null, name, phone: session.customerPhone || null,
        service: session.serviceId || "photo-box", people: nonNegative(session.peopleCount), items: billItems(bill), ...(answer.code || answer.new ? answer : known) });
    } catch { return null; }
    if (answer.code && reply.status === 422) throw new Error(text(reply.data?.error, 200) || "Kode member tidak ditemukan.");
    return reply.status === 200 && reply.data?.success ? cleanMember(reply.data) : null; // a web from before the member program answers 404
  }

  /** Keepsake photo of a visit (backend/keepsake.js): "saved", "wait" (no visit yet), "none" (there will be none), or null: the web could not be asked. */
  async function sendKeepsake(body) {
    let reply;
    try { reply = await call("POST", "/api/kiosk/keepsake", body, 30_000); } catch { return null; }
    if (reply.status === 200 && ["saved", "wait", "none"].includes(reply.data?.state)) return reply.data.state;
    if (reply.status !== 422) return null; // a web from before keepsakes answers 404
    log.warn(`[booking] Foto kenangan ditolak web: ${text(reply.data?.error, 200)}`);
    return "none";
  }

  /** Bookings that still need a payment, without the ones already paid on this computer. */
  function list() {
    const cache = read();
    const done = new Set(getSessions().filter((s) => s.payment && s.booking).map((s) => s.booking.id));
    return { bookings: cache.open.filter((id) => !done.has(id)).map((id) => cache.known[id]).filter(Boolean), at: cache.at, error: cache.error };
  }

  /** Sends the payments that are waiting, oldest first. A refusal is final until staff try it again. */
  let sending = Promise.resolve();
  function flush() {
    sending = sending.then(async () => {
      if (!getLink()) return;
      // Cancelled receipts first: a booking has room for one.
      for (const s of getSessions().filter((x) => x.paymentVoids?.some((v) => v.web === "pending"))) {
        for (const v of s.paymentVoids.filter((x) => x.web === "pending")) {
          try { if (!(await tellVoid(v))) return; } catch (err) { log.warn(`[booking] Pembatalan nota sesi ${s.id}: ${err.message}`); }
          const latest = getSessions().find((x) => x.id === s.id);
          if (latest) updateSession(s.id, { paymentVoids: latest.paymentVoids.map((x) => (x.token === v.token ? { ...x, web: "done" } : x)) });
        }
      }
      for (const s of getSessions().filter((x) => x.payment?.status === "pending").reverse()) {
        const { error, ...payment } = s.payment;
        let reply;
        try { reply = await call("POST", "/api/kiosk/receipts", payment.body); }
        catch (err) { if (error !== err.message) updateSession(s.id, { payment: { ...payment, error: err.message } }); return; }
        const { status, data } = reply;
        if (status === 200 && data?.success) {
          updateSession(s.id, { payment: { ...payment, status: "sent", number: text(data.receipt?.number, 60) || payment.number } });
        } else if (status === 409 || status === 422) {
          log.warn(`[booking] Nota sesi ${s.id} ditolak web: ${data?.error || status}`);
          updateSession(s.id, { payment: { ...payment, status: "refused", error: text(data?.error, 300) || "Nota ditolak web booking." } });
        } else {
          updateSession(s.id, { payment: { ...payment, error: text(data?.error, 300) || `Web booking menjawab HTTP ${status}.` } });
          return; // the web itself has a problem: the rest waits as well
        }
      }
    }).catch((err) => log.error("[booking]", err.message));
    return sending;
  }

  /**
   * Takes a payment back. A receipt the web has is cancelled there first; one that may still be on its way
   * is cancelled there as soon as the web answers. In the same line as the sending, so the two never cross.
   */
  function cancelPayment(id, { reason }) {
    const job = sending.then(async () => {
      const find = () => getSessions().find((x) => x.id === id);
      const p = find()?.payment;
      if (!p) throw new Error("Pembayaran sesi ini sudah dibatalkan.");
      const token = p.body?.token;
      let web = "none";
      if (getLink() && token && ["sent", "pending"].includes(p.status)) {
        try { web = (await tellVoid({ token, reason: cancelReason(reason) })) ? "done" : "pending"; }
        catch (err) { if (p.status === "sent") throw err; }
        if (web === "pending" && p.status === "sent") throw new Error("Web booking tidak bisa dihubungi, jadi notanya belum bisa dibatalkan. Coba lagi kalau sudah tersambung.");
      }
      const s = find();
      if (s?.payment?.number !== p.number) return; // cancelled in the web at the same moment
      updateSession(id, voidedPayment(s, { reason, web, now: now() }));
      onVoided(id);
    });
    sending = job.catch(() => {});
    return job;
  }

  /**
   * The kiosk's sessions with what is still to be done about their money, for Admin → Kasir:
   * `bill.state` open (staff takes `due` here) · paid (here) · web (its booking was settled there) · free.
   */
  function withBills(sessions) {
    const cache = read();
    const billOf = (s) => {
      if (s.payment) return { state: "paid", due: 0, paid: 0 };
      if (s.booking && cache.at && !cache.open.includes(s.booking.id)) return { state: "web", due: 0, paid: 0 };
      const { due, paid, booking, extras } = sessionBill(s);
      return { state: due || booking || extras.some((i) => i.bonus) ? "open" : "free", due, paid };
    };
    return sessions.map((s) => (s.source === "kiosk" ? { ...s, bill: billOf(s) } : s));
  }

  return {
    connected: () => Boolean(getLink()),
    /** Did the web fail to answer the last time it was asked (every minute)? */
    offline: () => Boolean(getLink() && read().error),
    refresh, list, flush, cancelPayment, withBills, askMember, sendKeepsake,
    /** Does the member program run at this branch? As the web said the last time it was asked. */
    memberRuns: () => Boolean(getLink() && read().member),
    isOpen: (id) => read().open.includes(id),
    /** The newest version of a booking of today, also one that was settled meanwhile. */
    find: (id) => read().known[id] || null,
  };
}

/** One staff PIN opens one session's bill for a few minutes, without an admin session on the customer screen. */
export function createPayTickets({ now = Date.now, ttl = 10 * 60_000 } = {}) {
  const tickets = new Map();
  return {
    issue(sessionId) {
      for (const [t, v] of tickets) if (v.expires <= now()) tickets.delete(t);
      const ticket = crypto.randomBytes(24).toString("hex");
      tickets.set(ticket, { sessionId, expires: now() + ttl });
      return ticket;
    },
    valid(ticket, sessionId) {
      const t = typeof ticket === "string" ? tickets.get(ticket) : null;
      return Boolean(t && t.sessionId === sessionId && t.expires > now());
    },
  };
}
