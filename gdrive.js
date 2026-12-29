import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { APP_DIR, DATA_ROOT } from "./backend/paths.js";
import {
  DRIVE_SCOPE, ROOT_FOLDER_NAME, LEGACY_PARENT_FOLDER_ID,
  readJson, readDriveSettings, writeDriveSettings, findLegacyClientFile,
  pickOAuthClient, tokenIssuer, rootFolderPlan, settingsAfterLogin, folderIsUsable, createStorageCheck,
} from "./backend/driveAccount.js";
import { readDriveCloud, usesPanelDrive, sessionFolderPlan } from "./backend/driveCloud.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Kept for older callers; the real folder now comes from rootFolderId() (per studio).
export const PARENT_FOLDER_ID = LEGACY_PARENT_FOLDER_ID;
// Google credentials belong to this machine's data folder (see backend/paths.js); the vendor's
// OAuth client ships with the app (see backend/driveAccount.js).
const TOKEN_FILE_PATH = path.join(DATA_ROOT, "oauth-token.json");
const DRIVE_SETTINGS_PATH = path.join(DATA_ROOT, "data", "google-drive.json");
const BUNDLED_CLIENT_PATH = path.join(APP_DIR, "config", "google-oauth-client.json");
const SERVICE_KEY_FILE_PATH = path.join(DATA_ROOT, "ignos-kiosk-960d579fddd3.json");
const FOLDER_MIME = "application/vnd.google-apps.folder";
// Google Drive connected in the owner panel, and the owner's Drive choices (backend/driveCloud.js).
export const DRIVE_CLOUD_PATH = path.join(DATA_ROOT, "data", "drive-cloud.json");
let panelTokens = null;
/** server.js hands over the panel token source (createPanelTokenSource) once the server starts. */
export function usePanelTokens(source) { panelTokens = source; }
export const driveCloud = () => readDriveCloud(DRIVE_CLOUD_PATH);
/** Uploads use the panel's login: it is connected there and this computer can reach the panel. */
export const panelDriveActive = () => Boolean(panelTokens?.available?.()) && usesPanelDrive(driveCloud());

// The Drive library is loaded the first time Drive is used, not when the server starts: loading it
// opens dozens of files, which on a freshly installed kiosk (antivirus scanning every new file)
// noticeably delays the first start. Only the Drive API is needed, so @googleapis/drive replaces
// the full googleapis package (≈950 files at startup).
let driveLib;
const loadDriveLib = async () => (driveLib ??= await import("@googleapis/drive"));

const legacyClientFile = () => findLegacyClientFile(DATA_ROOT);
const readToken = () => readJson(TOKEN_FILE_PATH);
const driveSettings = () => readDriveSettings(DRIVE_SETTINGS_PATH);

/** OAuth client for the saved login (or, with `forNewLogin`, the one a new sign-in should use). */
function oauthClient({ forNewLogin = false } = {}) {
  const settings = driveSettings();
  return pickOAuthClient({
    bundledFile: BUNDLED_CLIENT_PATH,
    legacyFile: legacyClientFile(),
    issuedBy: forNewLogin ? null : tokenIssuer(settings, readToken(), legacyClientFile()),
  });
}

/** Drive login or service key present on this computer (a file check; nothing is loaded or sent). */
export function hasDriveCredentials() {
  if (panelDriveActive()) return true;
  return (fs.existsSync(TOKEN_FILE_PATH) && oauthClient() !== null) || fs.existsSync(SERVICE_KEY_FILE_PATH);
}

/** A sign-in is possible: an OAuth client is available (bundled with the app or legacy). */
export function canConnectDrive() {
  return oauthClient({ forNewLogin: true }) !== null;
}

// Inisialisasi Google Drive Client (Menggunakan OAuth 2.0 user credentials)
export async function getDriveClient() {
  const { drive: createDrive, auth: googleAuth } = await loadDriveLib();
  if (panelDriveActive()) {
    // The panel keeps the login; this computer only ever holds an access token of about an hour.
    const token = await panelTokens.get();
    const panelClient = new googleAuth.OAuth2();
    panelClient.refreshHandler = async () => {
      panelTokens.clear();
      const fresh = await panelTokens.get();
      return { access_token: fresh.accessToken, expiry_date: fresh.expiresAt };
    };
    panelClient.setCredentials({ access_token: token.accessToken, expiry_date: token.expiresAt });
    return createDrive({ version: "v3", auth: panelClient });
  }
  const client = fs.existsSync(TOKEN_FILE_PATH) ? oauthClient() : null;
  if (client) {
    const tokens = readToken();
    const oauth2Client = new googleAuth.OAuth2(client.clientId, client.clientSecret);
    oauth2Client.setCredentials(tokens);

    // Otomatis update token jika refresh
    oauth2Client.on("tokens", (newTokens) => {
      try {
        const currentDiskTokens = readToken() || {};
        const merged = { ...tokens, ...currentDiskTokens, ...newTokens };
        // Pastikan refresh_token tidak pernah hilang jika Google hanya mengembalikan access_token baru
        if (!merged.refresh_token) {
          merged.refresh_token = currentDiskTokens.refresh_token || tokens.refresh_token;
        }
        fs.writeFileSync(TOKEN_FILE_PATH, JSON.stringify(merged, null, 2), "utf8");
      } catch (err) {
        console.error("[GDrive] Gagal mengupdate token baru ke disk:", err);
      }
    });

    return createDrive({ version: "v3", auth: oauth2Client });
  }

  // Fallback to Service Account jika OAuth belum dibuat
  if (fs.existsSync(SERVICE_KEY_FILE_PATH)) {
    const auth = new googleAuth.GoogleAuth({
      keyFile: SERVICE_KEY_FILE_PATH,
      scopes: ["https://www.googleapis.com/auth/drive"],
    });
    return createDrive({ version: "v3", auth });
  }

  if (fs.existsSync(TOKEN_FILE_PATH)) {
    throw new Error("Login Google Drive ini dibuat dengan client OAuth yang tidak ada lagi di aplikasi. Sambungkan ulang Google Drive.");
  }
  throw new Error("Google Drive belum disambungkan. Buka Admin → Pesan Softcopy, lalu klik Sambungkan Google Drive.");
}

/**
 * The studio's softcopy folder ("Pocip Softcopy"), created in their Drive the first time it is
 * needed. IGNOS's old full-Drive login keeps using IGNOS's original folder until it signs in again.
 */
export async function rootFolderId(drive) {
  if (panelDriveActive()) {
    const id = (await panelTokens.get()).rootFolderId || driveCloud().rootFolderId;
    if (!id) throw new Error("Folder Pocip Softcopy studio belum dibuat. Sambungkan ulang Google Drive dari panel owner.");
    return id;
  }
  const settings = driveSettings();
  const plan = rootFolderPlan(settings, readToken());
  if (plan.id) return plan.id;
  drive ??= await getDriveClient();
  const created = await drive.files.create({
    requestBody: { name: ROOT_FOLDER_NAME, mimeType: FOLDER_MIME },
    fields: "id, name",
  });
  writeDriveSettings(DRIVE_SETTINGS_PATH, { ...driveSettings(), rootFolderId: created.data.id, rootFolderName: created.data.name });
  console.log(`[GDrive] Folder "${created.data.name}" dibuat di Google Drive studio.`);
  return created.data.id;
}

/** Forget a recorded folder that no longer exists (deleted in Drive) so the next upload makes a new one. */
function forgetRootFolder(id) {
  const settings = driveSettings();
  if (settings.rootFolderId !== id) return;
  const { rootFolderId: _id, rootFolderName: _name, ...rest } = settings;
  writeDriveSettings(DRIVE_SETTINGS_PATH, rest);
}

// ── Sign-in, run by the kiosk server itself (no separate script) ─────────────────────────────

/** Google's sign-in page for this studio's owner. redirectUri must point back to this server. */
export async function driveAuthUrl(redirectUri, state) {
  const client = oauthClient({ forNewLogin: true });
  if (!client) {
    throw new Error("Client Google belum terpasang di aplikasi (config/google-oauth-client.json). Hubungi vendor Pocip.");
  }
  const { auth: googleAuth } = await loadDriveLib();
  const oauth2 = new googleAuth.OAuth2(client.clientId, client.clientSecret, redirectUri);
  return oauth2.generateAuthUrl({ access_type: "offline", prompt: "select_account consent", scope: [DRIVE_SCOPE], state });
}

/** Finish the sign-in: save the login, record the account, and make sure the softcopy folder exists. */
export async function finishDriveAuth(code, redirectUri) {
  const client = oauthClient({ forNewLogin: true });
  if (!client) throw new Error("Client Google belum terpasang di aplikasi.");
  const { auth: googleAuth, drive: createDrive } = await loadDriveLib();
  const oauth2 = new googleAuth.OAuth2(client.clientId, client.clientSecret, redirectUri);
  const { tokens } = await oauth2.getToken(code);
  if (!tokens.refresh_token) throw new Error("Google tidak mengirim izin jangka panjang. Ulangi Sambungkan Google Drive.");
  oauth2.setCredentials(tokens);
  const drive = createDrive({ version: "v3", auth: oauth2 });
  const about = await drive.about.get({ fields: "user(emailAddress, displayName)" });
  const email = about.data.user?.emailAddress || null;

  fs.writeFileSync(TOKEN_FILE_PATH, JSON.stringify(tokens, null, 2), "utf8");
  writeDriveSettings(DRIVE_SETTINGS_PATH, settingsAfterLogin(driveSettings(), { clientId: client.clientId, email, scope: tokens.scope || DRIVE_SCOPE }));
  await rootFolderId(drive);
  return { email, folderName: driveSettings().rootFolderName || ROOT_FOLDER_NAME };
}

/** Remove this computer's Drive login (e.g. to switch to another Google account). Files in Drive stay. */
export function disconnectDrive() {
  fs.rmSync(TOKEN_FILE_PATH, { force: true });
  fs.rmSync(DRIVE_SETTINGS_PATH, { force: true });
}

const storageCheck = createStorageCheck();
const driveStorage = (drive, account) =>
  storageCheck(account, async () => (await drive.about.get({ fields: "storageQuota(limit, usage)" })).data.storageQuota);

/** What Admin shows: account, folder, space left, and whether the login still works. */
export async function driveStatus() {
  const drive = await getDriveClient();
  if (panelDriveActive()) {
    const cloud = driveCloud();
    const id = await rootFolderId(drive);
    const folder = (await drive.files.get({ fileId: id, fields: "id, name" })).data;
    return {
      email: cloud.email, folderId: folder.id, folderName: folder.name,
      folderUrl: `https://drive.google.com/drive/folders/${folder.id}`, legacyFolder: false, client: "panel", viaPanel: true,
      storage: await driveStorage(drive, `panel ${cloud.email} ${cloud.rootFolderId}`),
    };
  }
  const settings = driveSettings();
  let id = await rootFolderId(drive);
  let folder;
  try {
    folder = (await drive.files.get({ fileId: id, fields: "id, name, trashed", supportsAllDrives: true })).data;
    if (folder.trashed) throw Object.assign(new Error("trashed"), { code: 404 });
  } catch (err) {
    if (err?.code !== 404 || id === LEGACY_PARENT_FOLDER_ID) throw err;
    forgetRootFolder(id); // the folder was deleted in Drive: make a new one
    id = await rootFolderId(drive);
    folder = (await drive.files.get({ fileId: id, fields: "id, name" })).data;
  }
  return {
    email: settings.email || null,
    folderId: folder.id,
    folderName: folder.name,
    folderUrl: `https://drive.google.com/drive/folders/${folder.id}`,
    legacyFolder: id === LEGACY_PARENT_FOLDER_ID,
    connectedAt: settings.connectedAt || null, // changes with every sign-in: the page sees that another account is in
    storage: await driveStorage(drive, `own ${settings.email} ${settings.connectedAt}`),
    client: oauthClient()?.source || (fs.existsSync(SERVICE_KEY_FILE_PATH) ? "service-account" : null),
  };
}

/** Can the Google account connected now add files to this session folder? (backend/driveAccount.js) */
export async function canUploadTo(folderId) {
  return folderIsUsable(await getDriveClient(), folderId);
}

/**
 * Tes koneksi ke parent folder
 */
export async function testFolderAccess(folderId) {
  const drive = await getDriveClient();
  const res = await drive.files.get({
    fileId: folderId ?? (await rootFolderId(drive)),
    fields: "id, name, mimeType",
    supportsAllDrives: true,
  });
  return res.data;
}

/**
 * Cari folder di dalam parentId secara case-insensitive. Jika belum ada, buat baru.
 * @param {import("@googleapis/drive").drive_v3.Drive} drive
 * @param {string} folderName - Nama folder yang dicari / dibuat
 * @param {string} parentId - ID folder induk
 * @param {string[]} [alternativeMatches] - Variasi nama lain yang cocok jika ada
 * @returns {Promise<string>} folderId
 */
export async function getOrCreateSubfolder(drive, folderName, parentId, alternativeMatches = []) {
  const q = `'${parentId}' in parents and mimeType = 'application/vnd.google-apps.folder' and trashed = false`;
  const listRes = await drive.files.list({
    q,
    fields: "files(id, name)",
    supportsAllDrives: true,
    includeItemsFromAllDrives: true,
  });

  const allMatches = [folderName, ...alternativeMatches].map((m) => m.toLowerCase());
  const existing = (listRes.data.files || []).find((f) =>
    allMatches.includes(f.name.toLowerCase())
  );

  if (existing) {
    return existing.id;
  }

  const createRes = await drive.files.create({
    resource: {
      name: folderName,
      mimeType: "application/vnd.google-apps.folder",
      parents: [parentId],
    },
    fields: "id, name",
    supportsAllDrives: true,
  });

  return createRes.data.id;
}

/**
 * Folder for one customer session, placed as the owner chose in the panel (backend/driveCloud.js
 * sessionFolderPlan). Default: Pocip Softcopy → [Cabang] → bulan → tanggal → "<STUDIO> - 16.37 (nama)".
 * The session folder is tagged appProperties.pocipSession=1 so the panel's auto-delete can find it,
 * and is opened to anyone with the link (view, or also comment) unless the owner chose "Hanya akun Google studio".
 * @param {string} customerName - Nama customer (opsional)
 * @param {{ branch?: string|null, parentFolderId?: string, studioName?: string, now?: Date }} [options]
 * @returns {Promise<{ folderId: string, photosFolderId: string, folderName: string, webViewLink: string }>}
 */
export async function createCustomerFolder(customerName = "", { branch = null, parentFolderId = null, studioName = "", now = new Date() } = {}) {
  const drive = await getDriveClient();
  parentFolderId ??= await rootFolderId(drive); // this studio's "Pocip Softcopy" folder
  const { settings } = driveCloud();
  const plan = sessionFolderPlan({ settings, branch, studioName, customerName, now });

  let parentId = parentFolderId;
  for (const part of plan.parents) {
    parentId = await getOrCreateSubfolder(drive, part.name, parentId, part.alternatives);
  }
  const folderName = plan.name;

  const folder = await drive.files.create({
    resource: {
      name: folderName,
      mimeType: "application/vnd.google-apps.folder",
      parents: [parentId],
      appProperties: { pocipSession: "1" },
    },
    fields: "id, name, webViewLink",
    supportsAllDrives: true,
  });

  const folderId = folder.data.id;

  // 5. Siapa saja yang punya link boleh melihat & mengunduh (kecuali owner memilih akses terbatas).
  if (settings.link !== "private") {
    await drive.permissions.create({
      fileId: folderId,
      resource: {
        role: settings.link === "comment" ? "commenter" : "reader",
        type: "anyone",
      },
      supportsAllDrives: true,
    });
  }

  // 6. Buat subfolder untuk membungkus hasil foto customer: "FOTONYA DI SINI KAKAK"
  const photosFolderId = await getOrCreateSubfolder(
    drive,
    "FOTONYA DI SINI KAKAK",
    folderId,
    ["FOTONYA DISINI KAK", "FOTOYA DI SINI KAKAK", "FOTONYA DISINI KAKAK"]
  );

  // 7. Ambil webViewLink yang valid
  const folderInfo = await drive.files.get({
    fileId: folderId,
    fields: "id, name, webViewLink",
    supportsAllDrives: true,
  });

  return {
    folderId,
    photosFolderId,
    folderName,
    webViewLink: folderInfo.data.webViewLink,
    link: settings.link,
  };
}

/**
 * One of the owner's extra files (backend/driveExtras.js) into a session folder. Tagged with its id,
 * so a retry after an unclear failure (`again`) finds the copy that did arrive instead of adding a second.
 */
export async function uploadExtraFile(folderId, file, localPath, { again = false } = {}) {
  const drive = await getDriveClient();
  if (again) {
    const found = await drive.files.list({
      q: `'${folderId}' in parents and appProperties has { key='pocipFile' and value='${file.id}' } and trashed = false`,
      fields: "files(id)", supportsAllDrives: true, includeItemsFromAllDrives: true,
    });
    if (found.data.files?.length) return found.data.files[0].id;
  }
  const created = await drive.files.create({
    requestBody: { name: file.name, parents: [folderId], appProperties: { pocipFile: file.id } },
    media: { body: fs.createReadStream(localPath) },
    fields: "id", supportsAllDrives: true,
  });
  return created.data.id;
}

/** A file of uploadExtraFile leaves the folder: to the trash, from where the owner can still take it back. */
export async function trashExtraFile(folderId, id) {
  const drive = await getDriveClient();
  const found = await drive.files.list({
    q: `'${folderId}' in parents and appProperties has { key='pocipFile' and value='${id}' } and trashed = false`,
    fields: "files(id)", supportsAllDrives: true, includeItemsFromAllDrives: true,
  });
  for (const f of found.data.files || []) await drive.files.update({ fileId: f.id, requestBody: { trashed: true }, supportsAllDrives: true });
}

/** Whoever has the link may comment on this one file, also in a folder they may only view. */
export async function allowFileComments(fileId) {
  const drive = await getDriveClient();
  await drive.permissions.create({ fileId, requestBody: { role: "commenter", type: "anyone" }, fields: "id, role", supportsAllDrives: true });
}

/**
 * Upload satu file ke folder tertentu di Google Drive
 * @param {string} localFilePath - Path file di disk lokal
 * @param {string} targetFolderId - ID folder Google Drive tujuan
 * @param {string} [fileName] - Nama file di Google Drive (opsional)
 */
export async function uploadFileToDrive(localFilePath, targetFolderId, fileName) {
  const drive = await getDriveClient();
  const name = fileName || path.basename(localFilePath);

  const fileMetadata = {
    name,
    parents: [targetFolderId],
  };

  const media = {
    body: fs.createReadStream(localFilePath),
  };

  const res = await drive.files.create({
    resource: fileMetadata,
    media,
    fields: "id, name, webViewLink",
    supportsAllDrives: true,
  });

  return res.data;
}

/**
 * Upload banyak file sekaligus ke folder sesi dengan progress callback
 * @param {string[]} filePaths - Array path file lokal
 * @param {string} targetFolderId - ID folder Google Drive tujuan
 * @param {Function} [onProgress] - Callback (currentCount, totalCount, fileName, status)
 */
export async function uploadMultipleFiles(filePaths, targetFolderId, onProgress = null) {
  const results = [];
  const failures = [];
  const total = filePaths.length;
  for (const filePath of filePaths) {
    const name = path.basename(filePath);
    try {
      if (!fs.existsSync(filePath)) throw new Error("File lokal tidak ditemukan");
      if (onProgress) await onProgress(results.length, total, name, "uploading");
      const uploaded = await uploadFileToDrive(filePath, targetFolderId);
      results.push(uploaded);
      if (onProgress) await onProgress(results.length, total, name, "done");
    } catch (err) {
      failures.push({ name, error: err.message });
      if (onProgress) await onProgress(results.length, total, name, "failed");
    }
  }
  if (failures.length) {
    const error = new Error(`${failures.length} file gagal diunggah. Foto tetap disimpan di antrean lokal.`);
    error.failures = failures;
    throw error;
  }
  return results;
}
