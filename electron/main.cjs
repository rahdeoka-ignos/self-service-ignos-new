// Pocip Kiosk desktop app: runs the kiosk server (server.js) with Electron's own Node, then shows
// the kiosk from http://localhost:5000 in a full-screen window. Nothing else needs to be installed
// on the studio computer. This machine's data lives outside the app (POCIP_DATA_DIR) so an update
// can replace the app without touching settings, sessions or photos. Updates (updater.cjs) replace
// only the server + UI "payload"; this shell stays as installed.
const { app, BrowserWindow, dialog, powerSaveBlocker, screen, session, shell } = require("electron");
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const net = require("node:net");
const http = require("node:http");
const path = require("node:path");
const { importLegacyData, isEmptyDataDir, formatBytes, MARKER_FILE } = require("./dataImport.cjs");
// Updates are optional: if this part of the app is damaged, the kiosk still runs the payload
// from the installer, just without updates.
let updater = null;
let PUBLIC_KEY = null;
let updaterError = null;
try {
  updater = require("./updater.cjs");
  ({ PUBLIC_KEY } = require("./updateKey.cjs"));
} catch (err) {
  updater = null;
  updaterError = err;
}

const PORT = 5000;
const IS_MAC = process.platform === "darwin";
const MOD = IS_MAC ? "Cmd" : "Ctrl"; // staff shortcuts: Cmd+Shift+… on a Mac
const ORIGIN = `http://localhost:${PORT}`;
const BUNDLED_DIR = path.join(__dirname, ".."); // payload shipped in the installer
const USER_DIR = app.getPath("userData");
const VERSIONS_DIR = path.join(USER_DIR, "versions"); // payloads installed by updates
const DATA_DIR = process.env.POCIP_DATA_DIR ? path.resolve(process.env.POCIP_DATA_DIR) : path.join(USER_DIR, "data");
const LOG_DIR = path.join(USER_DIR, "logs");
const SETTINGS_FILE = path.join(USER_DIR, "desktop.json");
const MAX_RESTARTS = 5; // within RESTART_WINDOW_MS, then give up and show the error
const RESTART_WINDOW_MS = 10 * 60_000;
const STARTUP_TIMEOUT_MS = 5 * 60_000; // waited only while the server process is alive
const UPDATE_BASE_URL = process.env.POCIP_UPDATE_URL || "https://pocip.ignosstudio.com/updates";
const UPDATES_ON = app.isPackaged || Boolean(process.env.POCIP_UPDATE_URL);
const UPDATE_EVERY_MS = 6 * 60 * 60_000;
const FIRST_CHECK_MS = Number(process.env.POCIP_UPDATE_FIRST_CHECK_MS) || 60_000; // shortened in tests
const NIGHT_HOURS = [2, 5]; // a downloaded update is switched to between 02:00 and 05:00

let win = null;
let server = null;
let current = null; // payload the server runs: { dir, version, bundled? }
let pendingVersion = null; // downloaded, used after the next switch
let quitting = false;
let restarts = [];

// --- Settings of this computer (window mode, start at login) ------------------------------

function readSettings() {
  try {
    return { windowed: false, openAtLogin: true, ...JSON.parse(fs.readFileSync(SETTINGS_FILE, "utf8")) };
  } catch {
    return { windowed: process.env.POCIP_WINDOWED === "1", openAtLogin: true };
  }
}

function writeSettings(settings) {
  fs.mkdirSync(USER_DIR, { recursive: true });
  fs.writeFileSync(SETTINGS_FILE, JSON.stringify(settings, null, 2));
}

// --- Logging ---------------------------------------------------------------------------------

function openLog() {
  fs.mkdirSync(LOG_DIR, { recursive: true });
  const file = path.join(LOG_DIR, "server.log");
  try {
    if (fs.statSync(file).size > 5 * 1024 * 1024) fs.renameSync(file, path.join(LOG_DIR, "server.old.log"));
  } catch {}
  return fs.createWriteStream(file, { flags: "a" });
}
const log = openLog();
const note = (line) => log.write(`[${new Date().toISOString()}] [desktop] ${line}\n`);

// --- Loading / error screen ------------------------------------------------------------------

function setStatus(text, isError = false) {
  if (!win || win.isDestroyed()) return;
  const js = `document.getElementById("status").textContent = ${JSON.stringify(text)};
    document.body.classList.toggle("error", ${isError});`;
  win.webContents.executeJavaScript(js).catch(() => {});
}

function showError(text) {
  note(`error: ${text}`);
  if (!win || win.isDestroyed()) return;
  const show = () => setStatus(`${text}\n\nLog: ${path.join(LOG_DIR, "server.log")}\nTekan ${MOD}+Shift+Q untuk keluar.`, true);
  if (win.webContents.getURL().startsWith(ORIGIN)) win.loadFile(path.join(__dirname, "loading.html")).then(show);
  else show();
}

// --- Kiosk server ----------------------------------------------------------------------------

function portInUse(port) {
  return new Promise((resolve) => {
    const socket = net.connect({ port, host: "127.0.0.1" });
    socket.once("connect", () => { socket.destroy(); resolve(true); });
    socket.once("error", () => resolve(false));
    socket.setTimeout(1000, () => { socket.destroy(); resolve(false); });
  });
}

function healthy() {
  return new Promise((resolve) => {
    const req = http.get(`http://127.0.0.1:${PORT}/healthz`, { timeout: 1500 }, (res) => {
      res.resume();
      resolve(res.statusCode === 200);
    });
    req.on("error", () => resolve(false));
    req.on("timeout", () => { req.destroy(); resolve(false); });
  });
}

/**
 * Wait for the server just started to answer. A first start right after installing, importing or
 * updating can take a minute or more (the computer is busy scanning thousands of new files), so
 * this waits as long as the process is alive, up to STARTUP_TIMEOUT_MS.
 * @returns {Promise<"healthy"|"exited"|"timeout">}
 */
async function waitForServer(timeoutMs = STARTUP_TIMEOUT_MS) {
  const child = server;
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    if (!server || server !== child) return "exited";
    if (await healthy()) return "healthy";
    await new Promise((r) => setTimeout(r, 300));
  }
  return "timeout";
}

function startServer(payload) {
  note(`starting server ${payload.version}${payload.bundled ? " (bawaan installer)" : ""} (app ${payload.dir}, data ${DATA_DIR})`);
  const child = spawn(process.execPath, [path.join(payload.dir, "server.js")], {
    cwd: payload.dir,
    env: { ...process.env, ELECTRON_RUN_AS_NODE: "1", POCIP_DATA_DIR: DATA_DIR, POCIP_DESKTOP: "1" },
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });
  child.stdout.pipe(log, { end: false });
  child.stderr.pipe(log, { end: false });
  child.on("exit", (code, signal) => {
    note(`server exited (code ${code}, signal ${signal})`);
    if (server === child) server = null;
    if (!quitting && !child.stopping) restartServer();
  });
  server = child;
  current = payload;
}

/** Stop the server on purpose (switching version, quitting) and wait until the port is free. */
async function stopServer() {
  const child = server;
  if (!child) return;
  child.stopping = true;
  server = null;
  const exited = new Promise((resolve) => child.once("exit", resolve));
  child.kill();
  await Promise.race([exited, new Promise((r) => setTimeout(r, 5000))]);
  for (let i = 0; i < 20 && (await portInUse(PORT)); i++) await new Promise((r) => setTimeout(r, 250));
}

/**
 * Run the best payload that comes up healthy: the newest installed update, else older ones,
 * else the one from the installer. An update that does not start is marked bad and skipped.
 */
async function startBestPayload() {
  let candidates;
  try {
    candidates = updater
      ? updater.payloadCandidates({ bundledDir: BUNDLED_DIR, versionsDir: VERSIONS_DIR })
      : [bundledPayload()];
  } catch (err) {
    showError(err.message);
    return false;
  }
  for (const payload of candidates) {
    const startedAt = Date.now();
    startServer(payload);
    const slow = setTimeout(() => setStatus("Menjalankan server kiosk…\nStart pertama setelah dipasang atau diperbarui butuh sedikit lebih lama, mohon tunggu."), 15_000);
    const result = await waitForServer();
    clearTimeout(slow);
    if (result === "healthy") {
      note(`server ${payload.version} siap dalam ${((Date.now() - startedAt) / 1000).toFixed(1)} detik`);
      if (pendingVersion && updater?.compareVersions(payload.version, pendingVersion) >= 0) pendingVersion = null;
      try { updater?.cleanupVersions(VERSIONS_DIR, payload.version); } catch {}
      writeUpdateStatus();
      return true;
    }
    // Only a server that stops while starting, or never answers, is a broken version; slow is fine.
    const reason = result === "exited" ? "server berhenti saat menyala" : `server tidak merespons dalam ${STARTUP_TIMEOUT_MS / 60_000} menit`;
    note(`versi ${payload.version}: ${reason}`);
    await stopServer();
    if (!payload.bundled) updater?.markBad(payload.dir, reason);
  }
  showError("Server kiosk tidak bisa dijalankan.");
  return false;
}

async function restartServer() {
  const now = Date.now();
  restarts = restarts.filter((t) => now - t < RESTART_WINDOW_MS).concat(now);
  if (restarts.length > MAX_RESTARTS) {
    if (current && !current.bundled) {
      // An update that keeps crashing: drop it and go back to the previous version.
      note(`versi ${current.version} berhenti berulang kali, kembali ke versi sebelumnya`);
      updater?.markBad(current.dir, "berhenti berulang kali");
      restarts = [];
      if (await startBestPayload()) win?.loadURL(`${ORIGIN}/`);
      return;
    }
    showError("Server kiosk berhenti berulang kali dan tidak dijalankan lagi.");
    return;
  }
  await new Promise((r) => setTimeout(r, 2000));
  if (quitting || server) return;
  startServer(current);
  if ((await waitForServer()) === "healthy") win?.loadURL(`${ORIGIN}/`);
}

/** The payload shipped in the installer, read without the updater module. */
function bundledPayload() {
  const pkg = JSON.parse(fs.readFileSync(path.join(BUNDLED_DIR, "package.json"), "utf8"));
  return { dir: BUNDLED_DIR, version: pkg.version, bundled: true };
}

// --- Updates ---------------------------------------------------------------------------------
//
// Admin → Lisensi & Versi shows what happens here: this shell writes UPDATE_STATUS_FILE into the
// data folder, the kiosk server reads it (backend/appUpdate.js) and drops UPDATE_REQUEST_FILE when
// the owner clicks "Cek sekarang" / "Pasang sekarang". Keep the file names in sync with that module.

const UPDATE_STATUS_FILE = path.join(DATA_DIR, "app-update-status.json");
const UPDATE_REQUEST_FILE = path.join(DATA_DIR, "app-update-request.json");
const REQUEST_MAX_AGE_MS = 2 * 60_000; // an older request (e.g. from before a restart) is ignored
const updateInfo = { checking: false, applying: false, lastCheckAt: null, lastResult: null, lastError: null };

function writeUpdateStatus() {
  const status = {
    shell: 1,
    updatesOn: UPDATES_ON && Boolean(updater),
    running: current?.version ?? null,
    bundled: Boolean(current?.bundled),
    pending: pendingVersion,
    nightHours: NIGHT_HOURS,
    everyHours: UPDATE_EVERY_MS / 3_600_000,
    ...updateInfo,
    writtenAt: new Date().toISOString(),
  };
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const tmp = `${UPDATE_STATUS_FILE}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(status, null, 2));
    fs.renameSync(tmp, UPDATE_STATUS_FILE);
  } catch (err) {
    note(`status update tidak bisa ditulis: ${err.message}`);
  }
}

function takeUpdateRequest() {
  let request;
  try {
    request = JSON.parse(fs.readFileSync(UPDATE_REQUEST_FILE, "utf8"));
  } catch {
    return; // no request (or a half-written one, read again next round)
  }
  try { fs.rmSync(UPDATE_REQUEST_FILE, { force: true }); } catch {}
  if (!(Date.now() - Date.parse(request?.at) < REQUEST_MAX_AGE_MS)) return;
  note(`permintaan dari Admin: ${request.action}`);
  if (request.action === "check") checkUpdates();
  else if (request.action === "apply") applyUpdate();
}

async function checkUpdates() {
  if (!UPDATES_ON || !current || !updater || updateInfo.checking) return;
  updateInfo.checking = true;
  writeUpdateStatus();
  try {
    const result = await updater.checkForUpdate({
      baseUrl: UPDATE_BASE_URL,
      versionsDir: VERSIONS_DIR,
      currentVersion: current.version,
      publicKeyPem: PUBLIC_KEY,
      // Asset folders (templates, add-on videos) already here are copied instead of downloaded.
      reuseDirs: [current.dir, BUNDLED_DIR],
      log: note,
    });
    updateInfo.lastResult = result;
    updateInfo.lastError = null;
    if (result.status === "installed" && updater.compareVersions(result.version, current.version) > 0) {
      pendingVersion = result.version;
      note(`update ${result.version} menunggu dipakai (malam hari, saat aplikasi dibuka lagi, atau ${MOD}+Shift+U)`);
    }
  } catch (err) {
    updateInfo.lastError = err.message;
    note(`cek update gagal: ${err.message}`);
  } finally {
    updateInfo.checking = false;
    updateInfo.lastCheckAt = new Date().toISOString();
    writeUpdateStatus();
  }
}

/** Switch the running server to the newest installed payload. */
async function applyUpdate() {
  if (!pendingVersion || updateInfo.applying) return;
  updateInfo.applying = true;
  writeUpdateStatus();
  try {
    note(`memakai update ${pendingVersion}`);
    await win?.loadFile(path.join(__dirname, "loading.html"));
    setStatus(`Memasang pembaruan ${pendingVersion}…`);
    await stopServer();
    restarts = [];
    if (await startBestPayload()) {
      await win?.loadURL(`${ORIGIN}/`);
      if (adminWin && !adminWin.isDestroyed()) adminWin.reload();
    }
  } finally {
    updateInfo.applying = false;
    writeUpdateStatus();
  }
}

function scheduleUpdates() {
  writeUpdateStatus();
  setInterval(takeUpdateRequest, 3_000);
  if (!UPDATES_ON) return;
  setTimeout(checkUpdates, FIRST_CHECK_MS);
  setInterval(checkUpdates, UPDATE_EVERY_MS);
  setInterval(() => {
    const hour = new Date().getHours();
    if (pendingVersion && hour >= NIGHT_HOURS[0] && hour < NIGHT_HOURS[1]) applyUpdate();
  }, 10 * 60_000);
}

// --- First start on this computer ---------------------------------------------------------
//
// The marker file in the data folder records how the first start was settled. While an import is
// running it says { importing: true, importFrom }, so an import that was cut off (app closed,
// power loss) is finished on the next start, before the kiosk server ever runs on half the data.

function readMarker() {
  try { return JSON.parse(fs.readFileSync(path.join(DATA_DIR, MARKER_FILE), "utf8")); } catch { return null; }
}

function writeMarker(marker) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(path.join(DATA_DIR, MARKER_FILE), JSON.stringify(marker, null, 2));
}

async function askImportFolder() {
  const picked = await dialog.showOpenDialog(win, { title: "Pilih folder kiosk lama", properties: ["openDirectory"] });
  return picked.canceled ? null : picked.filePaths[0] || null;
}

/** Copy from the old folder with progress. @returns {Promise<boolean>} true when complete */
async function runImport(from, marker) {
  writeMarker({ ...marker, importing: true, importFrom: from });
  note(`import from ${from}`);
  try {
    const result = await importLegacyData(from, DATA_DIR, {
      onProgress: ({ files, totalFiles, bytes, totalBytes }) => setStatus(
        `Mengimpor data dari folder lama…\n${files.toLocaleString("id-ID")} dari ${totalFiles.toLocaleString("id-ID")} file `
        + `(${formatBytes(bytes)} dari ${formatBytes(totalBytes)})\n\n`
        + "Kalau aplikasi tertutup, impor dilanjutkan saat dibuka lagi.",
      ),
    });
    note(`import done: ${result.copied} copied, ${result.skipped} already there, ${formatBytes(result.totalBytes)} (${result.entries.join(", ")})`);
    writeMarker({ ...marker, importing: false, importFrom: undefined, importedFrom: from, importedAt: new Date().toISOString() });
    return true;
  } catch (err) {
    note(`import failed: ${err.stack || err.message}`);
    const { response } = await dialog.showMessageBox(win, {
      type: "error",
      title: "Impor gagal",
      message: "Data tidak bisa diimpor.",
      detail: err.message,
      buttons: ["Coba lagi", "Pilih folder lain…", "Lanjutkan tanpa sisa data"],
      defaultId: 0,
      cancelId: 2,
    });
    if (response === 0) return runImport(from, marker);
    if (response === 1) {
      const other = await askImportFolder();
      if (other) return runImport(other, marker);
    }
    writeMarker({ ...marker, importing: false, importFrom: undefined, importedFrom: from, incomplete: true });
    return false;
  }
}

/**
 * Ctrl+Shift+D: copy anything still missing from an old kiosk folder (e.g. an import that was cut
 * off by an older version of this app). Never overwrites, so it is safe on a running kiosk.
 */
async function reimport() {
  const from = await askImportFolder();
  if (!from) return;
  await win?.loadFile(path.join(__dirname, "loading.html"));
  setStatus("Menghentikan server untuk impor…");
  await stopServer();
  await runImport(from, readMarker() || { createdAt: new Date().toISOString() });
  restarts = [];
  setStatus("Menjalankan server kiosk…");
  if (await startBestPayload()) await win?.loadURL(`${ORIGIN}/`);
}

async function firstRun() {
  const existing = readMarker();
  if (existing && !existing.importing) return;
  fs.mkdirSync(DATA_DIR, { recursive: true });

  if (existing?.importing) {
    // Finish an import that was cut off last time.
    const from = existing.importFrom;
    if (from && fs.existsSync(from)) {
      await runImport(from, existing);
      return;
    }
    const { response } = await dialog.showMessageBox(win, {
      type: "warning",
      title: "Pocip Kiosk",
      message: "Impor data sebelumnya belum selesai.",
      detail: `Folder lama tidak ditemukan lagi:\n${from || "(tidak tercatat)"}`,
      buttons: ["Pilih folder lama…", "Lanjutkan tanpa sisa data"],
      defaultId: 0,
      cancelId: 1,
    });
    const other = response === 0 ? await askImportFolder() : null;
    if (other) await runImport(other, existing);
    else writeMarker({ ...existing, importing: false, incomplete: true });
    return;
  }

  const marker = { createdAt: new Date().toISOString(), importedFrom: null };
  if (isEmptyDataDir(DATA_DIR)) {
    const { response } = await dialog.showMessageBox(win, {
      type: "question",
      title: "Pocip Kiosk",
      message: "Pocip Kiosk baru pertama kali dijalankan di komputer ini.",
      detail: "Kalau komputer ini sebelumnya menjalankan kiosk dari folder kode (misalnya self-service-ignos-new), "
        + "impor datanya supaya harga, branding, template, sesi, foto, lisensi, dan pengaturan printer tetap sama.",
      buttons: ["Impor dari folder lama…", "Mulai baru"],
      defaultId: 0,
      cancelId: 1,
    });
    if (response === 0) {
      const from = await askImportFolder();
      if (from) {
        await runImport(from, marker);
        return;
      }
    }
  }
  writeMarker(marker);
}

// --- Windows ---------------------------------------------------------------------------------
//
// The kiosk window is for customers (full screen). Staff work in a separate Admin/Kasir window
// (Ctrl+Shift+A), which can sit on a second monitor at the cash desk; it replaces the second
// browser tab used before the desktop app. Both remember where they were on this computer.

let adminWin = null;
const WEB_PREFS = { contextIsolation: true, nodeIntegration: false, sandbox: true };

/** True when the saved bounds still overlap a connected monitor (it may have been unplugged). */
function onSomeDisplay(bounds) {
  if (!bounds || !Number.isFinite(bounds.x) || !Number.isFinite(bounds.width)) return false;
  return screen.getAllDisplays().some(({ workArea: a }) =>
    bounds.x < a.x + a.width && bounds.x + bounds.width > a.x && bounds.y < a.y + a.height && bounds.y + bounds.height > a.y);
}

function saveBounds(key, w) {
  if (!w || w.isDestroyed() || w.isMinimized()) return;
  const bounds = w.isKiosk?.() || w.isFullScreen() ? w.getBounds() : w.getNormalBounds();
  writeSettings({ ...readSettings(), [key]: { ...bounds, maximized: w.isMaximized() } });
}

function rememberBounds(key, w) {
  let timer;
  const later = () => { clearTimeout(timer); timer = setTimeout(() => saveBounds(key, w), 500); };
  w.on("move", later);
  w.on("resize", later);
  w.on("close", () => { clearTimeout(timer); saveBounds(key, w); });
}

/**
 * Outside links (Drive, WhatsApp, …) open in the normal browser, but never from the customer's
 * kiosk window: a browser on the kiosk computer would let a customer leave the kiosk. Staff open
 * them from the Admin/Kasir window instead.
 */
function openOutside(w, url) {
  if (!/^https?:/i.test(url)) return;
  // Staff may open admin pages inside the kiosk window too (PIN on the kiosk); only customer
  // screens are locked.
  const onAdminPage = (() => { try { return new URL(w.webContents.getURL()).pathname.startsWith("/admin"); } catch { return false; } })();
  // Alur Softcopy with "Buka WhatsApp": the customer's "Kirim softcopy" opens a chat to their own
  // number with the message filled in. Only that exact wa.me form passes; nothing else leaves.
  const softcopyChat = /^https:\/\/wa\.me\/62\d{8,13}\?text=[^#\s]*$/.test(url);
  if (w === win && !onAdminPage && !softcopyChat) {
    note(`link luar dari layar kiosk diblokir: ${url.slice(0, 120)}`);
    return;
  }
  shell.openExternal(url);
}

/** Link rules, staff shortcuts and new-window handling shared by every window of the app. */
function wireWindow(w) {
  const wc = w.webContents;
  // Our own pages and generated files (e-receipt PDFs as blob: links) open in an app window, like
  // the new browser tab they used to open. Drive, WhatsApp, etc. open in the normal browser.
  wc.setWindowOpenHandler(({ url }) => {
    if (url.startsWith(ORIGIN) || url.startsWith(`blob:${ORIGIN}`)) {
      return {
        action: "allow",
        // plugins: Electron's built-in PDF viewer, so an e-receipt shows instead of downloading.
        overrideBrowserWindowOptions: { width: 1100, height: 850, autoHideMenuBar: true, backgroundColor: "#111416", webPreferences: { ...WEB_PREFS, plugins: true } },
      };
    }
    openOutside(w, url);
    return { action: "deny" };
  });
  wc.on("did-create-window", (child) => {
    child.removeMenu();
    wireWindow(child);
  });
  wc.on("will-navigate", (event, url) => {
    if (url.startsWith(ORIGIN) || url.startsWith("file:") || url.startsWith("blob:")) return;
    event.preventDefault();
    openOutside(w, url);
  });

  // Staff shortcuts (Cmd on a Mac).
  wc.on("before-input-event", (event, input) => {
    if (input.type !== "keyDown" || !(input.control || input.meta) || !input.shift) return;
    const key = input.key.toLowerCase();
    const run = (fn) => { event.preventDefault(); fn(); };
    if (key === "q") run(() => app.quit());
    if (key === "r") run(() => wc.reloadIgnoringCache());
    if (key === "i") run(() => wc.toggleDevTools());
    if (key === "a") run(() => openAdminWindow());
    // Straight to Pesan Softcopy, so sending a customer's link never shows the Dashboard (sales).
    if (key === "s") run(() => openAdminWindow("/admin/message"));
    if (key === "u") run(() => checkUpdates().then(applyUpdate));
    if (key === "d") run(() => reimport());
    if (key === "k" && w === win) run(() => toggleKiosk());
  });
}

/** Ctrl+Shift+K on the kiosk window: full screen ↔ normal window (e.g. to move it to another monitor). */
function toggleKiosk() {
  const windowed = win.isKiosk();
  if (windowed) saveBounds("kioskBounds", win);
  win.setKiosk(!windowed);
  syncAdminParent();
  writeSettings({ ...readSettings(), windowed });
  if (!windowed) saveBounds("kioskBounds", win);
}

function createWindow(settings) {
  const saved = onSomeDisplay(settings.kioskBounds) ? settings.kioskBounds : null;
  win = new BrowserWindow({
    ...(saved ? { x: saved.x, y: saved.y, width: saved.width, height: saved.height } : { width: 1280, height: 800 }),
    backgroundColor: "#111416",
    title: "Pocip Kiosk",
    autoHideMenuBar: true,
    kiosk: !settings.windowed, // full screen on the monitor the window was last on
    webPreferences: WEB_PREFS,
  });
  win.removeMenu();
  wireWindow(win);
  rememberBounds("kioskBounds", win);
  // The kiosk window is the app: closing it closes the admin window too.
  win.on("closed", () => {
    win = null;
    app.quit();
  });
  return win.loadFile(path.join(__dirname, "loading.html"));
}

/**
 * Ctrl+Shift+A: the Admin/Kasir window (one at a time). It asks for the admin PIN like a new tab did.
 * Ctrl+Shift+S opens it on Pesan Softcopy; an open window then moves to that page.
 */
/**
 * macOS puts a kiosk (full screen) window in a Space of its own and kiosk mode blocks Cmd+Tab, so
 * a separate Admin window would open behind it, out of reach. While the kiosk is full screen on a
 * Mac, the Admin window is attached to it (a child window shows above its parent, in the same
 * Space); as a normal window (Cmd+Shift+K) it is free again, e.g. for the cashier's monitor.
 */
function syncAdminParent() {
  if (!IS_MAC || !adminWin || adminWin.isDestroyed()) return;
  const parent = win && !win.isDestroyed() && win.isKiosk() ? win : null;
  if (adminWin.getParentWindow() !== parent) adminWin.setParentWindow(parent);
}

function openAdminWindow(route = null) {
  if (adminWin && !adminWin.isDestroyed()) {
    syncAdminParent();
    if (adminWin.isMinimized()) adminWin.restore();
    if (route && !adminWin.webContents.getURL().startsWith(`${ORIGIN}${route}`)) adminWin.loadURL(`${ORIGIN}${route}`);
    adminWin.show();
    adminWin.focus();
    return adminWin;
  }
  route ??= "/admin";
  const saved = readSettings().adminBounds;
  const fits = onSomeDisplay(saved);
  adminWin = new BrowserWindow({
    ...(fits ? { x: saved.x, y: saved.y, width: saved.width, height: saved.height } : { width: 1280, height: 860 }),
    minWidth: 900,
    minHeight: 600,
    title: "Pocip Admin",
    backgroundColor: "#111416",
    autoHideMenuBar: true,
    webPreferences: WEB_PREFS,
  });
  adminWin.removeMenu();
  syncAdminParent();
  if (fits && saved.maximized) adminWin.maximize();
  wireWindow(adminWin);
  rememberBounds("adminBounds", adminWin);
  adminWin.on("closed", () => { adminWin = null; });
  adminWin.loadURL(`${ORIGIN}${route}`);
  adminWin.focus();
  return adminWin;
}

function allowOwnPages() {
  // Camera, microphone, full screen and clipboard for the kiosk itself; nothing for other sites.
  const ours = (url) => typeof url === "string" && url.startsWith(ORIGIN);
  session.defaultSession.setPermissionRequestHandler((wc, permission, done, details) => done(ours(details.requestingUrl || wc.getURL())));
  session.defaultSession.setPermissionCheckHandler((wc, permission, origin) => ours(origin));
}

// --- App lifecycle ---------------------------------------------------------------------------

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.focus();
  });

  app.whenReady().then(async () => {
    if (updaterError) note(`update dimatikan, modul updater rusak: ${updaterError.message}`);
    const settings = readSettings();
    if (app.isPackaged) app.setLoginItemSettings({ openAtLogin: settings.openAtLogin !== false });
    powerSaveBlocker.start("prevent-display-sleep");
    allowOwnPages();
    await createWindow(settings);

    if (await portInUse(PORT)) {
      showError("Port 5000 sudah dipakai program lain.\nKemungkinan kiosk versi lama (run.bat / node server.js) masih berjalan. Tutup dulu, lalu buka Pocip Kiosk lagi.");
      return;
    }
    await firstRun();
    setStatus("Menjalankan server kiosk…");
    if (await startBestPayload()) await win.loadURL(`${ORIGIN}/`);
    scheduleUpdates();
  });

  app.on("before-quit", () => {
    quitting = true;
    if (server) { server.stopping = true; server.kill(); }
  });
  app.on("window-all-closed", () => app.quit());
}
