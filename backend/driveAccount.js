// Which Google account and folder this studio's softcopies go to.
//
// Every studio uses its OWN Google Drive: the owner signs in from Admin → Pesan Softcopy and the app
// creates a "Pocip Softcopy" folder there. The sign-in uses the vendor's OAuth client (Pocip's Google
// Cloud project), shipped with the app in config/google-oauth-client.json. Until that file exists,
// the client JSON already in the data folder (from the old IGNOS setup) is used.
//
// Scope drive.file: the app can only see and change files it created itself, never the rest of the
// studio's Drive.
import fs from "node:fs";
import path from "node:path";
import { writeJsonAtomic } from "./safety.js";

export const DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.file";
export const FULL_DRIVE_SCOPE = "https://www.googleapis.com/auth/drive";
export const ROOT_FOLDER_NAME = "Pocip Softcopy";
/** IGNOS's folder from before per-studio Drive. Used only with IGNOS's old full-Drive login. */
export const LEGACY_PARENT_FOLDER_ID = "1-mTsA_nr0uxSzOdjdhYa_QziTUzJztJl";

export function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

export function readDriveSettings(file) {
  const s = readJson(file);
  return s && typeof s === "object" ? s : {};
}

export function writeDriveSettings(file, settings) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  writeJsonAtomic(file, settings);
}

/** { clientId, clientSecret } from a Google client JSON ("installed" = Desktop app client). */
export function parseClientFile(file) {
  const json = readJson(file);
  const c = json?.installed || json?.web;
  return c?.client_id && c?.client_secret ? { clientId: c.client_id, clientSecret: c.client_secret } : null;
}

/** Legacy client JSON in the data folder: client_secret_<id>.apps.googleusercontent.com.json */
export function findLegacyClientFile(dataRoot) {
  try {
    const name = fs.readdirSync(dataRoot).find((f) => /^client_secret_.+\.json$/.test(f));
    return name ? path.join(dataRoot, name) : null;
  } catch {
    return null;
  }
}

/**
 * The OAuth client to use. For a saved login, the client that issued it (a refresh token only
 * works with its own client). For a new login, Pocip's bundled client, else the legacy one.
 * @returns {{clientId: string, clientSecret: string, source: "pocip"|"legacy"} | null}
 */
export function pickOAuthClient({ bundledFile, legacyFile, issuedBy = null }) {
  const pocip = bundledFile ? parseClientFile(bundledFile) : null;
  const legacy = legacyFile ? parseClientFile(legacyFile) : null;
  const candidates = [pocip && { ...pocip, source: "pocip" }, legacy && { ...legacy, source: "legacy" }].filter(Boolean);
  if (issuedBy) return candidates.find((c) => c.clientId === issuedBy) || null;
  return candidates[0] || null;
}

/** For a token saved before this file kept track: IGNOS's old login came from the legacy client. */
export function tokenIssuer(settings, token, legacyFile) {
  if (settings.clientId) return settings.clientId;
  return token ? parseClientFile(legacyFile)?.clientId || null : null;
}

/**
 * Where softcopy folders go: the folder recorded for this studio, or — for IGNOS's old full-Drive
 * login made before per-studio folders — IGNOS's original folder; otherwise a new folder is needed.
 * @returns {{ id: string, legacy?: true } | { create: true }}
 */
export function rootFolderPlan(settings, token) {
  if (settings.rootFolderId) return { id: settings.rootFolderId };
  const scopes = String(token?.scope || "").split(/\s+/);
  if (!settings.clientId && scopes.includes(FULL_DRIVE_SCOPE)) return { id: LEGACY_PARENT_FOLDER_ID, legacy: true };
  return { create: true };
}

/** Settings after a new sign-in: another account or client starts a new folder. */
export function settingsAfterLogin(previous, { clientId, email, scope }) {
  const sameAccount = previous.clientId === clientId && previous.email && previous.email === email;
  return {
    clientId,
    email: email || null,
    scope,
    connectedAt: new Date().toISOString(),
    ...(sameAccount && previous.rootFolderId ? { rootFolderId: previous.rootFolderId, rootFolderName: previous.rootFolderName } : {}),
  };
}

/**
 * Can the account that is signed in now still put files in this folder? No when the folder was
 * deleted, or was made by another Google account: a studio that switches accounts (Drive full) can
 * often still see the old folder through its link, but not add to it.
 * Anything unclear (no internet, Google busy) is thrown, so it never counts as "no".
 */
export async function folderIsUsable(drive, folderId) {
  try {
    const { data } = await drive.files.get({ fileId: folderId, fields: "id, trashed, ownedByMe, capabilities(canAddChildren)", supportsAllDrives: true });
    if (data.trashed) return false;
    return !(data.ownedByMe === false && data.capabilities?.canAddChildren === false);
  } catch (err) {
    const status = [err?.status, err?.code, err?.response?.status].map(Number).find((n) => n >= 400);
    if (status === 404 || (status === 403 && /insufficient.*permission|does not have sufficient permissions/i.test(err?.message || ""))) return false;
    throw err;
  }
}

// Below this nothing useful fits anymore; below LOW about ten sessions still do, time to act.
const FULL_BELOW = 50 * 1024 ** 2;
const LOW_BELOW = 2 * 1024 ** 3;

/** Google's storageQuota (strings) as { limitBytes, freeBytes, level }, or null for unlimited or unknown. */
export function storageState(quota) {
  const limitBytes = Number(quota?.limit);
  const used = Number(quota?.usage);
  if (!(limitBytes > 0) || !Number.isFinite(used)) return null;
  const freeBytes = Math.max(0, limitBytes - used);
  return { limitBytes, freeBytes, level: freeBytes < FULL_BELOW ? "full" : freeBytes < LOW_BELOW ? "low" : "ok" };
}

/** Asks Google for the space at most once a minute per account: the admin page checks every few seconds. */
export function createStorageCheck({ ttlMs = 60_000, now = () => Date.now() } = {}) {
  let last = { account: null, at: -Infinity, value: null };
  return async (account, load) => {
    if (last.account === account && now() - last.at < ttlMs) return last.value;
    const at = now();
    // Only extra information: when it fails, the connection itself is still fine.
    const value = await load().then(storageState, () => null);
    last = { account, at, value };
    return value;
  };
}

/** One-use states for the sign-in round trip (stops a forged callback from saving a token). */
export function createStateStore({ ttlMs = 10 * 60_000, now = () => Date.now() } = {}) {
  const states = new Map();
  return {
    issue(random) {
      for (const [k, t] of states) if (now() - t > ttlMs) states.delete(k);
      states.set(random, now());
      return random;
    },
    consume(state) {
      const t = states.get(state);
      states.delete(state);
      return t !== undefined && now() - t <= ttlMs;
    },
  };
}
