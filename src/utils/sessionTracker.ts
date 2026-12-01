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

export const DRIVE_LINK_KEY = "ignos_current_drive_link";
// Set once this session's receipt went to the printer, so it never prints twice.
export const RECEIPT_DONE_KEY = "ignos_session_receipt_done";
// What happened to "Kirim softcopy" in this session, for the Complete page.
export const SOFTCOPY_SEND_KEY = "ignos_session_softcopy_send";

export function clearSessionData() {
  try {
    sessionStorage.removeItem(SESSION_ID_KEY);
    sessionStorage.removeItem(RAW_PHOTOS_KEY);
    sessionStorage.removeItem(PRINT_FILES_KEY);
    sessionStorage.removeItem(DRIVE_LINK_KEY);
    sessionStorage.removeItem(RECEIPT_DONE_KEY);
    sessionStorage.removeItem(SOFTCOPY_SEND_KEY);
  } catch (err) {
    console.error("Gagal reset session data:", err);
  }
}
