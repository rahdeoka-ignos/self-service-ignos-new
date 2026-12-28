// "Laporan ke Owner": the computer that drives the printers (the print hub, or a
// standalone kiosk such as the Windows PC in Abiansemal) sends the studio's status to
// the online notification server (ignos-notify, Laravel on the hosting) every minute.
// The server decides what to tell the owner (Telegram or email) and also notices when
// these reports stop: power, internet, or this computer down during working hours.
//
// Only outbound HTTPS from the studio; nothing here is reachable from the internet.
// No customer names or photos are sent: only booth status, counts and printer state.
import fs from "fs";
import { writeJsonAtomic } from "./safety.js";

export const NOTIFY_CODE_PREFIX = "POCIP-NOTIFY:";
export const REPORT_EVERY_MS = 60_000;
// The notification server run by IGNOS. Override with IGNOS_NOTIFY_URL (e.g. for local testing).
export const DEFAULT_NOTIFY_URL = "https://notif.ignosstudio.com";
const TOKEN_HEADER = "X-Pocip-Token";

const isLocalHost = (host) => host === "localhost" || host === "127.0.0.1" || host === "[::1]" || host.endsWith(".test") || host.endsWith(".localhost");

export function cleanUrl(value) {
  let url;
  try {
    url = new URL(String(value || "").trim());
  } catch {
    throw new Error("Alamat server notifikasi tidak valid.");
  }
  // The token travels with every report: plain http is only allowed for local testing.
  if (url.protocol !== "https:" && !(url.protocol === "http:" && isLocalHost(url.hostname))) {
    throw new Error("Server notifikasi harus memakai https://.");
  }
  return url.origin + url.pathname.replace(/\/+$/, "");
}

function cleanToken(value) {
  const token = String(value || "").trim();
  if (!/^[A-Za-z0-9_-]{20,100}$/.test(token)) throw new Error("Token cabang tidak valid.");
  return token;
}

/** "POCIP-NOTIFY:<base64 {u,t}>" from Admin → Cabang on the notification server. */
export function parseConnectCode(code) {
  const text = String(code || "").trim();
  if (!text.startsWith(NOTIFY_CODE_PREFIX)) throw new Error(`Kode sambung harus diawali ${NOTIFY_CODE_PREFIX}`);
  let data;
  try {
    data = JSON.parse(Buffer.from(text.slice(NOTIFY_CODE_PREFIX.length), "base64").toString("utf8"));
  } catch {
    throw new Error("Kode sambung rusak. Salin ulang seluruh kodenya.");
  }
  return { url: cleanUrl(data?.u), token: cleanToken(data?.t) };
}

export function parseOwnerNotifyConfig(raw) {
  if (!raw || typeof raw !== "object" || !raw.url || !raw.token) return { enabled: false, url: null, token: null };
  return { enabled: raw.enabled !== false, url: cleanUrl(raw.url), token: cleanToken(raw.token) };
}

export function readOwnerNotifyConfig(file) {
  try {
    return parseOwnerNotifyConfig(JSON.parse(fs.readFileSync(file, "utf8")));
  } catch {
    return { enabled: false, url: null, token: null };
  }
}

/** Apply the admin form: a new connect code and/or the on/off switch. */
export function buildOwnerNotifyConfig(body, current) {
  const fromCode = body?.code && String(body.code).trim() ? parseConnectCode(body.code) : null;
  const url = fromCode?.url ?? current.url;
  const token = fromCode?.token ?? current.token;
  if (!url || !token) throw new Error("Tempel kode sambung dari halaman Cabang di server notifikasi.");
  return { version: 1, enabled: body?.enabled !== false, url, token };
}

export function writeOwnerNotifyConfig(file, config) {
  writeJsonAtomic(file, config);
}

/** What the admin page may see: never the token itself. */
export function publicOwnerNotifyConfig(config) {
  return { enabled: !!config.enabled, url: config.url || null, tokenHint: config.token ? `…${config.token.slice(-4)}` : null };
}

/**
 * The report body. `booths` come from the booth registry (Status Booth); `printerStatus`
 * is getDetailedPrinterStatus() of this computer.
 */
export function buildOwnerReport({ source, booths, printerStatus, licenseExp = null, now = new Date() }) {
  const alert = printerStatus?.alert || null;
  return {
    version: 1,
    sentAt: now.toISOString(),
    // Only the expiry, never the key: the server answers with a renewed key when it has one.
    license: { exp: licenseExp },
    source: { hostname: source.hostname, role: source.role === "hub" ? "hub" : "off", platform: source.platform },
    booths: (booths || []).map((b) => ({
      hostname: b.hostname,
      name: b.name,
      role: b.role,
      platform: b.platform,
      appVersion: b.appVersion || null,
      online: b.online !== false,
      lastSeenAgoSec: b.lastSeenAgoSec ?? 0,
      camera: { supported: !!b.camera?.supported, connected: !!b.camera?.connected },
      disk: { freeBytes: b.disk?.freeBytes ?? null, usedPercent: b.disk?.usedPercent ?? null },
      uploadQueue: b.uploadQueue ?? 0,
      sessionsToday: b.sessionsToday ?? 0,
      revenueToday: b.revenueToday ?? 0,
      lastSessionAt: b.lastSessionAt ?? null,
      driveFailed: b.driveFailed ?? 0,
      failedPrintsToday: b.failedPrintsToday ?? 0,
    })),
    printer: {
      alert: alert ? { type: alert.type, title: alert.title, message: alert.adminMessage || alert.title } : null,
      warnings: (printerStatus?.supplies?.warnings || []).map((w) => ({
        kind: w.kind, level: w.level, label: w.label, printerName: w.printerName, profileId: w.profileId || null, message: w.message,
      })),
    },
  };
}

async function call(config, method, path, body, { fetchImpl = fetch, timeoutMs = 10_000 } = {}) {
  let res;
  try {
    res = await fetchImpl(`${config.url}${path}`, {
      method,
      headers: { [TOKEN_HEADER]: config.token, Accept: "application/json", ...(body ? { "Content-Type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    const reason = err?.name === "TimeoutError" ? "waktu habis" : err?.cause?.code || err?.message || "tidak bisa dihubungi";
    throw new Error(`Server notifikasi tidak bisa dihubungi (${reason}). Cek internet studio.`);
  }
  let data = null;
  try { data = await res.json(); } catch { /* not JSON */ }
  if (!res.ok || !data?.success) {
    if (res.status === 401) throw new Error("Token cabang ditolak. Buat kode sambung baru di server notifikasi.");
    if (res.status === 429) throw new Error("Terlalu banyak laporan, coba lagi sebentar.");
    throw new Error(data?.error || `Server notifikasi menjawab HTTP ${res.status}.`);
  }
  return data;
}

export const sendOwnerReport = ({ config, report, ...opts }) => call(config, "POST", "/api/v1/report", report, opts);

/**
 * "Sambungkan otomatis": prove the studio with this computer's license key and get a report
 * token for `branch` (created on the server when new). Returns { url, token, studio, branch, created }.
 */
export async function pairWithLicense({ url, licenseKey, branch, fetchImpl = fetch, timeoutMs = 15_000 }) {
  const base = cleanUrl(url);
  const name = String(branch || "").trim();
  if (!name) throw new Error("Isi nama cabang.");
  if (!licenseKey) throw new Error("Komputer ini belum punya lisensi aktif. Aktifkan lisensi di Admin → Lisensi dulu.");
  let res;
  try {
    res = await fetchImpl(`${base}/api/v1/pair`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ licenseKey, branch: name.slice(0, 60) }),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    const reason = err?.name === "TimeoutError" ? "waktu habis" : err?.cause?.code || err?.message || "tidak bisa dihubungi";
    throw new Error(`Server notifikasi tidak bisa dihubungi (${reason}). Cek internet studio.`);
  }
  let data = null;
  try { data = await res.json(); } catch { /* not JSON */ }
  if (!res.ok || !data?.success) throw new Error(data?.error || data?.message || `Server notifikasi menjawab HTTP ${res.status}.`);
  return { url: cleanUrl(data.url || base), token: cleanToken(data.token), studio: data.studio, branch: data.branch, created: !!data.created };
}
export const pingOwnerServer = ({ config, ...opts }) => call(config, "GET", "/api/v1/ping", null, opts);

/**
 * Report every intervalMs while enabled, on a computer that is not a plain kiosk
 * (kiosks are covered by their hub). Errors are logged once per change.
 */
export function startOwnerReporter({ getConfig, getRole, buildReport, send, intervalMs = REPORT_EVERY_MS, setRepeat = setInterval, log = console }) {
  const state = { lastAt: null, ok: null, error: null, branch: null };
  let running = false;
  const tick = async () => {
    const config = getConfig();
    if (!config?.enabled || getRole() === "kiosk" || running) return;
    running = true;
    try {
      const result = await send(config, await buildReport());
      if (state.ok === false) log.log("[owner-report] Laporan ke server notifikasi kembali normal.");
      Object.assign(state, { lastAt: new Date().toISOString(), ok: true, error: null, branch: result?.branch || null });
    } catch (err) {
      if (err.message !== state.error) log.warn(`[owner-report] Gagal melapor ke server notifikasi: ${err.message}`);
      Object.assign(state, { lastAt: new Date().toISOString(), ok: false, error: err.message });
    } finally {
      running = false;
    }
  };
  tick();
  const timer = setRepeat(tick, intervalMs);
  return { state, tick, timer };
}
