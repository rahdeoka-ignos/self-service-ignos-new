// Google Drive connected in the owner panel (ignos-notify, Pengaturan kiosk → Google Drive).
// The owner signs in once there; every booth of the studio then gets short-lived access tokens from
// the panel (POST /api/v1/drive/token, with this computer's branch token) and uploads straight to
// Google. The panel also sends the owner's Drive choices (folder layout, link access, contents),
// which apply to this computer's own login as well. Both arrive in GET /api/v1/config as `drive`
// (backend/configSync.js onDrive) and are kept in data/drive-cloud.json.
import fs from "fs";
import { writeJsonAtomic } from "./safety.js";

/** Same choices as the panel (ignos-notify app/Support/DriveSettings.php). */
export const DRIVE_DEFAULTS = Object.freeze({
  layout: "branch_month_date",
  folderPrefix: "",
  link: "anyone",
  deleteAfterDays: 0,
  contents: "all",
});
const LAYOUTS = ["branch_month_date", "month_date", "date", "flat"];
/** "anyone": whoever has the link may view; "comment": view and comment; "private": the studio's account only. */
const LINKS = ["anyone", "comment", "private"];
const CONTENTS = ["all", "prints", "raw"];
const DELETE_AFTER = [0, 7, 14, 30, 60, 90, 180, 365];
export const PREFIX_MAX = 40;

const pick = (value, list, fallback) => (list.includes(value) ? value : fallback);

export function normalizeDriveSettings(input) {
  const s = input && typeof input === "object" ? input : {};
  const prefix = String(s.folderPrefix ?? "").replace(/[\u0000-\u001f\u007f/\\]+/g, " ").replace(/\s+/g, " ").trim().slice(0, PREFIX_MAX);
  const days = Number(s.deleteAfterDays);
  return {
    layout: pick(s.layout, LAYOUTS, DRIVE_DEFAULTS.layout),
    folderPrefix: prefix,
    link: pick(s.link, LINKS, DRIVE_DEFAULTS.link),
    deleteAfterDays: DELETE_AFTER.includes(days) ? days : 0,
    contents: pick(s.contents, CONTENTS, DRIVE_DEFAULTS.contents),
  };
}

const cleanId = (v) => (typeof v === "string" && /^[A-Za-z0-9_-]{5,120}$/.test(v) ? v : null);

/** The owner's extra files for every customer folder (backend/driveExtras.js). */
export function normalizeDriveFiles(input) {
  if (!Array.isArray(input)) return [];
  return input.slice(0, 20).flatMap((f) => {
    const name = String(f?.name ?? "").replace(/[\u0000-\u001f\u007f/\\]+/g, " ").trim().slice(0, 120);
    const size = Number(f?.size);
    if (!/^[0-9a-f-]{36}$/.test(f?.id ?? "") || !/^[0-9a-f]{64}$/.test(f?.sha256 ?? "") || !/\.(jpg|png|pdf)$/.test(name) || !(size > 0)) return [];
    return [{ id: f.id, name, access: f.access === "comment" ? "comment" : "folder", size, sha256: f.sha256 }];
  });
}

/** The panel's `drive` block as kept on this computer. */
export function parseDriveCloud(input) {
  const d = input && typeof input === "object" ? input : {};
  return {
    connected: d.connected === true,
    needsReconnect: d.needsReconnect === true,
    email: typeof d.email === "string" ? d.email.slice(0, 200) : null,
    rootFolderId: cleanId(d.rootFolderId),
    rootFolderName: typeof d.rootFolderName === "string" ? d.rootFolderName.slice(0, 200) : null,
    settings: normalizeDriveSettings(d.settings),
    files: normalizeDriveFiles(d.files),
  };
}

export function readDriveCloud(file) {
  try {
    return parseDriveCloud(JSON.parse(fs.readFileSync(file, "utf8")));
  } catch {
    return parseDriveCloud(null);
  }
}

/** Saves the panel's block; returns true when something changed. */
export function writeDriveCloud(file, input) {
  const next = parseDriveCloud(input);
  if (JSON.stringify(readDriveCloud(file)) === JSON.stringify(next) && fs.existsSync(file)) return false;
  writeJsonAtomic(file, next);
  return true;
}

/** The studio's Drive login in the panel changed: other account, other folder, connected or not. */
export const drivePanelLoginChanged = (before, after) =>
  before.email !== after.email || before.rootFolderId !== after.rootFolderId || usesPanelDrive(before) !== usesPanelDrive(after);

/** Uploads go through the panel's login: connected there, not waiting for the owner to reconnect. */
export const usesPanelDrive = (cloud) => Boolean(cloud?.connected && !cloud.needsReconnect);

const MONTH_NAMES = ["januari", "februari", "maret", "april", "mei", "juni", "juli", "agustus", "september", "oktober", "november", "desember"];
const MONTH_SHORTS = ["JAN", "FEB", "MAR", "APR", "MEI", "JUN", "JUL", "AGU", "SEP", "OKT", "NOV", "DES"];
const pad = (n) => String(n).padStart(2, "0");

/**
 * Where a session's folder goes under "Pocip Softcopy" and what it is called.
 * parents: folders from the top, each { name, alternatives } (found case-insensitively, made when missing).
 */
export function sessionFolderPlan({ settings, branch = null, studioName = "", customerName = "", now = new Date() }) {
  const s = normalizeDriveSettings(settings);
  const day = now.getDate();
  const isoDate = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(day)}`;
  const time = `${pad(now.getHours())}.${pad(now.getMinutes())}`;
  const label = (s.folderPrefix || String(studioName || "").trim()).toUpperCase() || "SESI FOTO";
  const who = String(customerName || "").trim();
  const suffix = who ? ` (${who})` : "";
  const month = { name: MONTH_NAMES[now.getMonth()], alternatives: [] };
  const date = { name: `${day} - ${MONTH_SHORTS[now.getMonth()]}`, alternatives: [`${pad(day)} - ${MONTH_SHORTS[now.getMonth()]}`] };

  if (s.layout === "flat") return { parents: [], name: `${isoDate} ${time} - ${label}${suffix}` };
  if (s.layout === "date") return { parents: [{ name: isoDate, alternatives: [] }], name: `${label} - ${time}${suffix}` };
  const parents = s.layout === "branch_month_date" && branch ? [{ name: String(branch), alternatives: [] }, month, date] : [month, date];
  return { parents, name: `${label} - ${time}${suffix}` };
}

/** A Pas Foto of a softcopy-only package (PasFoto.tsx): never printed, it is what the customer bought. */
export const isSoftcopyResult = (name) => /^pasfoto-softcopy-.*\.jpg$/i.test(name);

/** Which of a session's files go to Drive (all of them stay in the local archive). */
export function filesToUpload(names, printNames, contents) {
  const prints = new Set(printNames);
  const mode = pick(contents, CONTENTS, "all");
  if (mode === "prints") return names.filter((n) => prints.has(n));
  if (mode === "raw") return names.filter((n) => !prints.has(n) || isSoftcopyResult(n));
  return [...names];
}

/**
 * Access tokens from the panel, kept until 2 minutes before they end.
 * getConfig: () => { url, token } (this computer's connection to the owner server) or null.
 */
export function createPanelTokenSource({ getConfig, fetchImpl = fetch, now = Date.now, timeoutMs = 20_000 }) {
  let cached = null;
  let pending = null;
  const fetchToken = async () => {
    const config = getConfig();
    if (!config?.url || !config?.token) {
      throw Object.assign(new Error("Komputer ini belum tersambung ke server owner (Admin → Status Booth → Laporan ke Owner)."), { code: "no_owner_server" });
    }
    let res;
    try {
      res = await fetchImpl(`${config.url}/api/v1/drive/token`, {
        method: "POST",
        headers: { "X-Pocip-Token": config.token, Accept: "application/json" },
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err) {
      throw Object.assign(new Error(`Server owner tidak bisa dihubungi untuk akses Google Drive: ${err.message}`), { code: "offline" });
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.accessToken) {
      throw Object.assign(new Error(data.error || `Server owner menjawab HTTP ${res.status}.`), { code: data.code || "drive_error" });
    }
    return { accessToken: data.accessToken, expiresAt: Number(data.expiresAt) || now() + 3_000_000, rootFolderId: cleanId(data.rootFolderId), email: data.email || null };
  };
  return {
    /** This computer is connected to the owner server (the only way to reach the panel's Drive). */
    available() {
      const config = getConfig();
      return Boolean(config?.url && config?.token);
    },
    async get() {
      if (cached && cached.expiresAt - now() > 120_000) return cached;
      pending ??= fetchToken().then((t) => (cached = t)).finally(() => { pending = null; });
      return pending;
    },
    clear() { cached = null; },
  };
}
