import type { ServiceId } from "./sessionRates";
import { isServiceId } from "./sessionRates";
import type { WebBooking } from "../types/booking";
import { ARRANGE_TOUR_DONE_KEY } from "../app/components/arrange-tour/arrangeTourSteps.js";
const RAW_PHOTOS_KEY = "ignos_session_raw_photos";
const SESSION_ID_KEY = "ignos_session_id";

export function getSessionId(): string {
  let id = sessionStorage.getItem(SESSION_ID_KEY);
  if (!id) { id = `KIOSK-${crypto.randomUUID()}`; sessionStorage.setItem(SESSION_ID_KEY, id); }
  return id;
}

const PRINT_FILES_KEY = "ignos_session_print_files";

export function getSessionRawPhotos(): string[] {
  try {
    const data = sessionStorage.getItem(RAW_PHOTOS_KEY);
    return data ? JSON.parse(data) : [];
  } catch {
    return [];
  }
}

export function trackRawPhotos(urls: string[]) {
  try {
    const current = getSessionRawPhotos();
    const updated = Array.from(new Set([...current, ...urls.filter(Boolean)]));
    sessionStorage.setItem(RAW_PHOTOS_KEY, JSON.stringify(updated));
  } catch (err) {
    console.error("Gagal menyimpan session raw photos:", err);
  }
}

export function trackRawPhoto(url: string) {
  if (url) trackRawPhotos([url]);
}

export function getSessionPrintFiles(): string[] {
  try {
    const data = sessionStorage.getItem(PRINT_FILES_KEY);
    return data ? JSON.parse(data) : [];
  } catch {
    return [];
  }
}

export function trackPrintFile(filenameOrUrl: string) {
  if (!filenameOrUrl) return;
  try {
    const current = getSessionPrintFiles();
    const updated = Array.from(new Set([...current, filenameOrUrl]));
    sessionStorage.setItem(PRINT_FILES_KEY, JSON.stringify(updated));
  } catch (err) {
    console.error("Gagal menyimpan session print files:", err);
  }
}

// Who this session is for: the name the staff typed when importing the photos (empty for a
// session "hanya add-on" from Home) and when the session started. Both name the customer's folders:
// Google Drive "IGNOS STUDIO - 14.32 (Dewi)" and Hasil Booth on the print hub "Dewi 14.32".
const SESSION_CUSTOMER_KEY = "ignos_session_customer";
/** `booking`: the booking staff picked at import (studios with the booking web). */
/** `extraOf`: this is an addition to a finished session, the one that ended at `time` (Tambahan customer). */
export type SessionCustomer = { name: string; startedAt: string; booking?: WebBooking; extraOf?: { id: string; time: string } };

function readSessionCustomer(): SessionCustomer | null {
  try {
    const data = JSON.parse(sessionStorage.getItem(SESSION_CUSTOMER_KEY) || "null");
    return data && typeof data.startedAt === "string" ? { name: String(data.name || ""), startedAt: data.startedAt, ...(data.booking ? { booking: data.booking } : {}), ...(data.extraOf ? { extraOf: data.extraOf } : {}) } : null;
  } catch {
    return null;
  }
}

function storeSessionCustomer(customer: SessionCustomer) {
  try { sessionStorage.setItem(SESSION_CUSTOMER_KEY, JSON.stringify(customer)); } catch {}
  return customer;
}

/** This session's customer; a session nobody started (Pas Foto, add-on only) starts now, without a name. */
export function getSessionCustomer(): SessionCustomer {
  return readSessionCustomer() || storeSessionCustomer({ name: "", startedAt: new Date().toISOString() });
}

/**
 * Start of a photo session: take the name of the photos in the gallery (typed by the staff at
 * import). Once per session; a server that cannot be reached leaves the name empty.
 */
export async function startSessionCustomer(fetchImpl: typeof fetch = fetch): Promise<SessionCustomer> {
  const existing = readSessionCustomer();
  if (existing) return existing;
  const startedAt = new Date().toISOString();
  let name = "";
  let booking: WebBooking | undefined;
  try {
    const res = await fetchImpl("http://localhost:5000/api/current-customer");
    const data = await res.json();
    name = typeof data?.name === "string" ? data.name.trim() : "";
    booking = data?.booking || undefined;
  } catch {}
  // Another caller may have started the session while we waited.
  return readSessionCustomer() || storeSessionCustomer({ name, startedAt, ...(booking ? { booking } : {}) });
}

/**
 * An addition to a finished session: same name and same start, so prints and photos land in the
 * folders this customer already has. The gallery now holds the photos of that session.
 */
export function startExtraSession(first: { id: string; time: string; name: string; startedAt: string }) {
  sessionStorage.removeItem("gallery");
  storeSessionCustomer({ name: first.name, startedAt: first.startedAt, extraOf: { id: first.id, time: first.time } });
}

/** "&customer=Dewi&sessionAt=…" for /api/save-print: the hub files the print in this customer's folder. */
export function sessionPrintQuery(): string {
  const { name, startedAt } = getSessionCustomer();
  return `&customer=${encodeURIComponent(name)}&sessionAt=${encodeURIComponent(startedAt)}`;
}

export const DRIVE_LINK_KEY = "ignos_current_drive_link";
// Set once this session's receipt went to the printer, so it never prints twice.
export const RECEIPT_DONE_KEY = "ignos_session_receipt_done";
// What happened to "Kirim softcopy" in this session, for the Complete page.
export const SOFTCOPY_SEND_KEY = "ignos_session_softcopy_send";

// Photo Box, Photo Studio or a service of the booking web, picked on the home screen; it sets the session price.
const SERVICE_KEY = "ignos_session_service";

export function setSessionService(serviceId: string | undefined) {
  try {
    sessionStorage.setItem(SERVICE_KEY, isServiceId(serviceId) ? serviceId : "photo-box");
  } catch {}
}

/** The service of this session, or null when none was picked (the route state may still carry one). */
export function getSessionService(): ServiceId | null {
  try {
    const v = sessionStorage.getItem(SERVICE_KEY);
    return isServiceId(v) ? v : null;
  } catch {
    return null;
  }
}

export function clearSessionData() {
  try {
    sessionStorage.removeItem(SESSION_ID_KEY);
    sessionStorage.removeItem(SESSION_CUSTOMER_KEY);
    sessionStorage.removeItem(SERVICE_KEY);
    sessionStorage.removeItem(RAW_PHOTOS_KEY);
    sessionStorage.removeItem(PRINT_FILES_KEY);
    sessionStorage.removeItem(DRIVE_LINK_KEY);
    sessionStorage.removeItem(RECEIPT_DONE_KEY);
    sessionStorage.removeItem(SOFTCOPY_SEND_KEY);
    sessionStorage.removeItem(ARRANGE_TOUR_DONE_KEY); // next customer sees the Susun Foto tour again
  } catch (err) {
    console.error("Gagal reset session data:", err);
  }
}
