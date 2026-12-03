// Admin → Lisensi & Versi: version and update state of the desktop app. The Electron shell
// (electron/main.cjs) checks the release server and installs updates; it writes its state to
// STATUS_FILE in the data folder and acts on REQUEST_FILE, which this server writes when the owner
// clicks "Cek sekarang" or "Pasang sekarang". Keep the file names in sync with main.cjs.
import fs from "fs";
import { dataPath } from "./paths.js";
import { writeJsonAtomic } from "./safety.js";

export const STATUS_FILE = "app-update-status.json";
export const REQUEST_FILE = "app-update-request.json";
export const ACTIONS = ["check", "apply"];

/**
 * What the Admin page shows. `desktop` is false in a browser setup (run.bat / node server.js),
 * where nothing updates itself. `shellReady` is false on a desktop app whose installed shell is
 * older than this status channel: it still updates on its own, it just cannot report it.
 */
export function readAppUpdateStatus({ desktop, appVersion, file = dataPath(STATUS_FILE) }) {
  const base = { desktop: Boolean(desktop), appVersion, shellReady: false, updatesOn: false };
  if (!desktop) return base;
  let status = null;
  try {
    status = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {}
  if (!status || typeof status !== "object") return base;
  return {
    ...base,
    shellReady: true,
    updatesOn: Boolean(status.updatesOn),
    running: status.running || appVersion,
    bundled: Boolean(status.bundled),
    pending: status.pending || null,
    checking: Boolean(status.checking),
    applying: Boolean(status.applying),
    lastCheckAt: status.lastCheckAt || null,
    lastResult: status.lastResult || null,
    lastError: status.lastError || null,
    nightHours: Array.isArray(status.nightHours) ? status.nightHours : [2, 5],
    everyHours: Number(status.everyHours) || 6,
  };
}

/** Ask the desktop shell to check now or to switch to the downloaded update. */
export function requestAppUpdate(action, { file = dataPath(REQUEST_FILE), now = Date.now } = {}) {
  if (!ACTIONS.includes(action)) throw new Error(`Aksi update tidak dikenal: ${action}`);
  writeJsonAtomic(file, { action, at: new Date(now()).toISOString() });
}
