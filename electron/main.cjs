// Pocip Kiosk desktop app: runs the kiosk server (server.js) with Electron's own Node, then shows
// the kiosk from http://localhost:5000 in a full-screen window. Nothing else needs to be installed
// on the studio computer. This machine's data lives outside the app (POCIP_DATA_DIR) so an update
// can replace the app without touching settings, sessions or photos. Updates (updater.cjs) replace
// only the server + UI "payload"; this shell stays as installed.
const { app, BrowserWindow, dialog, powerSaveBlocker, session, shell } = require("electron");
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const net = require("node:net");
const http = require("node:http");
const path = require("node:path");
const { importLegacyData, isEmptyDataDir, MARKER_FILE } = require("./dataImport.cjs");
const updater = require("./updater.cjs");
const { PUBLIC_KEY } = require("./updateKey.cjs");

const PORT = 5000;
const ORIGIN = `http://localhost:${PORT}`;
const BUNDLED_DIR = path.join(__dirname, ".."); // payload shipped in the installer
const USER_DIR = app.getPath("userData");
const VERSIONS_DIR = path.join(USER_DIR, "versions"); // payloads installed by updates
const DATA_DIR = process.env.POCIP_DATA_DIR ? path.resolve(process.env.POCIP_DATA_DIR) : path.join(USER_DIR, "data");
const LOG_DIR = path.join(USER_DIR, "logs");
const SETTINGS_FILE = path.join(USER_DIR, "desktop.json");
const MAX_RESTARTS = 5; // within RESTART_WINDOW_MS, then give up and show the error
const RESTART_WINDOW_MS = 10 * 60_000;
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
  const show = () => setStatus(`${text}\n\nLog: ${path.join(LOG_DIR, "server.log")}\nTekan Ctrl+Shift+Q untuk keluar.`, true);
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

async function waitUntilHealthy(timeoutMs = 60_000) {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    if (!server) return false; // exited while starting
    if (await healthy()) return true;
    await new Promise((r) => setTimeout(r, 300));
  }
  return false;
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
    candidates = updater.payloadCandidates({ bundledDir: BUNDLED_DIR, versionsDir: VERSIONS_DIR });
  } catch (err) {
    showError(err.message);
    return false;
  }
  for (const payload of candidates) {
    startServer(payload);
    if (await waitUntilHealthy()) {
      if (pendingVersion && updater.compareVersions(payload.version, pendingVersion) >= 0) pendingVersion = null;
      try { updater.cleanupVersions(VERSIONS_DIR, payload.version); } catch {}
      return true;
    }
    note(`versi ${payload.version} tidak menyala`);
    await stopServer();
    if (!payload.bundled) updater.markBad(payload.dir, "server tidak menyala");
  }
  showError("Server kiosk tidak merespons dalam 60 detik.");
  return false;
}

async function restartServer() {
  const now = Date.now();
  restarts = restarts.filter((t) => now - t < RESTART_WINDOW_MS).concat(now);
  if (restarts.length > MAX_RESTARTS) {
    if (current && !current.bundled) {
      // An update that keeps crashing: drop it and go back to the previous version.
      note(`versi ${current.version} berhenti berulang kali, kembali ke versi sebelumnya`);
      updater.markBad(current.dir, "berhenti berulang kali");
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
  if (await waitUntilHealthy()) win?.loadURL(`${ORIGIN}/`);
}

// --- Updates ---------------------------------------------------------------------------------

async function checkUpdates() {
  if (!UPDATES_ON || !current) return;
  try {
    const result = await updater.checkForUpdate({
      baseUrl: UPDATE_BASE_URL,
      versionsDir: VERSIONS_DIR,
      currentVersion: current.version,
      publicKeyPem: PUBLIC_KEY,
      log: note,
    });
    if (result.status === "installed" && updater.compareVersions(result.version, current.version) > 0) {
      pendingVersion = result.version;
      note(`update ${result.version} menunggu dipakai (malam hari, saat aplikasi dibuka lagi, atau Ctrl+Shift+U)`);
    }
  } catch (err) {
    note(`cek update gagal: ${err.message}`);
  }
}

/** Switch the running server to the newest installed payload. */
async function applyUpdate() {
  if (!pendingVersion) return;
  note(`memakai update ${pendingVersion}`);
  await win?.loadFile(path.join(__dirname, "loading.html"));
  setStatus(`Memasang pembaruan ${pendingVersion}…`);
  await stopServer();
  restarts = [];
  if (await startBestPayload()) await win?.loadURL(`${ORIGIN}/`);
}

function scheduleUpdates() {
  if (!UPDATES_ON) return;
  setTimeout(checkUpdates, FIRST_CHECK_MS);
  setInterval(checkUpdates, UPDATE_EVERY_MS);
  setInterval(() => {
    const hour = new Date().getHours();
    if (pendingVersion && hour >= NIGHT_HOURS[0] && hour < NIGHT_HOURS[1]) applyUpdate();
  }, 10 * 60_000);
}

// --- First start on this computer ---------------------------------------------------------

async function firstRun() {
  if (fs.existsSync(path.join(DATA_DIR, MARKER_FILE))) return;
  fs.mkdirSync(DATA_DIR, { recursive: true });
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
      const picked = await dialog.showOpenDialog(win, { title: "Pilih folder kiosk lama", properties: ["openDirectory"] });
      const from = picked.filePaths[0];
      if (!picked.canceled && from) {
        setStatus("Mengimpor data dari folder lama…\nFoto dan arsip bisa memakan beberapa menit.");
        try {
          const copied = await importLegacyData(from, DATA_DIR);
          marker.importedFrom = from;
          note(`imported from ${from}: ${copied.join(", ")}`);
        } catch (err) {
          await dialog.showMessageBox(win, { type: "error", title: "Impor gagal", message: "Data tidak bisa diimpor.", detail: err.message });
          note(`import failed: ${err.stack || err.message}`);
          return firstRun(); // ask again
        }
      }
    }
  }
  fs.writeFileSync(path.join(DATA_DIR, MARKER_FILE), JSON.stringify(marker, null, 2));
}

// --- Window ----------------------------------------------------------------------------------

function createWindow(settings) {
  win = new BrowserWindow({
    width: 1280,
    height: 800,
    backgroundColor: "#111416",
    title: "Pocip Kiosk",
    autoHideMenuBar: true,
    kiosk: !settings.windowed,
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  win.removeMenu();

  // Links to Drive, WhatsApp, etc. open in the normal browser, never inside the kiosk.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url)) shell.openExternal(url);
    return { action: "deny" };
  });
  win.webContents.on("will-navigate", (event, url) => {
    if (url.startsWith(ORIGIN) || url.startsWith("file:")) return;
    event.preventDefault();
    if (/^https?:/i.test(url)) shell.openExternal(url);
  });

  // Staff shortcuts: quit, reload, switch full screen / window, developer tools.
  win.webContents.on("before-input-event", (event, input) => {
    if (input.type !== "keyDown" || !(input.control || input.meta) || !input.shift) return;
    const key = input.key.toLowerCase();
    if (key === "q") { event.preventDefault(); app.quit(); }
    if (key === "r") { event.preventDefault(); win.webContents.reloadIgnoringCache(); }
    if (key === "i") { event.preventDefault(); win.webContents.toggleDevTools(); }
    if (key === "u") { event.preventDefault(); checkUpdates().then(applyUpdate); }
    if (key === "k") {
      event.preventDefault();
      const next = { ...readSettings(), windowed: win.isKiosk() };
      writeSettings(next);
      win.setKiosk(!next.windowed);
    }
  });

  win.on("closed", () => { win = null; });
  return win.loadFile(path.join(__dirname, "loading.html"));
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
