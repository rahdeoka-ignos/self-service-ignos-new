// The cashier computer (print hub) and several booths: is a booth empty, which bookings are already at
// one, and the bills of every booth on one screen.
//
// Every booth answers for itself, over the LAN with the shared hub token:
//   GET  /api/print-hub/use                      what the booth is doing now, see describeUse
//   POST /api/print-hub/photos/clear             "Kosongkan booth": photos to a backup, screen to Home
//   GET  /api/print-hub/sessions                 today's sessions with their bills
//   *    /api/print-hub/session-bill/<id>/…      the same bill routes the booth's own screen uses
// A payment taken at the cashier is stored on the booth's session, as if it was taken there. So the
// receipt, the cash drawer, Transaksi and the booking web need nothing new, and it cannot be paid twice.
import { HUB_TOKEN_HEADER } from "./printHub.js";
import { cleanCustomerName } from "./sessionCustomer.js";
import { nameOf } from "./sessionExtras.js";

/** Tells a booth that the hub checked the owner's PIN (cancelling a payment). */
export const OWNER_HEADER = "x-pocip-owner";
export const BILL_ACTIONS = ["open", "booking", "member", "pay", "whatsapp", "receipt", "retry", "done", "cancel-payment", "photos", "keepsake"];
const STATES = ["ready", "receiving", "waiting", "used"];
const ASK_TIMEOUT_MS = 2_500;

const fail = (status, message, extra = {}) => Object.assign(new Error(message), { status, ...extra });
const bookingId = (v) => (Number.isInteger(v) && v > 0 ? v : null);

/**
 * What this computer is doing, for the cashier:
 *   ready      empty, photos may be sent
 *   receiving  photos are being put in the gallery
 *   waiting    photos are ready, the customer has not started
 *   used       the customer is in a session
 * `bookings`: every booking that is or was on this computer today.
 */
export function describeUse({ screen, customer, receiving = false, sessions = [] }) {
  const state = receiving ? "receiving" : screen?.busy ? "used" : customer?.name ? "waiting" : "ready";
  const bookings = sessions.filter((s) => s.source === "kiosk" && bookingId(s.booking?.id)).map((s) => ({ id: s.booking.id, state: "done", paid: Boolean(s.payment) }));
  const here = bookingId(customer?.booking?.id);
  if (here && state !== "ready") bookings.unshift({ id: here, state: state === "used" ? "used" : "waiting", paid: false });
  // On the last page the gallery is already empty: the name is the one of the session just saved.
  const last = state === "used" && !customer?.name && sessions[0]?.source === "kiosk" ? nameOf(sessions[0]) : "";
  return { state, name: state === "ready" ? "" : customer?.name || last, screen: state === "used" ? screen.screen : null, bookings };
}

/** Known fields with sane types: it comes over the network. Null from a booth on an app version without it. */
export function cleanUse(raw) {
  if (!raw || typeof raw !== "object" || !STATES.includes(raw.state)) return null;
  return {
    state: raw.state, name: cleanCustomerName(raw.name), screen: raw.screen ? String(raw.screen).slice(0, 40) : null,
    bookings: (Array.isArray(raw.bookings) ? raw.bookings : []).slice(0, 300).filter((b) => bookingId(b?.id))
      .map((b) => ({ id: b.id, state: ["waiting", "used"].includes(b.state) ? b.state : "done", paid: b.paid === true })),
  };
}

/** May these photos go into this computer's gallery? Null, or why not. More photos for the customer who waits are fine. */
export function refusal(use, { clearExisting = true, customerName = "" } = {}) {
  if (use.state === "ready") return null;
  if (use.state === "receiving") return { error: "Booth sedang menerima foto lain. Tunggu sebentar lalu kirim lagi.", screen: null };
  const who = use.name || "pelanggan";
  if (use.state === "used") return { error: `Booth sedang dipakai ${who} (layar ${use.screen}). Kirim tetap akan mengganti galeri yang sedang dipilih.`, screen: use.screen };
  if (!clearExisting && cleanCustomerName(customerName).toLowerCase() === use.name.toLowerCase()) return null;
  return { error: `Foto ${who} masih menunggu di booth. Kirim tetap akan menggantinya.`, screen: "Beranda" };
}

/** Where each booking is: booking id → { booth, state, paid }. A customer who is there now goes before a finished session. */
export function bookingPlaces(booths) {
  const places = new Map();
  for (const { name, use } of booths) {
    for (const b of use?.bookings || []) {
      const known = places.get(b.id);
      if (!known || (known.state === "done" && b.state !== "done")) places.set(b.id, { booth: name, state: b.state, paid: b.paid });
    }
  }
  return places;
}

/**
 * Hub side: one request to a booth. `raw`: give back { status, body } as they are, for passing a bill
 * route on; otherwise anything but success throws with the booth's own words.
 */
export async function askBooth({ url, token, route, method = "GET", body, headers = {}, raw = false, timeoutMs = ASK_TIMEOUT_MS, fetchImpl = fetch }) {
  if (!url) throw fail(502, "Alamat booth belum diketahui. Tunggu sekitar 30 detik lalu coba lagi.");
  const file = Buffer.isBuffer(body);
  let res;
  try {
    res = await fetchImpl(`${url}/api/print-hub/${route}`, {
      method,
      headers: { ...(body === undefined ? {} : { "Content-Type": file ? "application/pdf" : "application/json" }), ...headers, [HUB_TOKEN_HEADER]: token },
      body: body === undefined ? undefined : file ? body : JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch { throw fail(502, "Booth tidak bisa dihubungi. Pastikan booth menyala dan satu jaringan."); }
  const answer = await res.json().catch(() => null);
  if (raw && answer) return { status: res.status, body: answer };
  if (!res.ok || !answer?.success) throw fail(res.status === 409 ? 409 : 502, answer?.error || `Booth menjawab HTTP ${res.status}.`);
  return answer;
}
