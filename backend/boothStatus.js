// "Status Booth": every kiosk sends a short status report to the print hub every
// BEAT_MS (same LAN connection and token as printing). The hub keeps the latest
// report per computer in memory, so Admin → Status Booth on any machine shows all
// booths on one screen: online, camera, disk, Drive queue, today's sessions, prints.
import { cleanUse } from "./boothDesk.js";

export const BEAT_MS = 30_000;
export const OFFLINE_AFTER_MS = 95_000; // three missed reports

const DRIVE_PENDING = new Set(["queued", "offline_pending", "upload_failed", "archive_pending"]);

const str = (v, max = 80) => (v === undefined || v === null ? null : String(v).slice(0, max));
const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : null);

/**
 * Today's sessions of this computer: count, revenue, last time, Drive uploads still pending.
 * inQueue: ids of the sessions that still have a folder in the upload queue. One without a folder cannot be
 * uploaded anymore, so it must not be reported as a failed upload every day.
 */
export function summarizeBoothSessions(sessions, today, inQueue) {
  const waiting = inQueue ? sessions.filter((s) => inQueue.has(s.id)) : sessions;
  const todays = sessions.filter((s) => s.date === today);
  const latest = sessions[0];
  return {
    sessionsToday: todays.length,
    revenueToday: todays.reduce((sum, s) => sum + (Number(s.totalPrice) || 0), 0),
    lastSessionAt: latest?.timestamp || null,
    drivePending: waiting.filter((s) => DRIVE_PENDING.has(s.driveStatus)).length,
    driveFailed: waiting.filter((s) => s.driveStatus === "upload_failed").length,
  };
}

/** Keep only known fields with sane types: reports come over the network. */
export function normalizeReport(raw = {}) {
  const camera = raw.camera || {};
  const disk = raw.disk || {};
  const lastPrint = raw.lastPrint || null;
  return {
    hostname: str(raw.hostname, 64) || "unknown",
    name: str(raw.name, 40) || str(raw.hostname, 40) || "Kiosk",
    role: ["hub", "kiosk", "off"].includes(raw.role) ? raw.role : "kiosk",
    branch: str(raw.branch, 40),
    platform: str(raw.platform, 16),
    uptimeSec: num(raw.uptimeSec),
    camera: { supported: camera.supported === true, connected: camera.connected === true, deviceName: str(camera.deviceName, 60), cardReaders: num(camera.cardReaders) ?? 0 },
    disk: { freeBytes: num(disk.freeBytes), usedPercent: num(disk.usedPercent) },
    uploadQueue: num(raw.uploadQueue) ?? 0,
    uploading: raw.uploading === true,
    sessionsToday: num(raw.sessionsToday) ?? 0,
    revenueToday: num(raw.revenueToday) ?? 0,
    lastSessionAt: str(raw.lastSessionAt, 40),
    drivePending: num(raw.drivePending) ?? 0,
    driveFailed: num(raw.driveFailed) ?? 0,
    lastPrint: lastPrint ? { at: str(lastPrint.at, 40), status: str(lastPrint.status, 16), productType: str(lastPrint.productType, 40) } : null,
    failedPrintsToday: num(raw.failedPrintsToday) ?? 0,
    printerAlert: str(raw.printerAlert, 120),
    supplyWarnings: num(raw.supplyWarnings) ?? 0,
    // Kirim ke booth (backend/photoSend.js): the booth's server port and its customer screen.
    port: num(raw.port),
    // App version of the booth (from 1.0.15; a 1.0.14 booth is known by its `port`).
    appVersion: str(raw.appVersion, 20),
    screen: raw.screen && typeof raw.screen === "object"
      ? { busy: raw.screen.busy === true, label: str(raw.screen.label, 40), agoSec: num(raw.screen.agoSec) }
      : null,
    // Whether the booth is empty and which bookings are there (backend/boothDesk.js); null from an older app.
    use: cleanUse(raw.use),
  };
}

/** Hub side: latest report per computer (keyed by hostname, so two booths can share a name). */
export function createBoothRegistry({ now = () => Date.now(), offlineAfterMs = OFFLINE_AFTER_MS } = {}) {
  const booths = new Map();
  return {
    report(raw, ip = null) {
      const report = normalizeReport(raw);
      booths.set(report.hostname, { ...report, ip: str(ip, 64), lastSeen: now() });
      return report;
    },
    list() {
      const t = now();
      return [...booths.values()]
        .map((b) => ({ ...b, online: t - b.lastSeen < offlineAfterMs, lastSeenAgoSec: Math.round((t - b.lastSeen) / 1000), lastSeen: new Date(b.lastSeen).toISOString() }))
        .sort((a, b) => Number(b.online) - Number(a.online) || a.name.localeCompare(b.name));
    },
    forget(hostname) {
      return booths.delete(hostname);
    },
  };
}

/** Kiosk side: send a report now and every BEAT_MS. Errors are logged once per change. */
export function startHeartbeat({ getHub, buildReport, send, intervalMs = BEAT_MS, setRepeat = setInterval, log = console }) {
  let lastError = null;
  const beat = async () => {
    const hub = getHub();
    if (!hub || hub.role !== "kiosk") return;
    try {
      await send(hub, await buildReport());
      if (lastError) log.log("[booth-status] Laporan status ke pusat print kembali normal.");
      lastError = null;
    } catch (err) {
      if (err.message !== lastError) log.warn(`[booth-status] Gagal mengirim status ke pusat print: ${err.message}`);
      lastError = err.message;
    }
  };
  beat();
  return setRepeat(beat, intervalMs);
}
