export const AUTH_TOKEN_KEY = "ignos_admin_session_token";

export async function apiFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url, window.location.href);
  const isApi = url.port === "5000" && url.pathname.startsWith("/api/")
    && ["localhost", "127.0.0.1", window.location.hostname].includes(url.hostname);
  if (!isApi) return globalThis.fetch(input, init);
  const headers = new Headers(init?.headers);
  const token = sessionStorage.getItem(AUTH_TOKEN_KEY);
  if (token) headers.set("Authorization", `Bearer ${token}`);
  let response: Response;
  try {
    response = await globalThis.fetch(input, { ...init, headers, credentials: "include" });
  } catch (error) {
    if (url.pathname === "/api/save-print") {
      showPrintNotice("Koneksi ke server terputus. Status cetakan belum diketahui; periksa antrean printer sebelum mencoba lagi.");
    }
    throw error;
  }
  if (response.status === 401 && !url.pathname.endsWith("/verify-pin")) {
    window.dispatchEvent(new Event("ignos-auth-expired"));
  }
  if (url.pathname === "/api/save-print" && !response.ok) {
    const data = await response.json().catch(() => ({}));
    const message = data.error || `Gagal menyimpan/mengirim cetakan (${response.status}).`;
    showPrintNotice(message);
    throw data.saved ? new PrintNotSentError(message) : new Error(message);
  }
  return response;
}

/** title: for a result that is not printed (softcopy only). */
export function notifyPrintError(error: unknown, title?: string) {
  showPrintNotice(error instanceof Error ? error.message : String(error || "Gagal menyiapkan cetakan. Hubungi staf."), title);
}

// Whether the print pop-up (PrintErrorModal) is on screen.
let printNoticeOpen = false;

function showPrintNotice(message: string, title?: string) {
  printNoticeOpen = true;
  window.dispatchEvent(new CustomEvent("ignos-print-error", { detail: { message, title } }));
}

/** PrintErrorModal calls this when the customer closes the pop-up. */
export function printNoticeClosed() {
  printNoticeOpen = false;
  window.dispatchEvent(new Event("ignos-print-error-closed"));
}

/**
 * The server kept the print file but could not hand it to a printer (no printer profile, printer
 * offline). Staff reprint it from Admin → Riwayat Cetak, so the customer's session carries on.
 */
export class PrintNotSentError extends Error {}

/**
 * Runs one print job. When the server saved the file but could not print it, resolves to false
 * instead of throwing: the pop-up has already told the customer. Other errors still throw.
 */
export async function printOrKeep(job: () => Promise<unknown>): Promise<boolean> {
  try {
    await job();
    return true;
  } catch (error) {
    if (error instanceof PrintNotSentError) return false;
    throw error;
  }
}

/** Resolves once the customer has closed the print pop-up (at once when it is not open). */
export function waitForPrintNoticeClosed(): Promise<void> {
  if (!printNoticeOpen) return Promise.resolve();
  return new Promise((resolve) => window.addEventListener("ignos-print-error-closed", () => resolve(), { once: true }));
}
