import { prepareGallery, publishGallery } from "./backend/photoTransfer.js";
import { createCameraImporter } from "./backend/cameraImport.js";
import { createImportHistory } from "./backend/importHistory.js";
import { createDeviceWatcher } from "./backend/deviceWatcher.js";
import { createMtpQueue } from "./backend/mtpQueue.js";
import { listImportBackups, cleanImportBackups, IMPORT_BACKUP_KEEP_LATEST } from "./backend/importBackups.js";
import { summarizeSessions, buildReport, transactionsCsv, dailyCsv } from "./backend/reports.js";
import crypto from "crypto";
import os from "os";
import { exec, execSync, execFile, spawn } from "child_process";
import express from "express";
import fs from "fs";
import path from "path";
import cors from "cors";
import sharp from "sharp";
import multer from "multer";
import pdfToPrinter from "pdf-to-printer";
const { print, getPrinters } = pdfToPrinter;
import { cupsPrint, cupsListPrinters, cupsPrinterStatus, cupsCancelAllJobs, cupsCancelJobs, resolveQueueName } from "./backend/cupsPrinter.js";
import { normalizeCancelRequest, windowsCancelScript, cancelMessage, cleanPowerShellError, cupsJobRef, windowsJobIdsFor, printQueueState, unprintedEntries, cancelBlocker, cancelledRecord, CANCEL_WINDOW_MS } from "./backend/printCancel.js";
import { applyPrintInset, hasInset, removeQuietly, normalizePrintInset } from "./backend/printInset.js";
import { createPrintLog, findPrintFiles, reprintCopies, printFileOf, PRINT_STATUSES, THIS_COMPUTER } from "./backend/printLog.js";
import { createBoothResults } from "./backend/boothResults.js";
import { createPaperStock, paperWarnings, inkWarnings, readInkMarkers } from "./backend/supplies.js";
import { createBoothRegistry, summarizeBoothSessions, startHeartbeat } from "./backend/boothStatus.js";
import { readOwnerNotifyConfig, writeOwnerNotifyConfig, buildOwnerNotifyConfig, publicOwnerNotifyConfig, buildOwnerReport, sendOwnerReport, startOwnerReporter, pairWithLicense, DEFAULT_NOTIFY_URL } from "./backend/ownerReport.js";
import { verifyLicenseKey as verifyLicenseKeyWith, chooseNewerLicense, installedLicenseExp } from "./backend/license.js";
import { LICENSE_PUBLIC_KEY } from "./backend/licensePublicKey.js";
import {
  readBranches, writeBranches, createBranch, updateBranch, deleteBranch, restoreMissingBranches,
  readActiveBranchId, writeActiveBranch, resolveActiveBranch, applyBranchToBranding, normalizeReviewUrl,
} from "./backend/branch.js";
import { cancelHubJobs, clearHubQueues, readHubConfig, tokenMatches, forwardPrintJob, fetchHubStatus, hubUnreachableStatus, HUB_TOKEN_HEADER, buildHubConfigFromForm, parseHubConfig, lanAddresses, sendHeartbeat, fetchHubBooths } from "./backend/printHub.js";
// Windows: pdf-to-printer (SumatraPDF) + PowerShell spooler. macOS/Linux: CUPS (lp/lpstat).
const IS_WINDOWS = process.platform === "win32";

// Disable sharp cache to release file locks on Windows
sharp.cache(false);
import { fileURLToPath } from "url";
import { createCustomerFolder, uploadExtraFile, trashExtraFile, allowFileComments, uploadMultipleFiles, hasDriveCredentials, canConnectDrive, driveAuthUrl, finishDriveAuth, disconnectDrive, driveStatus, usePanelTokens, driveCloud, DRIVE_CLOUD_PATH, canUploadTo } from "./gdrive.js";
import { createPanelTokenSource, writeDriveCloud, filesToUpload, drivePanelLoginChanged } from "./backend/driveCloud.js";
import { createExtrasCache, createDriveExtras, EXTRAS_RETRY_MS } from "./backend/driveExtras.js";
import { createStateStore } from "./backend/driveAccount.js";
import { askBooth, bookingPlaces, BILL_ACTIONS, cleanUse, describeUse, OWNER_HEADER, refusal } from "./backend/boothDesk.js";
import { createSessionReceipts, isWorkSheet, MAX_RECEIPT_BYTES, sessionPhotosDir } from "./backend/sessionReceipts.js";
import { readOnboarding, updateOnboarding, onboardingStatus } from "./backend/onboarding.js";

import { createQueueUploader, WAITS_FOR_FIRST } from "./backend/uploadQueue.js";
import { cleanQueue } from "./backend/queueClean.js";
import { queuedSessionIds, sessionFolderName } from "./backend/sessionFolder.js";
import { createQueueJob, uploadErrorReason, AUTO_EVERY_MS } from "./backend/queueJob.js";
import { createAdminSessions, roleForPin, staffPinProblem, OWNER, STAFF } from "./backend/security.js";
import { childPath, writeJsonAtomic } from "./backend/safety.js";
import { printReadyPhoto } from "./backend/printColor.js";
import { DATA_ROOT, APP_DIR, seedDataRoot, starterTemplatesDir } from "./backend/paths.js";
import { priceKioskSession, reportPrints, reportSoftcopy, nonNegative, applyBranchPrices, withCleanBranchPrices, keepBookingPrices, cleanStudioRates } from "./backend/pricing.js";
import { cleanInstagram, createTransactionSync, startTransactionSync } from "./backend/transactionSync.js";
import { createConfigSync, startConfigSync, RESOLVED } from "./backend/configSync.js";
import { presetCatalog } from "./backend/themePresetRequest.js";
import { applyBranchTheme, splitThemeSave, applyAllPresetRequests } from "./backend/branchTheme.js";
import { createAddonMedia, installerAppDir } from "./backend/addonMedia.js";
import { createAddonPanel } from "./backend/addonPanel.js";
import { createTemplateFiles, createTemplateSync } from "./backend/templateSync.js";
import { isStarter, starterPricing, resetFor, needsPrices } from "./backend/starter.js";
import { createPhotoInbox, createScreenPresence, sendPhotosToBooth, boothUrl, boothCanReceive, PHOTO_SEND_MIN_VERSION } from "./backend/photoSend.js";
import { revealFile, openFolder } from "./backend/revealFile.js";
import { createKeepsakes, hasKeepsake } from "./backend/keepsake.js";
import { createSessionExtras, firstSession, nameOf, sharedDriveFolder } from "./backend/sessionExtras.js";
import { createCurrentCustomer, requireCustomerName, cleanCustomerName, parseSessionStart } from "./backend/sessionCustomer.js";
import { createWebBooking, createPayTickets, bookingPatch, sessionBill, buildPayment, memberLine, publicPayment, receiptMessage, cancelReason, PAY_METHODS, REFRESH_EVERY_MS as BOOKING_REFRESH_MS } from "./backend/webBooking.js";
import { createTill } from "./backend/till.js";
import { readAppUpdateStatus, requestAppUpdate, ACTIONS as APP_UPDATE_ACTIONS } from "./backend/appUpdate.js";
import { normalizeReviewInvite } from "./backend/reviewInvite.js";
import { parseSoftcopyFlow, readSoftcopyFlow, writeSoftcopyFlow, publicSoftcopyFlow, normalizePhone, maskPhone, buildSoftcopyMessage, waLink, sendViaGateway, createSoftcopyOutbox, RETRY_EVERY_MS as SOFTCOPY_RETRY_MS, MAX_SENDS_PER_SESSION, SESSION_SEND_WINDOW_MS, afterLinkChange, waitsForStaff } from "./backend/softcopySend.js";

const app = express();
// The desktop app always uses 5000; POCIP_PORT only lets a second test server run on one computer.
const SERVER_PORT = Number(process.env.POCIP_PORT) || 5000;
const adminSessions = createAdminSessions();
const allowedOrigins = new Set([
  "http://localhost:5173", "http://127.0.0.1:5173",
  "http://localhost:4173", "http://127.0.0.1:4173",
  // The built UI served by this server itself (desktop app): same-origin POSTs still send Origin.
  "http://localhost:5000", "http://127.0.0.1:5000",
  ...(process.env.IGNOS_ALLOWED_ORIGINS || "").split(",").map((s) => s.trim()).filter(Boolean),
]);
app.use((req, res, next) => {
  if (req.headers.origin && !allowedOrigins.has(req.headers.origin)) {
    return res.status(403).json({ error: "Origin tidak diizinkan." });
  }
  next();
});
app.use(cors({ origin: (origin, done) => done(null, !origin || allowedOrigins.has(origin)), credentials: true }));
app.use(express.json({ limit: "30mb" }));
app.use("/api", adminSessions.middleware);
app.use("/api", (req, res, next) => {
  if (req.method !== "GET" && /^\/(pricing|branding|kiosk-theme|branches|softcopy-flow|templates|categories)(\/|$)/.test(req.path)) {
    res.on("finish", () => { if (res.statusCode < 400) configSyncRunner?.runSoon(); });
  }
  next();
});

// Customer screen: reload on Home when settings changed (Pengaturan cloud).
app.get("/api/config-sync/stamp", (req, res) => res.json({ stamp: settingsStamp }));
// Admin: revenue is counted from the booking web's receipts, so this computer's totals are session values.
// `booking`: this kiosk reads the web's bookings and turns payments taken here into its receipts.
app.get("/api/web-cashier", (req, res) => {
  const webCashier = configSync?.webCashier() ?? null;
  res.json({ webCashier: webCashier && { ...webCashier, booking: webBooking.connected(), offline: webBooking.offline() }, payments: takesPayments() });
});
// Admin: when this computer last matched the studio's settings on the owner server.
app.get("/api/config-sync/status", (req, res) => {
  res.json({ connected: Boolean(transactionNotifyConfig()), ...(configSync ? configSync.status() : { lastSyncAt: null, lastError: null, versions: {} }), templates: templateSync.status() });
});

let cameraImporter;
let manualUploadBusy = false;
app.use("/api", (req, res, next) => {
  if ((cameraImporter?.busy || manualUploadBusy) && req.method !== "GET" && ["/save-print", "/upload-session-gdrive", "/clear-photos", "/upload-photos", "/storage-clean", "/camera-import/import", "/camera-import/scan"].includes(req.path)) {
    return res.status(409).json({ success: false, error: "Impor foto sedang berlangsung. Tunggu hingga galeri siap." });
  }
  next();
});

// fix __dirname di ES module
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
// Code lives in the app folder; this machine's data (settings, sessions, photos, templates) in
// DATA_ROOT, which is the same folder unless POCIP_DATA_DIR points elsewhere (desktop app).
seedDataRoot();

const PHOTOS_DIR = path.join(DATA_ROOT, "public/photos");
const THUMBS_DIR = path.join(DATA_ROOT, "public/thumbnails");
const UPLOAD_QUEUE_DIR = path.join(DATA_ROOT, "storage/upload_queue");
const ARCHIVE_DIR = path.join(DATA_ROOT, "storage/archive");
const CAMERA_CACHE_DIR = path.join(DATA_ROOT, "storage/camera_cache");
// Customer receipts (backend/sessionReceipts.js): made after the session left public/photos.
const RECEIPTS_DIR = path.join(DATA_ROOT, "storage/receipts");
const IMPORT_STORAGE_DIR = path.join(DATA_ROOT, "storage", "camera_imports");

// public/photos is git-ignored (customer photos), so a fresh clone must create it.
if (!fs.existsSync(PHOTOS_DIR)) fs.mkdirSync(PHOTOS_DIR, { recursive: true });
if (!fs.existsSync(UPLOAD_QUEUE_DIR)) fs.mkdirSync(UPLOAD_QUEUE_DIR, { recursive: true });
if (!fs.existsSync(ARCHIVE_DIR)) fs.mkdirSync(ARCHIVE_DIR, { recursive: true });
if (!fs.existsSync(CAMERA_CACHE_DIR)) fs.mkdirSync(CAMERA_CACHE_DIR, { recursive: true });
const TEMPLATES_DIR = path.join(DATA_ROOT, "public/templates");
const TEMPLATES_JSON = path.join(TEMPLATES_DIR, "templates.json");
const PRINTERS_JSON = path.join(DATA_ROOT, "public/printers.json");
// Kept out of public/ because it holds the shared hub token.
const PRINT_HUB_JSON = path.join(DATA_ROOT, "data/print-hub.json");
// Laporan ke Owner: notification server URL + this branch's token (per machine, git-ignored).
const OWNER_NOTIFY_JSON = path.join(DATA_ROOT, "data/owner-notify.json");
// Transaksi online (backend/transactionSync.js): what this booth already sent, and the server
// connection a booth (kiosk role) got from its print hub. Both per machine, git-ignored.
const TRANSACTION_SYNC_JSON = path.join(DATA_ROOT, "data/transaction-sync.json");
const TRANSACTION_NOTIFY_JSON = path.join(DATA_ROOT, "data/transaction-notify.json");
// Pengaturan cloud (backend/configSync.js): which server version of each setting this computer has.
const CONFIG_SYNC_JSON = path.join(DATA_ROOT, "data/config-sync.json");
let configSyncRunner = null;
let configSync = null;
// Changes when settings arrive from the server; the customer screen reloads on Home when it does.
let settingsStamp = Date.now();
const PRINT_HUB_JOBS_DIR = path.join(DATA_ROOT, "storage/print-hub");
// Branches (cabang): the shared list (empty until the studio adds one) and the
// branch of THIS computer (git-ignored, like print-hub.json).
const BRANCHES_JSON = path.join(DATA_ROOT, "data/branches.json");
const BRANCH_JSON = path.join(DATA_ROOT, "data/branch.json");
const activeBranch = () => resolveActiveBranch(BRANCH_JSON, BRANCHES_JSON);
// Print history of this computer (git-ignored), used by Admin → Riwayat Cetak to reprint.
const printLog = createPrintLog({ file: path.join(DATA_ROOT, "data/print-log.json") });
function recordPrint(entry) {
  return printLog.record({ ...entry, branch: activeBranch()?.name || null });
}
// Print hub: backup copy of every print a booth sends (folder chosen in Admin → Riwayat Cetak).
const boothResults = createBoothResults({ configFile: path.join(DATA_ROOT, "data/booth-results.json") });
// Nama customer yang diisi staf saat import foto ke galeri komputer ini (git-ignored).
// The name lasts as long as the gallery holds the photos imported with it (see galleryStillMatches).
const currentCustomer = createCurrentCustomer({
  file: path.join(DATA_ROOT, "data/current-customer.json"),
  listPhotos: () => { try { return fs.readdirSync(PHOTOS_DIR).filter((f) => !f.startsWith(".") && /\.(jpe?g|png|webp)$/i.test(f)); } catch { return []; } },
});
// Booking web of this studio: today's bookings and the payments taken here (backend/webBooking.js).
const webBooking = createWebBooking({
  file: path.join(DATA_ROOT, "data/web-booking.json"),
  getLink: () => configSync?.webBooking() ?? null,
  getBranch: () => activeBranch()?.id || "",
  getSessions: () => { try { return readSessions(); } catch { return []; } },
  updateSession: (id, changes) => updateDriveSession(id, changes),
  // Cancelled here or in the web: the receipt in the customer's Drive folder goes as well.
  onVoided: (id) => { const s = readSessions().find((x) => x.id === id); if (s) { sessionReceipts.cancel(s); sendReceipts(); } },
});
/**
 * Do staff take the payments of sessions on this kiosk? Always with a booking web that gave its key. Not when
 * an older web records the money alone, or when the owner switched it off (a studio with a till of its own).
 */
const takesPayments = () => webBooking.connected() || (!configSync?.webCashier() && effectiveKioskTheme().theme.kioskPayments !== false);
const payTickets = createPayTickets();
// Buka & tutup kasir: the cash drawer of this branch, shared by its booths (backend/till.js).
let transactionRunner = null;
const till = createTill({
  file: path.join(DATA_ROOT, "data/till.json"),
  getConfig: () => transactionNotifyConfig(),
  getBooth: () => boothName(),
  sendSales: async () => { if (webBooking.connected()) await webBooking.flush(); await transactionRunner?.runNow(); },
});
/** Does staff count the drawer here? Only where payments are taken; the owner may switch it off (Tema & Alur). */
const countsTill = () => takesPayments() && effectiveKioskTheme().theme.cashTill !== false;
/** The booking staff picked at import. Throws when it is not in today's list any more. */
function pickedBooking(id) {
  if (id === undefined || id === null || id === "") return null;
  const booking = webBooking.find(Number(id));
  if (!booking) throw Object.assign(new Error("Booking itu tidak ada lagi di daftar hari ini. Pilih ulang bookingnya."), { status: 400 });
  return booking;
}
// Paper counted per printer profile on the machine that prints (git-ignored).
const paperStock = createPaperStock({ file: path.join(DATA_ROOT, "data/paper-stock.json") });
// Ink levels from CUPS (macOS). Printer status is polled every few seconds — also by
// kiosks through the print hub with a 4 s timeout — so reading ink must never block it:
// return the last reading at once and refresh in the background at most once a minute.
const INK_CACHE_MS = 60_000;
const inkCache = new Map();
function inkMarkersFor(queueName) {
  if (IS_WINDOWS) return null;
  const hit = inkCache.get(queueName);
  if (!hit || (!hit.refreshing && Date.now() - hit.at >= INK_CACHE_MS)) {
    const entry = { at: hit?.at ?? 0, markers: hit?.markers ?? null, refreshing: true };
    inkCache.set(queueName, entry);
    readInkMarkers(queueName)
      .then((markers) => inkCache.set(queueName, { at: Date.now(), markers, refreshing: false }))
      .catch(() => inkCache.set(queueName, { at: Date.now(), markers: entry.markers, refreshing: false }));
  }
  return inkCache.get(queueName).markers;
}
const SESSIONS_DIR = path.join(DATA_ROOT, "data");
const SESSIONS_JSON = path.join(SESSIONS_DIR, "sessions.json");

function readSessions() {
  if (!fs.existsSync(SESSIONS_JSON)) return [];
  try {
    return JSON.parse(fs.readFileSync(SESSIONS_JSON, "utf-8"));
  } catch (err) {
    throw new Error("Data transaksi tidak dapat dibaca: " + err.message);
  }
}

function writeSessions(sessions) {
  if (!fs.existsSync(SESSIONS_DIR)) {
    fs.mkdirSync(SESSIONS_DIR, { recursive: true });
  }
  writeJsonAtomic(SESSIONS_JSON, sessions);
}

function readTemplates() {
  return JSON.parse(fs.readFileSync(TEMPLATES_JSON, "utf-8"));
}
function writeTemplates(data) {
  writeJsonAtomic(TEMPLATES_JSON, data);
}

function readPrinters() {
  if (!fs.existsSync(PRINTERS_JSON)) return { version: 1, profiles: [] };
  return JSON.parse(fs.readFileSync(PRINTERS_JSON, "utf-8"));
}
function writePrinters(data) {
  // Atomic: a print reading printers.json mid-save must never see half a file.
  writeJsonAtomic(PRINTERS_JSON, data);
}

const templateImageStorage = multer.diskStorage({
  destination: (req, file, cb) => {
    let dir;
    try { dir = childPath(TEMPLATES_DIR, req.params.name); } catch (err) { return cb(err); }
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    cb(null, dir);
  },
  filename: (req, file, cb) => {
    const expected = `${file.fieldname}.png`;
    cb(null, expected);
  },
});
const uploadTemplateImage = multer({
  storage: templateImageStorage,
  limits: { fileSize: 10 * 1024 * 1024 },
});

// buat folder thumbnail kalau belum ada
if (!fs.existsSync(THUMBS_DIR)) {
  fs.mkdirSync(THUMBS_DIR, { recursive: true });
}

// serve images
app.use("/photos", express.static(PHOTOS_DIR));
// The same photos for the print canvas (src/utils/printPhotoUrl.js): always plain sRGB, so a
// CMYK or Adobe RGB photo prints in its real colours (backend/printColor.js).
const printPhotoCache = new Map(); // "path:size:mtime" → converted copy; small, newest last
app.get("/print-photos/:file", async (req, res) => {
  let filePath;
  try { filePath = childPath(PHOTOS_DIR, req.params.file); } catch { return res.status(400).json({ error: "Nama file tidak valid." }); }
  let stat;
  try { stat = fs.statSync(filePath); } catch { return res.status(404).json({ error: "Foto tidak ditemukan." }); }
  const key = `${filePath}:${stat.size}:${stat.mtimeMs}`;
  try {
    let ready = printPhotoCache.get(key);
    if (ready === undefined) {
      ready = await printReadyPhoto(filePath);
      if (ready) console.log(`[Cetak] Warna ${req.params.file} diubah ke sRGB (${ready.reason}).`);
      printPhotoCache.set(key, ready);
      while (printPhotoCache.size > 16) printPhotoCache.delete(printPhotoCache.keys().next().value);
    }
    if (!ready) return res.sendFile(filePath);
    res.set("Cache-Control", "no-cache").type(ready.contentType).send(ready.buffer);
  } catch (err) {
    // Unreadable for sharp: the canvas gets the original, as before this route existed.
    console.warn(`[Cetak] Warna ${req.params.file} tidak bisa diperiksa: ${err.message}`);
    res.sendFile(filePath);
  }
});
app.use("/thumbs", express.static(THUMBS_DIR));
// Camera previews are served through authenticated scan-bound endpoints.

// upload hasil print
const storage = multer.diskStorage({
  destination: function (req, file, cb) {
    // A customer's receipt is no photo: public/photos is the gallery of the next session.
    if (req.path !== "/api/save-print" || req.query.receipt !== "1") return cb(null, PHOTOS_DIR);
    fs.mkdir(RECEIPTS_DIR, { recursive: true }, (err) => cb(err, RECEIPTS_DIR));
  },
  filename: function (req, file, cb) {
    // Jika frontend mengirimkan nama file spesifik (bukan default "blob"), gunakan nama tersebut
    if (file.originalname && file.originalname !== "blob") {
      try { childPath(PHOTOS_DIR, file.originalname); cb(null, file.originalname); } catch (err) { cb(err); }
    } else {
      const label = (req.query.label?.toString() || "print").replace(/[^a-zA-Z0-9_-]/g, "_");
      const ext = path.extname(file.originalname) || ".png";
      cb(null, `${label}-${Date.now()}${ext}`);
    }
  },
});

const upload = multer({ storage });

function findPrinterProfile(productType) {
  if (!productType) return null;
  const data = readPrinters();
  return data.profiles.find((p) => p.appliesTo.includes(productType)) || null;
}

/**
 * Send one file to the printer of its product. Resolves to { printStatus, job }: job points at the
 * spooler job so Admin → Riwayat Cetak can cancel it while it waits (see backend/printLog.js).
 * On Windows jobIds is null: SumatraPDF does not report the id, lookupWindowsJobIds() finds it.
 */
async function autoPrintFile(filePath, productType, copiesOverride, { title, customer } = {}) {
  // Kiosk mode: the printers live on the print hub (MacBook); send the file there.
  const hub = readHubConfig(PRINT_HUB_JSON);
  if (hub.role === "kiosk") return forwardPrintJob({ hub, filePath, productType, copies: copiesOverride, customer });

  const profile = findPrinterProfile(productType);
  if (!profile) {
    // The receipt printer is optional: a studio without a thermal printer just keeps the PDF,
    // and the customer must not see a print error for it. Photo products still fail loudly.
    if (productType === "struk") return { printStatus: "skipped", job: null };
    throw new Error(`Profil printer untuk ${productType} belum dikonfigurasi. File tetap tersimpan.`);
  }
  const copies = copiesOverride ?? profile.copies ?? 1;
  if (!Number.isInteger(copies) || copies < 1 || copies > 100) throw new Error("Jumlah salinan harus 1–100.");
  if (!IS_WINDOWS) {
    // Compensate the borderless overspray measured for this printer (see backend/printInset.js).
    const padded = hasInset(profile.printInset) && /\.(png|jpe?g|webp)$/i.test(filePath)
      ? await applyPrintInset(filePath, profile.printInset, profile.printInset.paperShortMm)
      : null;
    let requestId;
    try {
      requestId = await cupsPrint(padded || filePath, {
        printer: profile.printerName, copies, scale: "fit",
        paperSize: profile.paperSize, cupsOptions: profile.cupsOptions, title,
      });
    } finally {
      // lp has copied the file into the CUPS spool once it returns.
      if (padded) removeQuietly(padded);
    }
    paperStock.consume(profile.id, copies); // one sheet per copy
    const ref = cupsJobRef(requestId);
    return { printStatus: "submitted", job: ref ? { via: "local", ...ref } : null };
  }
  await print(filePath, {
    printer: profile.printerName, copies, printDialog: false, silent: true, scale: "fit",
    ...(profile.paperSize ? { paperSize: profile.paperSize } : {}),
  });
  paperStock.consume(profile.id, copies); // one sheet per copy
  return { printStatus: "submitted", job: { via: "local", printerName: profile.printerName, documentName: path.basename(filePath), jobIds: null } };
}

/**
 * Windows: find the spooler job ids of a print SumatraPDF just sent (by file name), skipping ids
 * that another recent history entry already owns. [] when the job has already left the queue.
 */
async function lookupWindowsJobIds(job, ownEntryId = null) {
  const { success, jobs, error } = await fetchWindowsPrinterStatus();
  if (!success) throw new Error(error || "Antrean Windows tidak terbaca.");
  const claimed = printLog.list({ status: "submitted", limit: 100 })
    .filter((e) => e.id !== ownEntryId && e.job?.via === "local" && Array.isArray(e.job.jobIds))
    .flatMap((e) => e.job.jobIds);
  return windowsJobIdsFor(jobs, job, claimed);
}

/** Record a print; on Windows look up its spooler job id afterwards, without slowing the customer down. */
function recordPrintWithJob(entry, job) {
  const saved = recordPrint({ ...entry, job });
  if (saved && job?.via === "local" && job.jobIds === null) {
    lookupWindowsJobIds(job, saved.id)
      .then((jobIds) => printLog.update(saved.id, { job: { ...job, jobIds } }))
      .catch((err) => console.warn("[print-log] ID antrean Windows tidak ditemukan:", err.message));
  }
  return saved;
}

app.post("/api/save-print", upload.single("file"), async (req, res) => {
  if (!req.file) return res.status(400).json({ success: false, error: "File cetak wajib dikirim." });
  try { currentCustomer.keepFile(req.file.filename); } catch {} // a print of this session, not another customer's photo
  if (req.query.receipt !== "1") try { sessionExtras.keepPrint(req.file.filename); } catch {}
  const productType = req.query.printProfile?.toString();
  const copies = req.query.copies === undefined ? undefined : Number(req.query.copies);
  const saved = { file: `http://localhost:5000/photos/${encodeURIComponent(req.file.filename)}`, filename: req.file.filename, saved: true };
  const logEntry = { filename: req.file.filename, label: req.query.label?.toString(), productType, copies };
  // The kiosk says whose session this print belongs to (name from the import, session start), so the
  // print hub files it under that customer's folder in Hasil Booth.
  const sessionAt = parseSessionStart(req.query.sessionAt?.toString());
  const customer = sessionAt ? { name: cleanCustomerName(req.query.customer?.toString()), startedAt: sessionAt } : undefined;
  try {
    const { printStatus, job } = productType ? await autoPrintFile(req.file.path, productType, copies, { customer }) : { printStatus: "saved" };
    if (productType) recordPrintWithJob({ ...logEntry, status: printStatus }, job);
    res.json({ success: true, ...saved, printStatus });
  } catch (err) {
    recordPrint({ ...logEntry, status: "failed", error: err.message });
    res.status(502).json({ success: false, ...saved, printStatus: "failed", error: `File tersimpan, tetapi pengiriman ke printer gagal: ${err.message}. Staf dapat mencetak ulang dari Admin → Riwayat Cetak.` });
  }
});

// ── Google Drive Session Upload API & Progress Tracker ──────────────────────────────
let latestDriveSession = null;

let uploadProgress = {
  isUploading: false,
  folderName: "",
  webViewLink: "",
  customerName: "",
  total: 0,
  uploaded: 0,
  percent: 0,
  currentFile: "",
  files: [],
  updatedAt: new Date().toISOString(),
};

app.get("/api/gdrive-upload-status", (req, res) => {
  res.json(uploadProgress);
});

app.get("/api/latest-session-drive", (req, res) => {
  res.json(latestDriveSession || { success: false, message: "Belum ada sesi Google Drive" });
});

// ── Branches (cabang) — admin only ────────────────────────────────────────
function branchesState() {
  const data = readBranches(BRANCHES_JSON);
  return { data, activeBranchId: readActiveBranchId(BRANCH_JSON, data.branches) };
}

app.get("/api/branches", (req, res) => {
  try {
    const { data, activeBranchId } = branchesState();
    res.json({ success: true, branches: data.branches, activeBranchId });
  } catch (err) {
    res.status(500).json({ success: false, error: `Data cabang tidak dapat dibaca: ${err.message}` });
  }
});

app.post("/api/branches", (req, res) => {
  try {
    const { data: next, branch } = createBranch(branchesState().data, req.body);
    writeBranches(BRANCHES_JSON, next);
    res.json({ success: true, branch });
  } catch (err) {
    res.status(400).json({ success: false, error: err.message });
  }
});

app.put("/api/branches/:id", (req, res) => {
  try {
    const { data: next, branch } = updateBranch(branchesState().data, req.params.id, req.body);
    writeBranches(BRANCHES_JSON, next);
    res.json({ success: true, branch });
  } catch (err) {
    res.status(400).json({ success: false, error: err.message });
  }
});

app.delete("/api/branches/:id", (req, res) => {
  try {
    const { data, activeBranchId } = branchesState();
    writeBranches(BRANCHES_JSON, deleteBranch(data, req.params.id, activeBranchId));
    res.json({ success: true });
  } catch (err) {
    res.status(400).json({ success: false, error: err.message });
  }
});

// Which branch THIS computer belongs to.
app.put("/api/branch", (req, res) => {
  try {
    const { data } = branchesState();
    const branchId = writeActiveBranch(BRANCH_JSON, req.body?.branchId || null, data.branches);
    const branch = data.branches.find((b) => b.id === branchId) || null;
    console.log(`[Cabang] Komputer ini sekarang cabang: ${branch?.name || "(belum diatur)"}`);
    settingsStamp = Date.now(); // the customer screen reloads on Home: prices may differ per branch
    res.json({ success: true, activeBranchId: branchId });
  } catch (err) {
    res.status(400).json({ success: false, error: err.message });
  }
});

// Branding as receipts and messages should show it on this computer (branch values on top).
app.get("/api/branding/effective", (req, res) => {
  res.json(applyBranchToBranding(readBranding(), activeBranch()));
});

// ── Google Drive: each studio signs in with its own Google account (backend/driveAccount.js) ──
const isExpiredLogin = (msg) => /invalid_grant|expired|revoked|unauthorized_client|invalid_client|tidak ada lagi/i.test(msg);
const driveStates = createStateStore();
// Drive connected in the owner panel: access tokens come from there (backend/driveCloud.js).
const panelTokens = createPanelTokenSource({ getConfig: () => transactionNotifyConfig() });
usePanelTokens(panelTokens);
// The owner's extra files for every customer folder (backend/driveExtras.js).
const driveExtrasCache = createExtrasCache({ dir: path.join(DATA_ROOT, "storage/drive-files") });
// The studio's own add-on pictures, chosen in the owner panel (backend/addonPanel.js).
const addonPanel = createAddonPanel({ file: path.join(DATA_ROOT, "data/addon-panel.json"), dir: path.join(DATA_ROOT, "storage/addon-media") });
// The studio's print templates, the same on every booth (backend/templateSync.js).
const templateWork = path.join(DATA_ROOT, "storage/template-sync");
const starterTemplates = isStarter(DATA_ROOT) ? starterTemplatesDir() : null;
const templateSync = createTemplateSync({
  files: createTemplateFiles({ dir: TEMPLATES_DIR, work: templateWork }),
  stateFile: path.join(DATA_ROOT, "data/template-sync.json"),
  starter: async () => starterTemplates && createTemplateFiles({ dir: starterTemplates, work: path.join(templateWork, "starter") }).read(),
  isBusy: () => screenPresence.state().busy,
  onChange: () => { settingsStamp = Date.now(); },
});
const driveExtras = createDriveExtras({
  jobsFile: path.join(DATA_ROOT, "data/drive-extras.json"),
  getFiles: () => driveCloud().files, getPath: (file) => driveExtrasCache.path(file),
  upload: uploadExtraFile, allowComments: allowFileComments,
});
setInterval(() => { if (hasDriveCredentials()) driveExtras.process().catch((err) => console.warn("[GDrive] File tambahan:", err.message)); }, EXTRAS_RETRY_MS);
/** A customer's folder in Drive; the owner's extra files follow in the background. */
async function createSessionFolder(customerName, options) {
  const folder = await createCustomerFolder(customerName, { ...options, studioName: readBranding().studioName });
  try {
    driveExtras.add(folder.folderId, folder.link).catch((err) => console.warn("[GDrive] File tambahan:", err.message));
  } catch (err) {
    console.warn("[GDrive] File tambahan tidak bisa dijadwalkan:", err.message);
  }
  return folder;
}
// Google sends the browser back here. Same host as the page that started the sign-in, so this
// works from the app's Admin window and from a browser on this computer.
const driveRedirectUri = (req) => `http://${/^127\.0\.0\.1(:\d+)?$/.test(req.headers.host || "") ? "127.0.0.1" : "localhost"}:5000/api/gdrive/oauth2callback`;

app.get("/api/gdrive-auth-status", async (req, res) => {
  // The owner panel's Drive (connected there for every booth), shown even while this computer uses its own login.
  const cloud = driveCloud();
  const panel = { connected: cloud.connected, needsReconnect: cloud.needsReconnect, email: cloud.email, settings: cloud.settings };
  if (!hasDriveCredentials()) {
    return res.json({ connected: false, notConnected: true, canConnect: canConnectDrive(), panel,
      error: cloud.needsReconnect ? "Google Drive studio perlu disambungkan ulang oleh owner di panel." : "Google Drive belum disambungkan." });
  }
  try {
    const status = await driveStatus();
    queueJob.driveSpace(status.storage?.level);
    res.json({ connected: true, ...status, canConnect: canConnectDrive(), panel });
  } catch (err) {
    const errMsg = err?.message || String(err);
    res.json({ connected: false, isTokenExpired: isExpiredLogin(errMsg), canConnect: canConnectDrive(), panel, error: errMsg });
  }
});

// Start signing in: returns Google's page; the admin page opens it in the browser.
async function startDriveConnect(req, res) {
  try {
    const state = driveStates.issue(crypto.randomBytes(24).toString("hex"));
    const authUrl = await driveAuthUrl(driveRedirectUri(req), state);
    console.log("[GDrive] Link login Google Drive dibuat.");
    res.json({ success: true, authUrl });
  } catch (err) {
    console.error("[GDrive] Tidak bisa memulai login:", err.message);
    res.status(400).json({ success: false, error: err.message });
  }
}
app.post("/api/gdrive/connect", startDriveConnect);
app.post("/api/gdrive-trigger-auth", startDriveConnect); // older admin pages

const drivePage = (ok, title, text) => `<!doctype html><html lang="id"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}</title>
<style>body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;font:15px/1.6 system-ui,-apple-system,"Segoe UI",sans-serif;background:#111416;color:#e8eaeb;padding:24px}
.card{max-width:440px;background:#1c1f20;border:1px solid #2a2d2f;border-radius:18px;padding:28px}.dot{width:10px;height:10px;border-radius:50%;display:inline-block;margin-right:8px;background:${ok ? "#7ee2a6" : "#f18e9a"}}
h1{font-size:19px;margin:0 0 8px}p{margin:0;color:#a3aaae}</style></head><body><div class="card"><h1><span class="dot"></span>${title}</h1><p>${text}</p></div></body></html>`;
const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

app.get("/api/gdrive/oauth2callback", async (req, res) => {
  const { code, state, error } = req.query;
  if (!state || !driveStates.consume(String(state))) {
    return res.status(400).send(drivePage(false, "Link login tidak berlaku", "Link ini sudah dipakai atau kedaluwarsa. Kembali ke aplikasi dan klik Sambungkan Google Drive lagi."));
  }
  if (error || !code) {
    return res.status(400).send(drivePage(false, "Google Drive tidak disambungkan", error === "access_denied" ? "Izin tidak diberikan. Kembali ke aplikasi untuk mencoba lagi." : `Google menolak: ${escapeHtml(error || "tanpa kode")}`));
  }
  try {
    const { email, folderName } = await finishDriveAuth(String(code), driveRedirectUri(req));
    queueJob.resume();
    console.log(`[GDrive] Tersambung sebagai ${email || "(tanpa email)"}; folder: ${folderName}`);
    res.send(drivePage(true, "Google Drive tersambung", `Akun ${escapeHtml(email || "Google")} siap. Softcopy masuk ke folder "${escapeHtml(folderName)}". Tab ini boleh ditutup.`));
  } catch (err) {
    console.error("[GDrive] Gagal menyelesaikan login:", err.message);
    res.status(500).send(drivePage(false, "Google Drive gagal disambungkan", escapeHtml(err.message)));
  }
});

app.post("/api/gdrive/disconnect", (req, res) => {
  disconnectDrive();
  console.log("[GDrive] Login Google Drive di komputer ini dihapus.");
  res.json({ success: true });
});

app.get("/api/gdrive-pending-queue", (req, res) => {
  try {
    if (!fs.existsSync(UPLOAD_QUEUE_DIR)) {
      return res.json({ queue: [], job: queueJob.status() });
    }
    const sessions = new Map(readSessions().map((s) => [s.id, s]));
    const folders = fs.readdirSync(UPLOAD_QUEUE_DIR).filter((f) => {
      const fullPath = path.join(UPLOAD_QUEUE_DIR, f);
      return fs.statSync(fullPath).isDirectory();
    });

    const queue = folders.map((folderName) => {
      const folderPath = path.join(UPLOAD_QUEUE_DIR, folderName);
      const files = fs.readdirSync(folderPath);
      let sessionInfo = null;
      const infoPath = path.join(folderPath, "session_info.json");
      if (fs.existsSync(infoPath)) {
        try {
          sessionInfo = JSON.parse(fs.readFileSync(infoPath, "utf8"));
        } catch {}
      }
      const driveError = sessions.get(sessionInfo?.id)?.driveError;
      return {
        folderName,
        folderPath,
        fileCount: files.filter((f) => f.match(/\.(jpg|jpeg|png|webp|pdf)$/i)).length,
        uploadedCount: sessionInfo?.uploadedFiles?.length || 0,
        // Why the last try did not finish (null: not tried yet).
        lastError: driveError ? uploadErrorReason(driveError) : null,
        sessionInfo,
      };
    });

    res.json({ queue, job: queueJob.status() });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Queue folders of sessions the kiosk is still saving; nothing else may upload or delete them.
const preparingFolders = new Set();

/** Print hub off: this computer prints itself. A broken print-hub.json must not stop a session from being saved. */
function printsOnItsOwn() {
  try { return readHubConfig(PRINT_HUB_JSON).role === "off"; } catch { return false; }
}

function updateDriveSession(id, changes) {
  const sessions = readSessions();
  const session = sessions.find((s) => s.id === id);
  if (session) { Object.assign(session, changes); writeSessions(sessions); }
}
const uploadQueuedSession = createQueueUploader({
  queueDir: UPLOAD_QUEUE_DIR, archiveDir: ARCHIVE_DIR,
  createFolder: createSessionFolder,
  uploadFiles: uploadMultipleFiles, updateSession: updateDriveSession,
  deleteUploaded: () => deleteAfterUploadActive(),
  folderUsable: canUploadTo,
  firstFolder: (id) => firstFolder(id),
  // The customer may already have the old link: staff sees the session again and sends the new one.
  onLinkChanged: (id) => {
    const softcopySend = afterLinkChange(readSessions().find((s) => s.id === id)?.softcopySend);
    if (softcopySend) updateDriveSession(id, { softcopySend });
  },
});

// Tambahan customer: a finished session gets an addition of its own (backend/sessionExtras.js).
const sessionDirs = { queueDir: UPLOAD_QUEUE_DIR, archiveDir: ARCHIVE_DIR };
const firstFolder = (id) => sharedDriveFolder(sessionDirs, firstSession(readSessions(), id));
const sessionExtras = createSessionExtras({
  ...sessionDirs, stateFile: path.join(DATA_ROOT, "data/session-extra.json"), workDir: path.join(DATA_ROOT, "storage/session-extra"),
  photosDir: PHOTOS_DIR, thumbsDir: THUMBS_DIR, backupsDir: IMPORT_STORAGE_DIR, getSessions: () => readSessions(), currentCustomer,
});

// Struk customer di folder Drive-nya (backend/sessionReceipts.js).
const sessionReceipts = createSessionReceipts({
  dir: RECEIPTS_DIR, getSessions: () => readSessions(), updateSession: updateDriveSession,
  upload: uploadExtraFile, remove: trashExtraFile, ready: hasDriveCredentials,
  photosDir: (session) => sessionPhotosDir({ queueDir: UPLOAD_QUEUE_DIR, archiveDir: ARCHIVE_DIR }, session),
});
// Foto kenangan of a member's visit, on its way to the booking web (backend/keepsake.js).
const keepsakes = createKeepsakes({
  dir: path.join(DATA_ROOT, "data/keepsakes"), getSessions: () => readSessions(), updateSession: updateDriveSession,
  photosDir: (session) => sessionPhotosDir({ queueDir: UPLOAD_QUEUE_DIR, archiveDir: ARCHIVE_DIR }, session),
  send: (body) => webBooking.sendKeepsake(body), isOpen: (id) => webBooking.isOpen(id),
});
/** The photo of this session as screens see it, or null when it has none to choose. */
const keepsakeOf = (s) => (webBooking.memberRuns() && hasKeepsake(s, branchPricing().services) ? { state: keepsakes.stateOf(s) } : null);
const withKeepsakes = (sessions) => (webBooking.memberRuns() ? sessions.map((s) => ({ ...s, keepsake: keepsakeOf(s) })) : sessions);
const sendReceipts = () => sessionReceipts.process().catch((err) => console.warn("[GDrive] Struk:", err.message));
setInterval(sendReceipts, 60_000);
// The cashier opens a bill of this booth: from here on it is the booth's own bill route, with staff at the screen.
app.use(/^\/api\/print-hub\/session-bill(?=\/)/, requireBoothOfHub, (req, res, next) => {
  req.adminRole = STAFF;
  req.ownerChecked = req.headers[OWNER_HEADER] === "1";
  req.fromHub = true;
  next();
});
app.use((req, res, next) => {
  if (req.fromHub) req.url = req.url.replace("/api/print-hub/session-bill/", "/api/session-bill/");
  next();
});
app.use("/api/booth-bill/:booth/:id/receipt", express.raw({ type: "application/pdf", limit: MAX_RECEIPT_BYTES }));
app.use("/api/session-bill/:id/receipt", express.raw({ type: "application/pdf", limit: MAX_RECEIPT_BYTES }));

const queueJob = createQueueJob({
  listFolders: () => fs.readdirSync(UPLOAD_QUEUE_DIR, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name),
  uploadSession: uploadQueuedSession,
  isPreparing: (folder) => preparingFolders.has(folder),
  customerBusy: () => preparingFolders.size > 0 || uploadProgress.isUploading,
  driveReady: hasDriveCredentials,
  // A save that was cut off halfway ("staging") cannot be uploaded; staff see why when they try it.
  autoAllowed: (folder) => {
    if (uploadQueuedSession.isActive(folder)) return false;
    try {
      const { status, extraOf, driveFolder } = JSON.parse(fs.readFileSync(path.join(UPLOAD_QUEUE_DIR, folder, "session_info.json"), "utf8"));
      if (extraOf && firstFolder(extraOf).queued && !driveFolder && !firstFolder(extraOf).folder) return false; // its first session goes first
      return status !== "staging";
    } catch { return false; }
  },
  // "Sesi terakhir" on Pesan Softcopy stays the last customer: an old session uploaded in the
  // background must not put its link in the message form.
  onUploaded: (result, { auto }) => { if (!auto) latestDriveSession = { ...result.folderResult, createdAt: new Date().toISOString() }; },
});
setInterval(() => {
  try { queueJob.tick(); } catch (err) { console.warn("[GDrive] Unggah otomatis dilewati:", err.message); }
}, AUTO_EVERY_MS);

// Starts in the background: hundreds of photos can take long. The page follows it in GET /api/gdrive-pending-queue.
app.post("/api/gdrive-upload-pending", (req, res) => {
  try {
    const { folderName } = req.body || {};
    if (folderName && !fs.existsSync(childPath(UPLOAD_QUEUE_DIR, folderName))) throw new Error("Sesi ini sudah tidak ada di antrean.");
    const { started } = queueJob.start(folderName);
    res.json({ success: true, started, job: queueJob.status(),
      message: started ? "Antrean mulai diunggah di latar belakang." : queueJob.status().running ? "Antrean sudah sedang diunggah." : "Tidak ada antrean." });
  } catch (err) { res.status(400).json({ success: false, error: err.message }); }
});

// ── Alur Softcopy: the kiosk asks the customer's WhatsApp number and sends the Drive link ──
// (backend/softcopySend.js). Settings per machine, git-ignored because of the gateway token.
const SOFTCOPY_FLOW_JSON = path.join(DATA_ROOT, "data/softcopy-flow.json");
const softcopyOutbox = createSoftcopyOutbox(path.join(DATA_ROOT, "data/softcopy-outbox.json"));

app.get("/api/softcopy-flow", (req, res) => {
  res.json(publicSoftcopyFlow(readSoftcopyFlow(SOFTCOPY_FLOW_JSON)));
});

app.put("/api/softcopy-flow", (req, res) => {
  try {
    const saved = writeSoftcopyFlow(SOFTCOPY_FLOW_JSON, req.body || {});
    console.log(`[Softcopy] Alur softcopy disimpan: nomor WA ${saved.askPhone}, kirim ${saved.method}.`);
    res.json({ success: true, flow: publicSoftcopyFlow(saved) });
  } catch (err) {
    res.status(400).json({ success: false, error: err.message });
  }
});

// Admin: send a test message through the gateway to check the token.
app.post("/api/softcopy-flow/test", async (req, res) => {
  try {
    const phone = normalizePhone(req.body?.phone);
    const flow = readSoftcopyFlow(SOFTCOPY_FLOW_JSON);
    const branding = applyBranchToBranding(readBranding(), activeBranch());
    await sendViaGateway(flow, { phone, message: `Tes kirim softcopy dari ${branding.studioName || "studio"} berhasil ✅` });
    res.json({ success: true, message: `Pesan tes terkirim ke ${maskPhone(phone)}.` });
  } catch (err) {
    res.status(400).json({ success: false, error: err.message });
  }
});

function softcopyMessageFor(session, link) {
  const branding = applyBranchToBranding(readBranding(), activeBranch());
  return buildSoftcopyMessage({
    // Who joined the bonus was already asked for a review before the session.
    branding: session?.joinedBonus ? { ...branding, reviewInvite: null } : branding,
    customerName: session?.customerName === "Customer" ? "" : session?.customerName,
    link,
  }) + memberLine(session?.member);
}

/**
 * Asks the booking web which member card this session belongs to, and keeps it on the session. Without an
 * answer the session goes on as it was, but a bonus that could not be checked again is not taken off.
 */
async function refreshMember(session, answer) {
  if (!webBooking.connected() || session.payment || session.source !== "kiosk") return session;
  const member = await webBooking.askMember(session, activeBranch()?.id, answer);
  const kept = member ?? (session.member?.bonus && !session.member.bonus.booked ? { ...session.member, bonus: null } : session.member);
  if (JSON.stringify(kept) === JSON.stringify(session.member)) return session;
  updateDriveSession(session.id, { member: kept });
  return { ...session, member: kept };
}

// Kiosk (customer screen, no admin PIN): send this session's Drive link to the customer's number.
// Only for a session that just finished on this kiosk, a few times at most.
app.post("/api/softcopy/send", async (req, res) => {
  try {
    const flow = readSoftcopyFlow(SOFTCOPY_FLOW_JSON);
    if (flow.askPhone === "off") return res.status(400).json({ success: false, error: "Kirim softcopy lewat WhatsApp tidak aktif." });
    const sessionId = String(req.body?.sessionId || "");
    const phone = normalizePhone(req.body?.phone);
    const session = readSessions().find((s) => s.id === sessionId);
    if (!session || session.source !== "kiosk") return res.status(404).json({ success: false, error: "Sesi tidak ditemukan." });
    if (Date.now() - Date.parse(session.timestamp) > SESSION_SEND_WINDOW_MS) return res.status(400).json({ success: false, error: "Sesi ini sudah terlalu lama. Minta staf mengirim softcopy." });
    const sends = (session.softcopySend?.sends || 0) + 1;
    if (sends > MAX_SENDS_PER_SESSION) return res.status(429).json({ success: false, error: "Batas kirim untuk sesi ini sudah tercapai. Minta bantuan staf." });

    const link = session.driveWebViewLink || "";
    Object.assign(session, await refreshMember({ ...session, customerPhone: phone }));
    const record = (status, extra = {}) => updateDriveSession(sessionId, {
      customerPhone: phone,
      softcopySend: { method: flow.method, status, sends, phoneMasked: maskPhone(phone), updatedAt: new Date().toISOString(), ...extra },
    });

    if (flow.method === "manual") {
      // The kiosk opens WhatsApp itself; without a link there is nothing to send yet.
      if (!link) {
        record("waiting_staff");
        return res.json({ success: true, method: "manual", status: "waiting_staff", phoneMasked: maskPhone(phone) });
      }
      const message = softcopyMessageFor(session, link);
      record("opened");
      return res.json({ success: true, method: "manual", status: "opened", phoneMasked: maskPhone(phone), message, waUrl: waLink(phone, message) });
    }

    if (link) {
      try {
        await sendViaGateway(flow, { phone, message: softcopyMessageFor(session, link) });
        record("sent");
        console.log(`[Softcopy] Link sesi ${sessionId} terkirim ke ${maskPhone(phone)} lewat gateway.`);
        return res.json({ success: true, method: "gateway", status: "sent", phoneMasked: maskPhone(phone) });
      } catch (err) {
        console.error(`[Softcopy] Gateway gagal, masuk antrean kirim ulang: ${err.message}`);
        softcopyOutbox.add({ sessionId, phone });
        record("queued", { error: err.message });
        return res.json({ success: true, method: "gateway", status: "queued", phoneMasked: maskPhone(phone) });
      }
    }
    // Drive offline: the link comes when the upload queue runs; the outbox sends it then.
    softcopyOutbox.add({ sessionId, phone });
    record("queued", { error: "Link Drive belum siap." });
    res.json({ success: true, method: "gateway", status: "queued", phoneMasked: maskPhone(phone) });
  } catch (err) {
    res.status(400).json({ success: false, error: err.message });
  }
});

// Admin: today's kiosk sessions whose softcopy the kiosk could not deliver, for staff to send.
app.get("/api/softcopy/pending", (req, res) => {
  const items = readSessions()
    .filter((s) => waitsForStaff(s))
    .slice(0, 30)
    .map((s) => ({
      sessionId: s.id, time: s.time, customerName: s.customerName === "Customer" ? "" : s.customerName,
      phone: s.customerPhone.replace(/^62/, "0"), webViewLink: s.driveWebViewLink || "",
      status: s.softcopySend.status, error: s.softcopySend.error || null,
    }));
  res.json({ items });
});

// Admin: staff sent it themselves from Pesan Softcopy.
app.post("/api/softcopy/pending/:id/done", (req, res) => {
  const session = readSessions().find((s) => s.id === req.params.id);
  if (!session?.softcopySend) return res.status(404).json({ success: false, error: "Sesi tidak ditemukan." });
  softcopyOutbox.remove(session.id);
  updateDriveSession(session.id, { softcopySend: { ...session.softcopySend, status: "staff_sent", updatedAt: new Date().toISOString() } });
  res.json({ success: true });
});

let softcopyRetryRunning = false;
async function retrySoftcopyOutbox() {
  if (softcopyRetryRunning) return;
  softcopyRetryRunning = true;
  try {
    const flow = readSoftcopyFlow(SOFTCOPY_FLOW_JSON);
    if (flow.method !== "gateway" || !flow.gateway.token) return;
    const sessions = readSessions();
    const byId = new Map(sessions.map((s) => [s.id, s]));
    const result = await softcopyOutbox.process({
      getLink: (id) => byId.get(id)?.driveWebViewLink || "",
      send: (item, link) => sendViaGateway(flow, { phone: item.phone, message: softcopyMessageFor(byId.get(item.sessionId), link) }),
      onDone: (item, outcome) => {
        const prev = byId.get(item.sessionId)?.softcopySend || {};
        updateDriveSession(item.sessionId, { softcopySend: { ...prev, status: outcome.status, error: outcome.error, updatedAt: new Date().toISOString() } });
      },
    });
    if (result.sent || result.dropped) console.log(`[Softcopy] Antrean kirim ulang: ${result.sent} terkirim, ${result.waiting} menunggu, ${result.dropped} kedaluwarsa.`);
  } catch (err) {
    console.error("[Softcopy] Antrean kirim ulang gagal:", err.message);
  } finally {
    softcopyRetryRunning = false;
  }
}
setInterval(retrySoftcopyOutbox, SOFTCOPY_RETRY_MS);

app.post("/api/upload-session-gdrive", async (req, res) => {
  let preparingFolder;
  try {
    const {
      customerName = "",
      rawPhotos = [],
      printFiles = [],
      peopleCount = 1,
      coupleMode = false,
      joinedBonus = false,
      makeStory = true,
      extraCharge = 0,
      totalPrint = 1,
      regularPrint = 1,
      bonusPrint = 0,
      a4Count = 0,
      miscAddons = [],
    } = req.body;

    if (!Array.isArray(rawPhotos) || !Array.isArray(printFiles) || [...rawPhotos, ...printFiles].some((v) => typeof v !== "string")) {
      return res.status(400).json({ error: "Daftar file sesi tidak valid." });
    }
    const sessionId = req.body.sessionId || `KIOSK-${crypto.randomUUID()}`;
    if (!/^KIOSK-[a-f0-9-]{36}$/.test(sessionId)) return res.status(400).json({ error: "ID sesi tidak valid." });
    const existing = readSessions().find((s) => s.id === sessionId);
    if (existing) return res.json({ success: true, sessionId, folderName: existing.driveFolderName || "Antrean lokal",
      webViewLink: existing.driveWebViewLink || "", offlineQueue: !existing.driveWebViewLink, totalFiles: existing.totalFiles });

    const cleanCustomerName = customerName ? customerName.replace(/^@+/, "").trim() : "";
    const now = new Date();
    // When the session started on the kiosk: the Drive folder shows that time, the same as the
    // customer's folder of prints in Hasil Booth ("Dewi 14.32").
    const sessionStart = parseSessionStart(req.body.sessionStartedAt, now);
    const dateStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
    const hours = now.getHours().toString().padStart(2, "0");
    const minutes = now.getMinutes().toString().padStart(2, "0");
    const timeStr = `${hours}.${minutes}`;

    // The booking picked at import: its newest version, or the copy that came with the photos.
    const bookingId = Number(req.body.bookingId) || 0;
    const importedBooking = bookingId ? currentCustomer.get().booking : null;
    const booking = bookingId ? webBooking.find(bookingId) ?? (importedBooking?.id === bookingId ? importedBooking : null) : null;
    // An addition to a finished session ("Tambahan customer"): it goes with that session's name and Drive folder.
    const first = req.body.addonsOnly === true && req.body.extraOf ? firstSession(readSessions(), req.body.extraOf) : null;
    const freeEvent = effectiveKioskTheme().theme.freeEventMode === true;
    const priced = priceKioskSession(req.body, branchPricing(), freeEvent, booking);
    const { addonsTotal, a4Total, softcopyTotal, basePrice: sessionBasePrice, totalPrice: finalTotalPrice } = priced;

    // ─── 1. SESSION STAGING QUEUE (ISOLASI FILE SESI PERTAMA KALI) ─────────
    // Dibuat PERTAMA agar file foto tidak pernah hilang meskipun Google Drive offline
    // Komputer yang mencetak sendiri memakai nama customer dan jam: "Dewi - 14.32".
    const safeSessionDirName = sessionFolderName({
      queueDir: UPLOAD_QUEUE_DIR, sessionId, customerName: cleanCustomerName,
      startedAt: sessionStart || now, standalone: printsOnItsOwn(),
    });
    preparingFolder = safeSessionDirName;
    preparingFolders.add(preparingFolder);
    const sessionStagingDir = path.join(UPLOAD_QUEUE_DIR, safeSessionDirName);
    fs.mkdirSync(sessionStagingDir, { recursive: true });

    const filePathsToUpload = fs.readdirSync(sessionStagingDir).filter((f) => /\.(jpg|jpeg|png|webp|pdf)$/i.test(f)).map((f) => childPath(sessionStagingDir, f));

    const sessionBranch = activeBranch();
    const sessionMeta = {
      id: sessionId,
      timestamp: now.toISOString(),
      date: dateStr,
      time: timeStr,
      customerName: cleanCustomerName || "Customer",
      ...(sessionStart ? { sessionStartedAt: sessionStart.toISOString() } : {}),
      // Cabang of the computer that served this session (null until set in Admin → Cabang).
      // The name is copied so old sales keep their branch even if it is renamed or deleted later.
      branch: sessionBranch?.name || null,
      branchId: sessionBranch?.id || null,
      // Photo Box or Photo Studio (priced separately in Harga & Paket), or a service of the booking web.
      serviceId: priced.serviceId,
      // A service of the booking web (Polkadot, Pas Foto, …): its name at the time of the sale.
      ...(priced.serviceName ? { serviceName: priced.serviceName } : {}),
      peopleCount: priced.addonsOnly ? 0 : Number(peopleCount) || 1,
      // Dari shortcut Add-ons di Home: tanpa sesi foto, harga sesi tidak ditagih.
      ...(priced.addonsOnly ? { addonsOnly: true } : {}),
      ...(first ? { extraOf: first.id, extraOfTime: first.time, ...(first.customerPhone ? { customerPhone: first.customerPhone } : {}) } : {}),
      coupleMode: Boolean(coupleMode),
      joinedBonus: Boolean(joinedBonus),
      makeStory: Boolean(makeStory),
      ...(booking && !priced.addonsOnly && !freeEvent ? { booking } : {}),
      // Kept for staff who pick or remove the booking afterwards (bookingPatch).
      ...(webBooking.connected() ? { walkInPrice: priced.walkInPrice, pasfotoSheets: priced.pasfotoSheets } : {}),
      softcopyType: priced.softcopyType,
      softcopyCharge: softcopyTotal,
      // Free softcopy (Story): the Instagram accounts that post it, for the owner to check.
      instagramUsernames: makeStory ? cleanInstagram(req.body.instagramUsernames) : [],
      prints: {
        regular: (priced.addonsOnly ? 0 : nonNegative(regularPrint, Number(peopleCount) || 1)) + priced.miscAddons.filter((a) => a.productId === "4r-print" || a.name === "Cetak Foto 4R").reduce((n, a) => n + a.qty, 0),
        bonus: priced.addonsOnly ? 0 : Number(bonusPrint) || (joinedBonus ? Number(peopleCount) : 0),
        total: (priced.addonsOnly ? 0 : nonNegative(totalPrint, Number(peopleCount) || 1)) + priced.miscAddons.filter((a) => a.productId === "4r-print" || a.name === "Cetak Foto 4R").reduce((n, a) => n + a.qty, 0),
      },
      a4Count: Number(a4Count) || 0,
      miscAddons: priced.miscAddons,
      source: "kiosk",
      basePrice: sessionBasePrice,
      totalAddonsPrice: addonsTotal + a4Total,
      totalPrice: finalTotalPrice,
      totalFiles: filePathsToUpload.length,
      files: filePathsToUpload.map((p) => path.basename(p)),
      stagingDir: safeSessionDirName,
      status: "staging",
    };
    writeJsonAtomic(path.join(sessionStagingDir, "session_info.json"), sessionMeta);

    // Helper untuk memindahkan file secara aman
    function stageFile(sourcePath, filename) {
      const destPath = path.join(sessionStagingDir, filename);
      try {
        fs.renameSync(sourcePath, destPath);
      } catch (err) {
        fs.copyFileSync(sourcePath, destPath);
        try { fs.unlinkSync(sourcePath); } catch {}
      }
      return destPath;
    }

    // Files that are prints (template results), so the owner's "Isi upload" choice can pick them.
    const printNames = [];
    const isPrintFile = (f) => printFiles.some((v) => typeof v === "string" && (v === f || v.endsWith("/" + encodeURIComponent(f)) || v.endsWith("/" + f)));

    // A. Simpan data:image base64 langsung ke staging folder
    const uniqueItems = Array.from(new Set([...rawPhotos, ...printFiles]));
    for (const item of uniqueItems) {
      if (!item) continue;
      if (item.startsWith("data:image/")) {
        const matches = item.match(/^data:image\/([a-zA-Z0-9]+);base64,(.+)$/);
        if (matches) {
          const ext = matches[1] === "jpeg" ? "jpg" : matches[1];
          const buffer = Buffer.from(matches[2], "base64");
          const tempName = `print-${Date.now()}-${Math.random().toString(36).substring(7)}.${ext}`;
          const destPath = path.join(sessionStagingDir, tempName);
          fs.writeFileSync(destPath, buffer);
          filePathsToUpload.push(destPath);
          if (printFiles.includes(item)) printNames.push(tempName);
        }
      }
    }

    // B. Pindahkan SEMUA foto jepretan kamera dari public/photos ke staging folder
    if (fs.existsSync(PHOTOS_DIR)) {
      const existingPhotos = fs.readdirSync(PHOTOS_DIR);
      for (const f of existingPhotos) {
        // An addition only takes what it made: the photos are borrowed copies, or another customer's.
        const kind = first ? sessionExtras.fileKind(f, isPrintFile(f)) : isPrintFile(f) ? "print" : "photo";
        if (kind && (f.match(/\.(jpg|jpeg|png|webp)$/i) || (f.toLowerCase().endsWith(".pdf") && isPrintFile(f)))) {
          const srcPath = path.join(PHOTOS_DIR, f);
          const stagedPath = stageFile(srcPath, f);
          filePathsToUpload.push(stagedPath);
          if (kind === "print") printNames.push(f);

          // Hapus thumbnail di THUMBS_DIR agar galeri sesi berikutnya juga bersih
          const thumbPath = path.join(THUMBS_DIR, f);
          if (fs.existsSync(thumbPath)) {
            try { fs.unlinkSync(thumbPath); } catch {}
          }
        }
      }
    }

    console.log(`[GDrive] ${filePathsToUpload.length} foto berhasil diisolasi ke antrian: ${sessionStagingDir}`);
    console.log(`[GDrive] Folder ${PHOTOS_DIR} kini telah bersih dan siap untuk sesi berikutnya.`);

    // ─── 2. SIMPAN METADATA SESI SECARA LOKAL ──────────────────────
    // Only what the owner chose goes to Drive (Isi upload); every file stays in the local archive.
    const stagedNames = filePathsToUpload.map((p) => path.basename(p));
    const uploadNames = filesToUpload(stagedNames, printNames, driveCloud().settings.contents).filter((n) => !isWorkSheet(n) && (!first || printNames.includes(n)));
    filePathsToUpload.splice(0, filePathsToUpload.length, ...filePathsToUpload.filter((p) => uploadNames.includes(path.basename(p))));
    sessionMeta.printFiles = printNames;
    sessionMeta.localOnlyFiles = stagedNames.filter((n) => !uploadNames.includes(n));
    sessionMeta.files = uploadNames;
    sessionMeta.totalFiles = filePathsToUpload.length;
    sessionMeta.status = "queued";

    writeJsonAtomic(path.join(sessionStagingDir, "session_info.json"), sessionMeta);
    const allSessions = readSessions();
    allSessions.unshift({ ...sessionMeta, driveStatus: "queued", driveWebViewLink: "" });
    writeSessions(allSessions);


    // ─── 3. HUBUNGI GOOGLE DRIVE DENGAN PERLINDUNGAN TRY/CATCH ──────
    if (first) await sessionExtras.close({ done: true }).catch((err) => console.error("[Tambahan] Galeri belum dikembalikan:", err.message));
    let folderResult = null;
    let driveError = null;
    let waiting = false; // an addition whose first session has no Drive folder yet

    try {
      console.log(`[GDrive] Mencoba membuat folder Google Drive untuk sesi: "${cleanCustomerName || "Tanpa Nama"}"...`);
      const shared = first ? firstFolder(first.id) : null;
      waiting = Boolean(shared && !shared.folder && shared.queued);
      if (waiting) throw new Error(WAITS_FOR_FIRST);
      folderResult = shared?.folder ?? await createSessionFolder(cleanCustomerName, { branch: sessionMeta.branch, ...(sessionStart ? { now: sessionStart } : {}) });
      console.log(`[GDrive] Folder dibuat: ${folderResult.folderName} (${folderResult.webViewLink})`);
    } catch (err) {
      driveError = err?.message || "Gagal menghubungkan Google Drive";
      console.error("[GDrive] Gagal membuat folder Google Drive (Disimpan aman di antrian lokal):", driveError);
    }

    updateDriveSession(sessionId, {
      driveFolderName: folderResult?.folderName || (waiting ? "Menunggu sesi pertama" : "Antrean Lokal (Drive Belum Login)"),
      driveWebViewLink: folderResult?.webViewLink || "",
      driveStatus: folderResult ? "ready" : "offline_pending", driveError,
    });

    // ─── 4. RESPON KE FRONTEND (KIOSK) ────────────────────────────
    if (folderResult) {
      sessionMeta.driveFolder = folderResult;
      writeJsonAtomic(path.join(sessionStagingDir, "session_info.json"), sessionMeta);
      latestDriveSession = {
        customerName: cleanCustomerName,
        folderName: folderResult.folderName,
        webViewLink: folderResult.webViewLink,
        createdAt: new Date().toISOString(),
      };

      uploadProgress = {
        sessionId,
        isUploading: true,
        folderName: folderResult.folderName,
        webViewLink: folderResult.webViewLink,
        customerName: cleanCustomerName,
        total: filePathsToUpload.length,
        uploaded: 0,
        percent: 0,
        currentFile: filePathsToUpload.length > 0 ? path.basename(filePathsToUpload[0]) : "",
        files: filePathsToUpload.map((p) => ({
          name: path.basename(p),
          status: "pending",
        })),
        updatedAt: new Date().toISOString(),
      };

      res.json({
        success: true,
        folderId: folderResult.folderId,
        folderName: folderResult.folderName,
        webViewLink: folderResult.webViewLink,
        totalFiles: filePathsToUpload.length,
      });

      const progress = uploadProgress;
      // Background upload Google Drive
      (async () => {
        try {
          console.log(`[GDrive] Mengunggah ${filePathsToUpload.length} file ke ${folderResult.folderName}...`);
          await uploadQueuedSession(
            safeSessionDirName,
            (uploadedCount, totalCount, fileName, status) => {
              const fileItem = progress.files.find((f) => f.name === fileName);
              if (fileItem) fileItem.status = status;
              progress.uploaded = uploadedCount;
              progress.percent = totalCount ? Math.round((progress.uploaded / totalCount) * 100) : 100;
              progress.currentFile = status === "uploading" ? fileName : "";
              progress.updatedAt = new Date().toISOString();
            },
            { newFolder: !first }
          );
          progress.isUploading = false;
          progress.percent = 100;
          progress.currentFile = "";
          progress.updatedAt = new Date().toISOString();
          console.log(`[GDrive] Selesai! Semua ${filePathsToUpload.length} file berhasil diunggah ke ${folderResult.folderName}.`);

        } catch (uploadErr) {
          progress.isUploading = false;
          progress.error = uploadErr.message;
          console.error("[GDrive] Error saat background file upload:", uploadErr);
        }
      })();
    } else {
      // GOOGLE DRIVE SEDANG OFFLINE / TOKEN EXPIRED
      // Foto TETAP AMAN di antrian storage/upload_queue!
      uploadProgress = {
        sessionId,
        isUploading: false,
        folderName: "Antrian Offline (PC Lokal)",
        webViewLink: "",
        customerName: cleanCustomerName,
        total: filePathsToUpload.length,
        uploaded: 0,
        percent: 0,
        currentFile: "",
        ...(waiting ? {} : { error: `Google Drive offline: ${driveError}. Semua foto aman tersimpan di antrian lokal.` }),
        files: filePathsToUpload.map((p) => ({
          name: path.basename(p),
          status: "queued",
        })),
        updatedAt: new Date().toISOString(),
      };

      res.json({
        success: true,
        offlineQueue: true,
        warning: "drive_offline",
        message: "Foto berhasil disimpan aman di antrian server. Google Drive sedang offline atau token kedaluwarsa.",
        folderName: `Antrian Lokal: ${cleanCustomerName || "Sesi Customer"}`,
        webViewLink: "",
        totalFiles: filePathsToUpload.length,
      });
    }
  } catch (err) {
    console.error("[GDrive] Fatal error di upload-session-gdrive:", err);
    res.status(500).json({ error: err.message });
  } finally {
    if (preparingFolder) preparingFolders.delete(preparingFolder);
  }
});

async function generateThumbnail(file) {
  const inputPath = path.join(PHOTOS_DIR, file);
  const thumbPath = path.join(THUMBS_DIR, file);

  if (!fs.existsSync(thumbPath)) {
    try {
      await sharp(inputPath)
        .rotate()
        .resize(400) // ukuran thumbnail
        .jpeg({ quality: 80 })
        .toFile(thumbPath);
    } catch (err) {
      console.error(`Failed to generate thumbnail for ${file}:`, err);
    }
  }
}

app.get("/api/photos", async (req, res) => {
  try {
    const files = fs.readdirSync(PHOTOS_DIR);

    const images = [];

    for (const file of files) {
      if (file.match(/\.(jpg|jpeg|png|webp)$/i)) {
        // Run in the background without blocking the API response
        generateThumbnail(file);

        images.push({
          thumb: `http://localhost:5000/thumbs/${file}`,
          full: `http://localhost:5000/photos/${file}`,
        });
      }
    }

    res.json(images.reverse());
  } catch (err) {
    res.status(500).json({ error: "Cannot read photos folder" });
  }
});

app.post("/api/clear-photos", (req, res) => {
  try {
    let clearedCount = 0;
    if (fs.existsSync(PHOTOS_DIR)) {
      const files = fs.readdirSync(PHOTOS_DIR);
      for (const f of files) {
        if (f.match(/\.(jpg|jpeg|png|webp)$/i)) {
          try {
            fs.unlinkSync(path.join(PHOTOS_DIR, f));
            clearedCount++;
          } catch {}
        }
      }
    }
    if (fs.existsSync(THUMBS_DIR)) {
      const thumbs = fs.readdirSync(THUMBS_DIR);
      for (const t of thumbs) {
        try { fs.unlinkSync(path.join(THUMBS_DIR, t)); } catch {}
      }
    }
    console.log(`[Photos] Manual clear: ${clearedCount} foto dibersihkan dari folder kamera.`);
    res.json({ success: true, cleared: clearedCount });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── Storage Manager & Disk Cleanup API ────────────────────────

const STORAGE_CONFIG_JSON = path.join(SESSIONS_DIR, "storage-config.json");
const DEFAULT_STORAGE_CONFIG = {
  autoCleanEnabled: true,
  retentionDays: 7,
  // Booth with a print hub: remove a session's files once they are all in Google Drive
  // (backend/uploadQueue.js). Only works while this computer sends its prints to a hub.
  deleteAfterUpload: false,
  lastCleanedAt: null,
};

function deleteAfterUploadActive() {
  return readStorageConfig().deleteAfterUpload === true && currentHubRole() === "kiosk";
}

function readStorageConfig() {
  if (!fs.existsSync(STORAGE_CONFIG_JSON)) {
    return DEFAULT_STORAGE_CONFIG;
  }
  try {
    return { ...DEFAULT_STORAGE_CONFIG, ...JSON.parse(fs.readFileSync(STORAGE_CONFIG_JSON, "utf-8")) };
  } catch {
    return DEFAULT_STORAGE_CONFIG;
  }
}

function writeStorageConfig(data) {
  try {
    if (!fs.existsSync(SESSIONS_DIR)) fs.mkdirSync(SESSIONS_DIR, { recursive: true });
    fs.writeFileSync(STORAGE_CONFIG_JSON, JSON.stringify(data, null, 2), "utf-8");
  } catch (err) {
    console.error("[Storage] Failed to write storage config:", err);
  }
}

function formatBytes(bytes) {
  if (bytes === 0) return "0 B";
  const k = 1024;
  const sizes = ["B", "KB", "MB", "GB", "TB"];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + " " + sizes[i];
}

function getDirectoryStats(dirPath) {
  let totalBytes = 0;
  let fileCount = 0;
  if (!fs.existsSync(dirPath)) return { bytes: 0, files: 0, formatted: "0 B" };
  const stack = [dirPath];
  while (stack.length > 0) {
    const current = stack.pop();
    try {
      const entries = fs.readdirSync(current, { withFileTypes: true });
      for (const entry of entries) {
        const fullPath = path.join(current, entry.name);
        if (entry.isDirectory()) {
          stack.push(fullPath);
        } else if (entry.isFile()) {
          try {
            const stat = fs.statSync(fullPath);
            totalBytes += stat.size;
            fileCount++;
          } catch {}
        }
      }
    } catch {}
  }
  return { bytes: totalBytes, files: fileCount, formatted: formatBytes(totalBytes) };
}

function getDiskStats() {
  try {
    if (typeof fs.statfsSync === "function") {
      const stat = fs.statfsSync(DATA_ROOT);
      const total = stat.blocks * stat.bsize;
      const free = stat.bavail * stat.bsize;
      const used = total - free;
      return {
        totalBytes: total,
        freeBytes: free,
        usedBytes: used,
        usedPercent: total > 0 ? parseFloat(((used / total) * 100).toFixed(1)) : 0,
        totalFormatted: formatBytes(total),
        freeFormatted: formatBytes(free),
        usedFormatted: formatBytes(used),
      };
    }
  } catch (err) {
    console.warn("[Storage] statfsSync error:", err.message);
  }
  return null;
}

function getArchiveDateFolders() {
  if (!fs.existsSync(ARCHIVE_DIR)) return [];
  try {
    const dates = fs.readdirSync(ARCHIVE_DIR, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => d.name)
      .sort()
      .reverse();

    const now = new Date();
    return dates.map((dateStr) => {
      const folderPath = path.join(ARCHIVE_DIR, dateStr);
      const stats = getDirectoryStats(folderPath);
      let sessionCount = 0;
      let sessionNames = [];
      try {
        const sub = fs.readdirSync(folderPath, { withFileTypes: true })
          .filter((e) => e.isDirectory());
        sessionCount = sub.length;
        sessionNames = sub.map((s) => s.name);
      } catch {}

      // Hitung umur folder (hari)
      let ageDays = 0;
      try {
        const fDate = new Date(dateStr);
        if (!isNaN(fDate.getTime())) {
          ageDays = Math.max(0, Math.floor((now.getTime() - fDate.getTime()) / (1000 * 60 * 60 * 24)));
        }
      } catch {}

      return {
        date: dateStr,
        bytes: stats.bytes,
        formatted: stats.formatted,
        files: stats.files,
        sessionCount,
        sessionNames,
        ageDays,
      };
    });
  } catch {
    return [];
  }
}

function getFullStorageStats() {
  const disk = getDiskStats();
  const cameraStats = getDirectoryStats(PHOTOS_DIR);
  const thumbsStats = getDirectoryStats(THUMBS_DIR);
  const cameraCacheStats = getDirectoryStats(CAMERA_CACHE_DIR);
  const queueStats = getDirectoryStats(UPLOAD_QUEUE_DIR);
  const archiveDateFolders = getArchiveDateFolders();

  const totalArchiveBytes = archiveDateFolders.reduce((sum, item) => sum + item.bytes, 0);
  const totalArchiveFiles = archiveDateFolders.reduce((sum, item) => sum + item.files, 0);
  const totalArchiveSessions = archiveDateFolders.reduce((sum, item) => sum + item.sessionCount, 0);

  // List files in camera_cache
  let cameraCacheItems = [];
  try {
    if (fs.existsSync(CAMERA_CACHE_DIR)) {
      const files = fs.readdirSync(CAMERA_CACHE_DIR);
      for (const f of files) {
        if (f.match(/\.(jpg|jpeg|png|webp)$/i)) {
          const p = path.join(CAMERA_CACHE_DIR, f);
          try {
            const stat = fs.statSync(p);
            cameraCacheItems.push({
              name: f,
              size: stat.size,
              formattedSize: formatBytes(stat.size),
              mtime: stat.mtime.toISOString(),
              timeFormatted: stat.mtime.toLocaleTimeString("id-ID", {
                hour: "2-digit",
                minute: "2-digit",
                second: "2-digit",
              }),
            });
          } catch {}
        }
      }
      cameraCacheItems.sort((a, b) => new Date(b.mtime).getTime() - new Date(a.mtime).getTime());
    }
  } catch {}

  // Queue subfolders
  let queueFolders = [];
  try {
    if (fs.existsSync(UPLOAD_QUEUE_DIR)) {
      queueFolders = fs.readdirSync(UPLOAD_QUEUE_DIR, { withFileTypes: true })
        .filter((e) => e.isDirectory())
        .map((e) => e.name);
    }
  } catch {}

  const config = readStorageConfig();
  const importBackups = listImportBackups(IMPORT_STORAGE_DIR);
  const importBackupBytes = importBackups.reduce((sum, item) => sum + item.bytes, 0);

  const studioTotalBytes =
    cameraStats.bytes +
    thumbsStats.bytes +
    cameraCacheStats.bytes +
    queueStats.bytes +
    totalArchiveBytes +
    importBackupBytes;

  return {
    disk,
    studioStorage: {
      totalBytes: studioTotalBytes,
      totalFormatted: formatBytes(studioTotalBytes),
      camera: {
        bytes: cameraStats.bytes + thumbsStats.bytes,
        formatted: formatBytes(cameraStats.bytes + thumbsStats.bytes),
        photoFiles: cameraStats.files,
        thumbFiles: thumbsStats.files,
      },
      cameraCache: {
        bytes: cameraCacheStats.bytes,
        formatted: cameraCacheStats.formatted,
        files: cameraCacheStats.files,
        items: cameraCacheItems,
      },
      queue: {
        bytes: queueStats.bytes,
        formatted: queueStats.formatted,
        folderCount: queueFolders.length,
        folders: queueFolders,
        isUploading: uploadProgress.isUploading,
        activeFolder: uploadProgress.folderName || null,
      },
      importBackups: {
        bytes: importBackupBytes,
        formatted: formatBytes(importBackupBytes),
        count: importBackups.length,
        failedCount: importBackups.filter((item) => item.status === "failed").length,
        keepLatest: IMPORT_BACKUP_KEEP_LATEST,
        latestAt: importBackups[0] ? new Date(importBackups[0].mtimeMs).toISOString() : null,
      },
      archive: {
        bytes: totalArchiveBytes,
        formatted: formatBytes(totalArchiveBytes),
        totalFiles: totalArchiveFiles,
        sessionCount: totalArchiveSessions,
        dateFolders: archiveDateFolders,
      },
    },
    retentionPolicy: config,
    // "Hapus foto setelah terunggah" needs this computer to be a booth of a print hub.
    deleteAfterUpload: { available: currentHubRole() === "kiosk", active: deleteAfterUploadActive() },
  };
}

// Background auto cleanup runner
function runAutoCleanup() {
  const config = readStorageConfig();
  if (!config.autoCleanEnabled || !config.retentionDays || config.retentionDays <= 0) {
    return;
  }

  try {
    const archiveFolders = getArchiveDateFolders();
    let freedBytes = 0;
    let deletedCount = 0;

    for (const item of archiveFolders) {
      if (item.ageDays >= config.retentionDays) {
        const targetPath = childPath(ARCHIVE_DIR, item.date);
        try {
          fs.rmSync(targetPath, { recursive: true, force: true });
          freedBytes += item.bytes;
          deletedCount++;
          console.log(`[Storage] Auto-clean menghapus arsip lama: ${item.date} (${item.formatted})`);
        } catch (e) {
          console.error(`[Storage] Gagal menghapus arsip ${item.date}:`, e.message);
        }
      }
    }

    if (deletedCount > 0) {
      console.log(`[Storage] Auto-clean selesai: ${deletedCount} tanggal dibersihkan, ${formatBytes(freedBytes)} ruang disk dibebaskan.`);
    }

    config.lastCleanedAt = new Date().toISOString();
    writeStorageConfig(config);
  } catch (err) {
    console.error("[Storage] Error during auto cleanup:", err);
  }
}

// Jalankan auto cleanup berkala setiap 6 jam
setInterval(runAutoCleanup, 6 * 60 * 60 * 1000);
// Jalankan 15 detik setelah server start
setTimeout(runAutoCleanup, 15000);

app.get("/api/storage-stats", (req, res) => {
  try {
    res.json(getFullStorageStats());
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post("/api/storage-policy", (req, res) => {
  try {
    const current = readStorageConfig();
    const { autoCleanEnabled, retentionDays, deleteAfterUpload } = req.body;
    if (deleteAfterUpload === true && !current.deleteAfterUpload && currentHubRole() !== "kiosk") {
      return res.status(409).json({ error: "Hapus foto setelah terunggah hanya untuk booth yang tersambung ke pusat print (Admin → Printer & Kertas → Pusat Print)." });
    }
    const updated = {
      ...current,
      autoCleanEnabled: typeof autoCleanEnabled === "boolean" ? autoCleanEnabled : current.autoCleanEnabled,
      retentionDays: typeof retentionDays === "number" ? Math.max(1, retentionDays) : current.retentionDays,
      deleteAfterUpload: typeof deleteAfterUpload === "boolean" ? deleteAfterUpload : current.deleteAfterUpload === true,
    };
    writeStorageConfig(updated);
    res.json({ success: true, policy: updated });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post("/api/storage-clean", (req, res) => {
  try {
    const { action, days, date } = req.body;
    let freedBytes = 0;
    let deletedCount = 0;
    let note = "";

    if (action === "archive_by_days") {
      const thresholdDays = Number(days) || 7;
      const folders = getArchiveDateFolders();
      for (const item of folders) {
        if (item.ageDays >= thresholdDays) {
          const target = childPath(ARCHIVE_DIR, item.date);
          try {
            fs.rmSync(target, { recursive: true, force: true });
            freedBytes += item.bytes;
            deletedCount++;
          } catch (e) {
            console.error(`[Storage] Gagal hapus ${item.date}:`, e);
          }
        }
      }
    } else if (action === "camera_imports") {
      // Keep only the most recent import so the gallery it replaced can still be recovered.
      const result = cleanImportBackups(IMPORT_STORAGE_DIR, { keepLatest: 1, isBusy: () => cameraImporter.busy || manualUploadBusy });
      freedBytes += result.freedBytes;
      deletedCount += result.deletedCount;
    } else if (action === "archive_date") {
      if (!date) return res.status(400).json({ error: "Parameter 'date' diperlukan" });
      if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return res.status(400).json({ error: "Tanggal arsip tidak valid." });
      const target = childPath(ARCHIVE_DIR, date);
      if (fs.existsSync(target)) {
        const stats = getDirectoryStats(target);
        fs.rmSync(target, { recursive: true, force: true });
        freedBytes += stats.bytes;
        deletedCount++;
      }
    } else if (action === "archive_all") {
      if (fs.existsSync(ARCHIVE_DIR)) {
        const entries = fs.readdirSync(ARCHIVE_DIR);
        for (const e of entries) {
          const target = childPath(ARCHIVE_DIR, e);
          const stats = getDirectoryStats(target);
          try {
            fs.rmSync(target, { recursive: true, force: true });
            freedBytes += stats.bytes;
            deletedCount++;
          } catch (err) {
            console.error(`[Storage] Gagal hapus ${e}:`, err);
          }
        }
      }
    } else if (action === "queue_stale") {
      // Sesi yang belum ada di Google Drive tidak dihapus: fotonya mungkin hanya ada di sini.
      const result = cleanQueue(UPLOAD_QUEUE_DIR, {
        isBusy: (name) => preparingFolders.has(name) || uploadQueuedSession.isActive(name),
        sizeOf: (dir) => getDirectoryStats(dir).bytes,
      });
      freedBytes += result.freedBytes;
      deletedCount += result.deletedCount;
      if (result.keptCount) note = ` ${result.keptCount} sesi belum terunggah dan tidak dihapus. Unggah dari Admin → Pesan Softcopy.`;
    } else if (action === "camera_cache") {
      // Kosongkan seluruh cache foto kamera MTP
      if (fs.existsSync(CAMERA_CACHE_DIR)) {
        const cacheFiles = fs.readdirSync(CAMERA_CACHE_DIR);
        for (const c of cacheFiles) {
          const p = path.join(CAMERA_CACHE_DIR, c);
          try {
            const stat = fs.statSync(p);
            // MTP previews live in per-scan subfolders.
            freedBytes += stat.isDirectory() ? getDirectoryStats(p).bytes : stat.size;
            fs.rmSync(p, { recursive: true, force: true });
            deletedCount++;
          } catch (e) {
            console.error(`[Storage] Gagal hapus cache ${c}:`, e.message);
          }
        }
      }
    } else if (action === "camera_cache_file") {
      // Hapus satu foto spesifik di camera_cache
      const targetName = req.body.fileName || req.body.date;
      if (!targetName) return res.status(400).json({ error: "Parameter 'fileName' diperlukan" });
      const safeName = path.basename(targetName);
      const p = path.join(CAMERA_CACHE_DIR, safeName);
      if (fs.existsSync(p)) {
        try {
          const stat = fs.statSync(p);
          // MTP previews live in per-scan subfolders.
          freedBytes += stat.isDirectory() ? getDirectoryStats(p).bytes : stat.size;
          fs.rmSync(p, { recursive: true, force: true });
          deletedCount = 1;
        } catch (e) {
          return res.status(500).json({ error: `Gagal menghapus file ${safeName}: ${e.message}` });
        }
      }
    } else if (action === "camera_all") {
      // Kosongkan kamera & thumbnail
      if (fs.existsSync(PHOTOS_DIR)) {
        const files = fs.readdirSync(PHOTOS_DIR);
        for (const f of files) {
          if (f.match(/\.(jpg|jpeg|png|webp)$/i)) {
            const p = path.join(PHOTOS_DIR, f);
            try {
              const stat = fs.statSync(p);
              freedBytes += stat.size;
              fs.unlinkSync(p);
              deletedCount++;
            } catch {}
          }
        }
      }
      if (fs.existsSync(CAMERA_CACHE_DIR)) {
        const cacheFiles = fs.readdirSync(CAMERA_CACHE_DIR);
        for (const c of cacheFiles) {
          const p = path.join(CAMERA_CACHE_DIR, c);
          try {
            const stat = fs.statSync(p);
            // MTP previews live in per-scan subfolders.
            freedBytes += stat.isDirectory() ? getDirectoryStats(p).bytes : stat.size;
            fs.rmSync(p, { recursive: true, force: true });
            deletedCount++;
          } catch {}
        }
      }
      if (fs.existsSync(THUMBS_DIR)) {
        const thumbs = fs.readdirSync(THUMBS_DIR);
        for (const t of thumbs) {
          const p = path.join(THUMBS_DIR, t);
          try {
            const stat = fs.statSync(p);
            freedBytes += stat.size;
            fs.unlinkSync(p);
          } catch {}
        }
      }
    } else {
      return res.status(400).json({ error: `Aksi '${action}' tidak dikenali` });
    }

    const config = readStorageConfig();
    config.lastCleanedAt = new Date().toISOString();
    writeStorageConfig(config);

    res.json({
      success: true,
      action,
      freedBytes,
      freedFormatted: formatBytes(freedBytes),
      deletedCount,
      message: `Berhasil membersihkan ${formatBytes(freedBytes)} (${deletedCount} item dihapus).${note}`,
      stats: getFullStorageStats(),
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── Smart Camera Importer API ──────────────────────────────────────

const CAMERA_IMPORT_CONFIG_JSON = path.join(SESSIONS_DIR, "camera-import-config.json");

const DEFAULT_CAMERA_IMPORT_CONFIG = {
  selectedPreset: "studio",
  presets: {
    studio: {
      id: "studio",
      name: "Foto Studio (Fujifilm X-S10)",
      path: "D:\\DCIM",
      defaultMinutes: 30,
    },
    fotobox: {
      id: "fotobox",
      name: "SD Card / Card Reader",
      path: "E:\\DCIM",
      defaultMinutes: 30,
    },
    custom: {
      id: "custom",
      name: "Folder Kustom",
      path: "",
      defaultMinutes: 30,
    },
  },
  lastImport: null,
};

function readCameraImportConfig() {
  if (!fs.existsSync(CAMERA_IMPORT_CONFIG_JSON)) {
    return DEFAULT_CAMERA_IMPORT_CONFIG;
  }
  try {
    const raw = JSON.parse(fs.readFileSync(CAMERA_IMPORT_CONFIG_JSON, "utf-8"));
    return {
      ...DEFAULT_CAMERA_IMPORT_CONFIG,
      ...raw,
      presets: {
        ...DEFAULT_CAMERA_IMPORT_CONFIG.presets,
        ...(raw.presets || {}),
      },
    };
  } catch {
    return DEFAULT_CAMERA_IMPORT_CONFIG;
  }
}

function writeCameraImportConfig(data) {
  if (!fs.existsSync(SESSIONS_DIR)) fs.mkdirSync(SESSIONS_DIR, { recursive: true });
  writeJsonAtomic(CAMERA_IMPORT_CONFIG_JSON, data);
}

const MTP_SCRIPT_PATH = path.join(__dirname, "scripts", "mtp-manager.ps1");

function isMtpTarget(targetPath = "", presetId = "") {
  if (presetId === "studio") return true;
  if (!targetPath) return false;
  const p = targetPath.toLowerCase();
  return (
    p.includes("this pc") ||
    p.includes("x-s10") ||
    p.includes("external memory") ||
    !/^[a-zA-Z]:/.test(targetPath)
  );
}

// Background work (thumbnails, previews) may not hold the camera for long: a stuck transfer would
// otherwise delay the next scan. The staff's own import keeps the long limit.
const mtpQueue = createMtpQueue((args, options) => new Promise((resolve, reject) => {
  execFile("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", MTP_SCRIPT_PATH, ...args],
    { windowsHide: true, timeout: options.priority === "low" ? 3 * 60 * 1000 : 30 * 60 * 1000, maxBuffer: 20 * 1024 * 1024, encoding: "utf8" },
    (error, stdout) => {
      if (error) return reject(new Error("Kamera tidak dapat diakses: " + error.message));
      try { resolve(JSON.parse(stdout.trim().replace(/^\uFEFF/, ""))); } catch { reject(new Error("Respons kamera tidak valid.")); }
    });
}));
function runMtp(args, options) {
  return mtpQueue.run(args, options);
}

async function checkMtpDevice(targetPath = "") {
  try { return await runMtp(["-Action", "check", "-DeviceQuery", "X-S10"]); }
  catch (err) { return { connected: false, error: err.message, folders: [] }; }
}

// Menemukan folder DCIM atau folder kamera aktif (misal 263_FUJI, 264_FUJI, 100CANON)
function resolveCameraFolders(rootPath) {
  if (!rootPath || !fs.existsSync(rootPath)) return [];

  // 1. Cek apakah folder yang diberikan langsung berisi file foto JPG
  try {
    const directFiles = fs.readdirSync(rootPath);
    if (directFiles.some((f) => f.match(/\.(jpg|jpeg)$/i))) {
      let photoCount = 0;
      let latestMtime = 0;
      for (const file of directFiles) {
        if (file.match(/\.(jpg|jpeg)$/i)) {
          photoCount++;
          try {
            const stat = fs.statSync(path.join(rootPath, file));
            if (stat.mtimeMs > latestMtime) latestMtime = stat.mtimeMs;
          } catch {}
        }
      }
      return [{ folderPath: rootPath, folderName: path.basename(rootPath), photoCount, latestMtime }];
    }
  } catch {}

  // 2. Cek apakah di dalamnya ada folder DCIM
  let targetDcim = rootPath;
  const directDcim = path.join(rootPath, "DCIM");
  if (fs.existsSync(directDcim)) {
    targetDcim = directDcim;
  }

  // 3. Scan subfolder dalam DCIM
  try {
    const entries = fs.readdirSync(targetDcim, { withFileTypes: true });
    const subDirs = entries
      .filter((e) => e.isDirectory())
      .map((e) => {
        const folderPath = path.join(targetDcim, e.name);
        let photoCount = 0;
        let latestMtime = 0;
        try {
          const files = fs.readdirSync(folderPath);
          for (const file of files) {
            if (file.match(/\.(jpg|jpeg)$/i)) {
              photoCount++;
              try {
                const stat = fs.statSync(path.join(folderPath, file));
                if (stat.mtimeMs > latestMtime) latestMtime = stat.mtimeMs;
              } catch {}
            }
          }
        } catch {}
        return {
          folderPath,
          folderName: e.name,
          photoCount,
          latestMtime,
        };
      })
      // Sort: folder dengan foto paling baru muncul teratas, jika sama urutkan nama descending
      .sort((a, b) => {
        if (b.latestMtime !== a.latestMtime) return b.latestMtime - a.latestMtime;
        return b.folderName.localeCompare(a.folderName, undefined, { numeric: true });
      });

    if (subDirs.length > 0) return subDirs;
  } catch {}

  return [];
}

fs.mkdirSync(IMPORT_STORAGE_DIR, { recursive: true });
cameraImporter = createCameraImporter({
  photosDir: PHOTOS_DIR, thumbsDir: THUMBS_DIR, storageDir: IMPORT_STORAGE_DIR, cacheDir: CAMERA_CACHE_DIR,
  runMtp, resolveFolders: resolveCameraFolders, readConfig: readCameraImportConfig, saveConfig: writeCameraImportConfig,
  beforePublish: () => { photoWatcher?.close(); photoWatcher = null; }, afterPublish: () => startFileWatcher(),
  history: createImportHistory(path.join(SESSIONS_DIR, "import-history.json")),
});

// ── Camera / card reader plug detection (pushed to every open app screen via SSE) ──
const SYSTEM_DRIVE = (process.env.SystemDrive || "C:").slice(0, 1).toUpperCase();
function findCardFolders() {
  const found = [];
  for (const letter of "DEFGHIJKLMNOPQRSTUVWXYZ") {
    if (letter === SYSTEM_DRIVE) continue;
    const dcim = `${letter}:\\DCIM`;
    try { if (fs.statSync(dcim).isDirectory()) found.push(dcim); } catch { /* No drive or no card. */ }
  }
  return found;
}
const deviceWatcher = createDeviceWatcher({
  checkMtp: () => runMtp(["-Action", "check", "-DeviceQuery", readCameraImportConfig().presets.studio?.deviceQuery || "X-S10"]),
  findCards: findCardFolders,
  isBusy: () => cameraImporter.busy,
});
function startDeviceEvents() {
  const child = spawn("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", path.join(__dirname, "scripts", "device-events.ps1"), "-ParentPid", String(process.pid)], { windowsHide: true });
  let buffer = "";
  child.stdout.on("data", (chunk) => {
    buffer += chunk.toString("utf8");
    const lines = buffer.split(/\r?\n/); buffer = lines.pop();
    for (const line of lines) {
      if (line.trim() === "ready") deviceWatcher.setEventsAlive(true);
      else if (line.trim() === "change") deviceWatcher.notifyChange();
    }
  });
  child.on("error", (err) => console.warn("[CameraImport] Detektor perangkat gagal:", err.message));
  child.on("exit", () => {
    deviceWatcher.setEventsAlive(false);
    setTimeout(startDeviceEvents, 10000).unref();
  });
  process.once("exit", () => child.kill());
}

// Public on purpose: only says that a device was plugged in, never photo data.
app.get("/api/camera-import/events", (req, res) => {
  res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive" });
  const send = (event) => res.write(`data: ${JSON.stringify(event)}\n\n`);
  send({ type: "state", state: deviceWatcher.state });
  const unsubscribe = deviceWatcher.subscribe(send);
  const heartbeat = setInterval(() => res.write(": ping\n\n"), 25000);
  req.on("close", () => { clearInterval(heartbeat); unsubscribe(); });
});

app.get("/api/camera-import/config", async (req, res) => {
  try {
    const config = readCameraImportConfig();
    // Tambahkan status koneksi live untuk masing-masing preset
    const presetStatuses = {};
    for (const [key, p] of Object.entries(config.presets)) {
      let isConnected = false;
      let detectedFolders = [];

      if (key === "studio" || isMtpTarget(p.path, key)) {
        const mtpCheck = await checkMtpDevice(p.path);
        isConnected = !!mtpCheck.connected;
        const foldersList = Array.isArray(mtpCheck.folders)
          ? mtpCheck.folders
          : (mtpCheck.folders ? [mtpCheck.folders] : []);
        detectedFolders = foldersList.map((f) => f.name);
      } else {
        isConnected = !!(p.path && fs.existsSync(p.path));
        detectedFolders = isConnected ? resolveCameraFolders(p.path).map((f) => f.folderName) : [];
      }

      presetStatuses[key] = {
        ...p,
        isConnected,
        detectedFolders,
      };
    }
    res.json({
      selectedPreset: config.selectedPreset,
      presets: presetStatuses,
      lastImport: config.lastImport,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post("/api/camera-import/config", (req, res) => {
  try {
    const current = readCameraImportConfig();
    for (const preset of Object.values(req.body.presets || {})) {
      if (preset.defaultMinutes !== undefined && (!Number.isInteger(preset.defaultMinutes) || preset.defaultMinutes < 1 || preset.defaultMinutes > 180)) {
        return res.status(400).json({ error: "Durasi harus 1-180 menit." });
      }
    }
    const updated = {
      ...current,
      ...req.body,
      presets: {
        ...current.presets,
        ...(req.body.presets || {}),
      },
    };
    writeCameraImportConfig(updated);
    res.json({ success: true, config: updated });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post("/api/camera-import/scan", async (req, res) => {
  try { res.json(await cameraImporter.scan(req.body)); }
  catch (err) { res.status(400).json({ success: false, error: err.message }); }
});

app.get("/api/camera-import/progress", (req, res) => res.json(cameraImporter.progress));

// The grid announces the thumbnails it is about to show so they are read from the camera in one batch.
app.post("/api/camera-import/thumbs/warm", async (req, res) => {
  const ids = Array.isArray(req.body?.ids) ? req.body.ids.filter((id) => typeof id === "string").slice(0, 120) : [];
  const results = await Promise.allSettled(ids.map((id) => cameraImporter.thumbnail(req.body.scanId, id)));
  res.json({ success: true, ready: results.filter((r) => r.status === "fulfilled").length });
});

// Thumbnails for the photo grid: the device's own thumbnail over USB, a resized copy for card readers.
app.get("/api/camera-import/thumb", async (req, res) => {
  try {
    const file = await cameraImporter.thumbnail(req.query.scanId, req.query.id);
    const buffer = await sharp(file).rotate().resize({ width: 240, height: 240, fit: "inside" }).jpeg({ quality: 70 }).toBuffer();
    res.set("Cache-Control", "private, max-age=1800").type("image/jpeg").send(buffer);
  } catch (err) {
    console.warn("[CameraImport] Thumbnail gagal:", req.query.id, err.message);
    res.status(400).json({ error: err.message });
  }
});

app.get("/api/camera-import/preview", async (req, res) => {
  try {
    const file = await cameraImporter.preview(req.query.scanId, req.query.id);
    const buffer = await sharp(file).rotate().resize({ width: 1200, height: 1200, fit: "inside" }).jpeg({ quality: 82 }).toBuffer();
    res.set("Cache-Control", "private, max-age=1800").type("image/jpeg").send(buffer);
  } catch (err) {
    console.warn("[CameraImport] Preview gagal:", req.query.id, err.message);
    res.status(400).json({ error: err.message });
  }
});

// Each import leaves a backup of the gallery it replaced; keep only the newest few.
function trimImportBackups() {
  setImmediate(() => {
    const result = cleanImportBackups(IMPORT_STORAGE_DIR, { isBusy: () => cameraImporter.busy || manualUploadBusy });
    if (result.deletedCount) console.log(`[Storage] ${result.deletedCount} cadangan impor lama dihapus (${formatBytes(result.freedBytes)}).`);
  });
}

app.post("/api/camera-import/import", async (req, res) => {
  try {
    const { target, force, customerName: rawName, booking: bookingId, ...body } = req.body || {};
    // The staff types who the photos are for; it names the customer's folders (Drive, Hasil Booth).
    const customerName = requireCustomerName(rawName);
    const booking = pickedBooking(bookingId);
    if (booking) await requireFreeBooking(booking);
    // Kirim ke booth: the photos are checked here, then sent to the booth instead of this gallery.
    const deliver = target
      ? (files, onProgress) => sendToBooth(String(target), files, { clearExisting: body.clearExistingPhotos !== false, force: force === true, customerName, booking, onProgress })
      : undefined;
    const result = await cameraImporter.import({ ...body, deliver, deliverTo: target ? String(target) : undefined });
    if (!target && result?.success !== false) currentCustomer.set(customerName, { source: "camera", booking });
    res.json({ ...result, customerName });
    trimImportBackups();
  }
  catch (err) { res.status(err.status === 409 ? 409 : 400).json({ success: false, error: err.message, busy: err.busy === true, screen: err.screen || null }); }
});

// Membuka folder public/photos di Windows Explorer asli
app.post("/api/camera-import/open-folder", (req, res) => {
  try {
    let target = PHOTOS_DIR;
    if (req.body?.target === "camera_cache" || req.query?.target === "camera_cache") {
      target = CAMERA_CACHE_DIR;
    } else if (req.body?.target === "archive" || req.query?.target === "archive") {
      target = ARCHIVE_DIR;
    } else if (req.body?.target === "camera_imports" || req.query?.target === "camera_imports") {
      target = IMPORT_STORAGE_DIR;
    }
    if (!fs.existsSync(target)) {
      fs.mkdirSync(target, { recursive: true });
    }
    // Windows Explorer, macOS Finder: the folder opens on the computer running this kiosk.
    const targetDir = IS_WINDOWS ? target.replace(/\//g, "\\") : target;
    const opener = IS_WINDOWS ? spawn("explorer.exe", [targetDir], { detached: true, stdio: "ignore" })
      : spawn(process.platform === "darwin" ? "open" : "xdg-open", [targetDir], { detached: true, stdio: "ignore" });
    opener.on("error", (err) => console.warn("[CameraImport] Folder tidak bisa dibuka:", err.message));
    opener.unref();
    res.json({ success: true, path: targetDir });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/**
 * Put photos into this computer's customer gallery, the way an import does: copied to a work
 * folder, each one checked (a thumbnail is made from it), then swapped in at once with the old
 * gallery kept as a backup. `files` = [{ path, originalname }]. Used by the manual upload and by
 * photos the cashier sent from the print hub.
 */
async function installPhotos(files, { clearExisting = true } = {}) {
  const workDir = path.join(IMPORT_STORAGE_DIR, crypto.randomUUID());
  const items = files.map((file, index) => {
    if (!/\.(jpe?g|png|webp)$/i.test(file.originalname)) throw new Error("Format foto tidak didukung.");
    return { ...file, destName: `${path.basename(workDir).slice(0, 8)}-${index + 1}${path.extname(file.originalname).toLowerCase()}` };
  });
  const prepared = await prepareGallery({ files: items, workDir, photosDir: PHOTOS_DIR, clearExisting,
    copy: async destination => { for (const file of items) await fs.promises.copyFile(file.path, childPath(destination, file.destName)); } });
  photoWatcher?.close();
  try { publishGallery({ photosDir: PHOTOS_DIR, thumbsDir: THUMBS_DIR, ...prepared, backupDir: path.join(workDir, "previous-gallery") }); }
  finally { startFileWatcher(); }
  trimImportBackups();
  return items.length;
}

// Upload multiple photos via Drag & Drop atau File Picker manual. With `target` (a booth's hostname)
// the print hub sends them to that booth instead of its own gallery ("Kirim ke booth").
const manualPhotoUpload = multer({ dest: path.join(IMPORT_STORAGE_DIR, "incoming"), limits: { fileSize: 100 * 1024 * 1024, files: 500 } }).array("photos", 500);
app.post("/api/upload-photos", (req, res) => {
  manualUploadBusy = true;
  manualPhotoUpload(req, res, async (uploadError) => {
    try {
      if (uploadError) throw uploadError;
      if (!req.files?.length) throw new Error("Pilih foto untuk diunggah.");
      const clearExisting = req.body.clearExistingPhotos === "true";
      const customerName = requireCustomerName(req.body.customerName);
      const booking = pickedBooking(req.body.booking);
      if (booking) await requireFreeBooking(booking);
      if (req.body.target) {
        for (const file of req.files) if (!/\.(jpe?g|png|webp)$/i.test(file.originalname)) throw new Error("Format foto tidak didukung.");
        const result = await sendToBooth(req.body.target, req.files.map((f) => ({ path: f.path, name: f.originalname })),
          { clearExisting, force: req.body.force === "true", customerName, booking });
        return res.json({ success: true, count: req.files.length, customerName, ...result });
      }
      const count = await installPhotos(req.files, { clearExisting });
      currentCustomer.set(customerName, { source: "upload", booking });
      res.json({ success: true, count, customerName, message: "Foto sudah diperiksa dan siap di galeri." });
    } catch (err) { res.status(err.status === 409 ? 409 : 400).json({ success: false, error: err.message, busy: err.busy === true, screen: err.screen || null }); }
    finally {
      for (const file of req.files || []) { try { fs.unlinkSync(file.path); } catch {} }
      manualUploadBusy = false;
    }
  });
});

// ── Kirim ke booth: photos from the cashier (print hub) to one booth (backend/photoSend.js) ──
// Booth side: the customer screen reports where it is, so the hub can see a booth in use.
const screenPresence = createScreenPresence();
// "Kosongkan booth" sends the customer screen back to Home: a screen in a session asks for this moment.
let sentHomeAt = 0;
app.get("/api/kiosk/screen", (req, res) => res.json({ success: true, sentHomeAt }));
app.post("/api/kiosk/screen", (req, res) => {
  screenPresence.report(req.body?.path);
  res.json({ success: true });
  // New templates waited for this customer; a busy booth is on Home only for a moment.
  if (templateSync.waiting() && !screenPresence.state().busy) void configSyncRunner?.runNow();
});

const photoInbox = createPhotoInbox({ dir: path.join(DATA_ROOT, "storage", "photo-inbox") });
let photoInboxBusy = false;
const receivingPhotos = () => Boolean(cameraImporter?.busy || manualUploadBusy || photoInboxBusy);
const sessionsToday = () => { const today = localDate(); return readSessions().filter((s) => s.date === today); };
/** What this computer is doing now, for the cashier (backend/boothDesk.js). */
const boothUse = () => describeUse({ screen: screenPresence.state(), customer: currentCustomer.get(), receiving: receivingPhotos() || photoInbox.pending > 0, sessions: sessionsToday() });
/** Booth side: only the hub this booth prints through may send photos (same shared token). */
function requireBoothOfHub(req, res, next) {
  let hub;
  try { hub = readHubConfig(PRINT_HUB_JSON); } catch (err) { return res.status(500).json({ success: false, error: err.message }); }
  if (hub.role !== "kiosk") return res.status(404).json({ success: false, error: "Komputer ini bukan booth yang terhubung ke pusat print." });
  if (!tokenMatches(req.headers[HUB_TOKEN_HEADER], hub.token)) {
    return res.status(401).json({ success: false, error: "Token pusat print di booth berbeda. Samakan di Printer & Kertas → Pusat Print." });
  }
  next();
}
app.post("/api/print-hub/photos/begin", requireBoothOfHub, (req, res) => {
  try {
    if (cameraImporter?.busy || manualUploadBusy || photoInboxBusy) {
      return res.status(409).json({ success: false, error: "Booth sedang mengimpor foto. Tunggu sebentar lalu kirim lagi." });
    }
    // `force` is what "Kirim tetap" of a cashier before 1.0.35 sends; since then a booth is emptied first.
    const no = req.body?.force === true ? null : refusal(boothUse(), req.body || {});
    if (no) return res.status(409).json({ success: false, busy: true, ...no });
    res.json({ success: true, ...photoInbox.begin(req.body || {}) });
  } catch (err) { res.status(err.status || 400).json({ success: false, error: err.message }); }
});
app.put("/api/print-hub/photos/:batch/:index", requireBoothOfHub, async (req, res) => {
  try {
    let name = "";
    try { name = decodeURIComponent(String(req.headers["x-photo-name"] || "")); } catch {}
    res.json({ success: true, ...(await photoInbox.put(req.params.batch, req.params.index, name, req, Number(req.headers["content-length"]) || 0)) });
  } catch (err) { if (!res.headersSent) res.status(err.status || 400).json({ success: false, error: err.message }); }
});
app.post("/api/print-hub/photos/:batch/commit", requireBoothOfHub, async (req, res) => {
  let batch = null;
  try {
    if (cameraImporter?.busy || manualUploadBusy || photoInboxBusy) throw Object.assign(new Error("Booth sedang mengimpor foto. Kirim ulang sebentar lagi."), { status: 409 });
    batch = photoInbox.commit(req.params.batch);
    photoInboxBusy = true;
    const before = currentCustomer.get();
    const count = await installPhotos(batch.files, { clearExisting: batch.clearExisting });
    // The name the cashier typed comes with the photos (an older hub sends none: the name is cleared).
    // More photos for the customer who is waiting: the booking that came with the first ones stays.
    const more = !batch.clearExisting && before.name && before.name.toLowerCase() === batch.customerName.toLowerCase();
    const source = batch.from || "pusat print";
    if (more) currentCustomer.set(before.name, { source, booking: batch.booking || before.booking });
    else currentCustomer.set(batch.customerName || "", { source, booking: batch.booking });
    console.log(`[Kirim foto] ${count} foto dari ${batch.from || "pusat print"} dipasang di galeri${batch.customerName ? ` (${batch.customerName})` : ""}.`);
    res.json({ success: true, count, message: `${count} foto sudah diperiksa dan siap di galeri booth.` });
  } catch (err) {
    res.status(err.status || 400).json({ success: false, error: err.message });
  } finally {
    if (batch) { photoInboxBusy = false; batch.finish(); }
  }
});
app.post("/api/print-hub/photos/:batch/abort", requireBoothOfHub, (req, res) => { photoInbox.abort(req.params.batch); res.json({ success: true }); });

app.get("/api/print-hub/use", requireBoothOfHub, (req, res) => res.json({ success: true, use: boothUse() }));

// "Kosongkan booth": the customer cancelled or left, or the photos went to the wrong booth.
app.post("/api/print-hub/photos/clear", requireBoothOfHub, async (req, res) => {
  if (receivingPhotos() || photoInbox.pending) return res.status(409).json({ success: false, error: "Booth sedang menerima foto. Tunggu sebentar lalu coba lagi." });
  if (preparingFolders.size) return res.status(409).json({ success: false, error: "Booth sedang menyimpan foto customer. Tunggu sebentar lalu coba lagi." });
  const { state, name } = boothUse();
  if (state === "ready") return res.json({ success: true, cleared: 0 });
  manualUploadBusy = true;
  photoWatcher?.close();
  try {
    let cleared = 0;
    // An addition to a finished session only borrowed the gallery: the photos of who is next come back.
    if (sessionExtras.active()) await sessionExtras.close();
    else {
      const workDir = path.join(IMPORT_STORAGE_DIR, crypto.randomUUID());
      const empty = await prepareGallery({ files: [], workDir, photosDir: PHOTOS_DIR, clearExisting: true, copy: async () => {} });
      const backupDir = path.join(workDir, "previous-gallery");
      publishGallery({ photosDir: PHOTOS_DIR, thumbsDir: THUMBS_DIR, ...empty, backupDir });
      cleared = fs.readdirSync(path.join(backupDir, "photos")).length;
      currentCustomer.set("", { source: "dikosongkan kasir" });
    }
    sentHomeAt = Date.now();
    screenPresence.report("/");
    console.log(`[Kirim foto] Booth dikosongkan dari kasir${name ? ` (${name})` : ""}: ${cleared} foto disimpan sebagai cadangan.`);
    res.json({ success: true, cleared });
  } catch (err) {
    console.error("[Kirim foto] Booth gagal dikosongkan:", err.message);
    res.status(500).json({ success: false, error: `Booth belum bisa dikosongkan: ${err.message}` });
  } finally { manualUploadBusy = false; startFileWatcher(); }
});

const hubConfig = () => { try { return readHubConfig(PRINT_HUB_JSON); } catch { return { role: "off" }; } };
/** Hub side: the booths with what they do right now. One that does not answer keeps what its last report said. */
async function askBooths(token) {
  return Promise.all(boothRegistry.list().filter((b) => b.role === "kiosk").map(async (b) => {
    if (!b.online || !b.use) return b;
    try { return { ...b, use: cleanUse((await askBooth({ url: boothUrl(b), token, route: "use" })).use) ?? b.use }; } catch { return b; }
  }));
}
/** Which bookings are at a booth already, or were: booking id → { booth, state, paid }. */
async function placesOfBookings() {
  const hub = hubConfig();
  if (hub.role === "off") return new Map(); // one computer: importing again replaces its own photos
  // Photos waiting on this computer itself may be imported again; a finished session here counts.
  const { bookings } = boothUse();
  const own = { name: boothName(), use: { bookings: bookings.filter((b) => b.state === "done") } };
  let others = [];
  if (hub.role === "hub") others = await askBooths(hub.token);
  else {
    try { others = (await fetchHubBooths({ hub, timeoutMs: 2500 })).booths.filter((b) => b.hostname !== os.hostname()); }
    catch { /* the cashier computer is off: this booth goes by what it knows itself */ }
  }
  return bookingPlaces([own, ...others]);
}
async function requireFreeBooking(booking) {
  const place = (await placesOfBookings()).get(booking.id);
  if (place) throw Object.assign(new Error(place.state === "done" ? `Booking ${booking.name} sudah difoto di ${place.booth}.` : `Booking ${booking.name} sudah ada di ${place.booth}. Kosongkan booth itu dulu kalau mau dipindah.`), { status: 400 });
}

/** Hub side: the booth with this hostname, ready to be asked something it can do from 1.0.35 on. */
function deskBooth(hostname) {
  const hub = hubConfig();
  if (hub.role !== "hub") throw Object.assign(new Error("Hanya bisa dari komputer pusat print (kasir)."), { status: 400 });
  const booth = boothRegistry.list().find((b) => b.hostname === hostname && b.role === "kiosk");
  if (!booth) throw Object.assign(new Error("Booth tidak dikenal. Muat ulang daftarnya."), { status: 404 });
  if (!booth.online) throw Object.assign(new Error(`${booth.name} sedang offline.`), { status: 502 });
  if (!booth.use) throw Object.assign(new Error(`Aplikasi di ${booth.name} masih versi lama. Perbarui dulu.`), { status: 409 });
  return { booth, url: boothUrl(booth), token: hub.token };
}
app.post("/api/photo-send/:booth/clear", async (req, res) => {
  try {
    const { booth, url, token } = deskBooth(req.params.booth);
    const { cleared } = await askBooth({ url, token, route: "photos/clear", method: "POST", body: {}, timeoutMs: 30_000 });
    res.json({ success: true, cleared, name: booth.name });
  } catch (err) { res.status(err.status || 500).json({ success: false, error: err.message }); }
});

// ── Pembayaran semua booth di kasir ──
app.get("/api/print-hub/sessions", requireBoothOfHub, (req, res) => {
  res.json({ success: true, sessions: takesPayments() ? withKeepsakes(webBooking.withBills(sessionsToday().filter((s) => s.source === "kiosk"))) : [] });
});
app.get("/api/booth-sessions", async (req, res) => {
  const hub = hubConfig();
  if (hub.role !== "hub") return res.json({ success: true, role: hub.role, booths: [], sessions: [] });
  const sessions = [];
  const booths = await Promise.all(boothRegistry.list().filter((b) => b.role === "kiosk").map(async (b) => {
    const booth = { id: b.hostname, name: b.name };
    if (!b.online) return { ...booth, problem: "offline" };
    if (!b.use) return { ...booth, problem: "outdated" };
    try {
      const answer = await askBooth({ url: boothUrl(b), token: hub.token, route: "sessions", timeoutMs: 5_000 });
      for (const s of Array.isArray(answer.sessions) ? answer.sessions : []) sessions.push({ ...s, booth });
      return { ...booth, problem: null };
    } catch { return { ...booth, problem: "offline" }; }
  }));
  res.json({ success: true, role: "hub", booths, sessions });
});
app.all(/^\/api\/booth-bill\/([^/]+)\/(KIOSK-[a-f0-9-]{36})(?:\/([a-z-]+))?$/, async (req, res) => {
  const [hostname, id, action] = [req.params[0], req.params[1], req.params[2]];
  if (action ? req.method !== "POST" || !BILL_ACTIONS.includes(action) : req.method !== "GET") return res.status(404).json({ success: false, error: "Tidak ditemukan." });
  try {
    const { url, token } = deskBooth(hostname);
    let body = action ? req.body ?? {} : undefined;
    const headers = {};
    if (action === "cancel-payment") {
      // The PIN stays on this computer: the booth only hears that it was the owner's.
      const problem = ownerPinProblem(body.pin);
      if (problem) return res.status(problem.status).json(problem.body);
      headers[OWNER_HEADER] = "1";
      body = { reason: body.reason };
    }
    const answer = await askBooth({ url, token, route: `session-bill/${id}${action ? `/${action}` : ""}`, method: req.method, body, headers, raw: true, timeoutMs: 30_000 });
    // 502, not 401: the admin session here is fine, only the booth does not accept this hub.
    res.status(answer.status === 401 ? 502 : answer.status).json(answer.body);
  } catch (err) { res.status(err.status || 500).json({ success: false, error: err.message }); }
});

// Hub side: booths the cashier can send photos to.
async function photoTargets() {
  const hub = hubConfig();
  if (hub.role !== "hub") return { role: hub.role, targets: [] };
  const targets = (await askBooths(hub.token)).map((b) => ({
    id: b.hostname, name: b.name, branch: b.branch, online: b.online, reachable: Boolean(boothUrl(b)),
    // `state` is null for an older booth: that one only knows whether its screen is in a session.
    state: b.use?.state ?? null, customer: b.use?.name || "",
    busy: b.use ? b.use.state !== "ready" : b.screen?.busy === true, screen: b.use ? b.use.screen : b.screen?.label || null,
    appVersion: b.appVersion || null, canReceive: boothCanReceive(b),
  }));
  return { role: "hub", targets };
}
app.get("/api/photo-send/targets", async (req, res) => res.json({ success: true, ...(await photoTargets()) }));

// The customer of the photos now in this gallery: the kiosk reads it when a session starts.
app.get("/api/current-customer", (req, res) => res.json({ success: true, ...currentCustomer.get() }));

/** Hub side: send to the booth with this hostname. Errors carry `status` (409 = booth in use). */
async function sendToBooth(hostname, files, { clearExisting = true, force = false, customerName = "", booking = null, onProgress } = {}) {
  const hub = readHubConfig(PRINT_HUB_JSON);
  if (hub.role !== "hub") throw Object.assign(new Error("Kirim ke booth hanya dari komputer pusat print (kasir)."), { status: 400 });
  const booth = boothRegistry.list().find((b) => b.hostname === hostname);
  if (!booth) throw Object.assign(new Error("Booth tidak dikenal. Muat ulang daftar booth."), { status: 400 });
  if (!booth.online) throw Object.assign(new Error(`${booth.name} sedang offline. Nyalakan booth atau periksa jaringannya.`), { status: 400 });
  if (!boothCanReceive(booth)) {
    throw Object.assign(new Error(`${booth.name} masih memakai versi lama${booth.appVersion ? ` (${booth.appVersion})` : ""}. Perbarui aplikasi di booth itu ke ${PHOTO_SEND_MIN_VERSION} atau lebih baru.`), { status: 400 });
  }
  const result = await sendPhotosToBooth({ url: boothUrl(booth), token: hub.token, files, clearExisting, force,
    from: "Kasir", customerName, booking, onProgress });
  return { ...result, target: { id: booth.hostname, name: booth.name },
    message: `${files.length} foto terkirim ke ${booth.name} dan siap dipilih pelanggan.` };
}

// ── Template API ──────────────────────────────────────────────

app.get("/api/templates", (req, res) => {
  try {
    res.json(readTemplates());
  } catch (err) {
    res.status(500).json({ error: "Cannot read templates.json" });
  }
});

app.get("/api/categories", (req, res) => {
  try {
    res.json(readTemplates().categories);
  } catch (err) {
    res.status(500).json({ error: "Cannot read categories" });
  }
});

app.post("/api/categories", (req, res) => {
  const { id, name, image } = req.body;
  if (!id || !name) return res.status(400).json({ error: "id and name required" });
  const data = readTemplates();
  if (data.categories.find((c) => c.id === id)) {
    return res.status(409).json({ error: "Category already exists" });
  }
  data.categories.push({ id, name, image: image || "" });
  if (!data.templates[id]) data.templates[id] = [];
  writeTemplates(data);
  res.json({ success: true });
});

app.post("/api/templates", (req, res) => {
  const { category, name, layout, slots } = req.body;
  if (!category || !name || !layout) {
    return res.status(400).json({ error: "category, name, and layout are required" });
  }
  const data = readTemplates();
  if (!data.templates[category]) {
    return res.status(400).json({ error: `Category '${category}' not found` });
  }
  const existing = Object.values(data.templates).flat().find((t) => t.name === name);
  if (existing) return res.status(409).json({ error: "Template name already exists" });

  const dir = childPath(TEMPLATES_DIR, name);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });

  const entry = {
    id: Date.now(),
    name,
    preview: `/templates/${name}/background.png`,
    overlay: null,
    layout,
    previewTemplate: `/templates/${name}/preview.png`,
    slots: slots || null,
  };
  data.templates[category].push(entry);
  writeTemplates(data);
  res.json({ success: true, template: entry });
});

app.put("/api/templates/:id", (req, res) => {
  const id = Number(req.params.id);
  const changes = req.body;
  const data = readTemplates();
  let found = false;
  for (const category of Object.keys(data.templates)) {
    const idx = data.templates[category].findIndex((t) => t.id === id);
    if (idx !== -1) {
      data.templates[category][idx] = { ...data.templates[category][idx], ...changes };
      found = true;
      break;
    }
  }
  if (!found) return res.status(404).json({ error: "Template not found" });
  writeTemplates(data);
  res.json({ success: true });
});

app.delete("/api/templates/:id", (req, res) => {
  const id = Number(req.params.id);
  const deleteFiles = req.query.deleteFiles === "true";
  const data = readTemplates();
  let found = false;
  for (const category of Object.keys(data.templates)) {
    const idx = data.templates[category].findIndex((t) => t.id === id);
    if (idx !== -1) {
      const [removed] = data.templates[category].splice(idx, 1);
      if (deleteFiles) {
        const dir = childPath(TEMPLATES_DIR, removed.name);
        if (fs.existsSync(dir)) fs.rmSync(dir, { recursive: true });
      }
      found = true;
      break;
    }
  }
  if (!found) return res.status(404).json({ error: "Template not found" });
  writeTemplates(data);
  res.json({ success: true });
});

app.post(
  "/api/templates/:name/images",
  uploadTemplateImage.fields([
    { name: "background", maxCount: 1 },
    { name: "overlay", maxCount: 1 },
    { name: "preview", maxCount: 1 },
  ]),
  (req, res) => {
    const templateName = req.params.name;
    const data = readTemplates();
    let updated = false;
    for (const category of Object.keys(data.templates)) {
      const tpl = data.templates[category].find((t) => t.name === templateName);
      if (tpl) {
        tpl.preview = `/templates/${templateName}/background.png`;
        tpl.previewTemplate = `/templates/${templateName}/preview.png`;
        if (req.files?.overlay) {
          tpl.overlay = `/templates/${templateName}/overlay.png`;
        }
        updated = true;
        break;
      }
    }
    if (updated) writeTemplates(data);
    res.json({ success: true, files: req.files });
  }
);

// ── Printer API ──────────────────────────────────────────────

app.get("/api/system-printers", async (req, res) => {
  try {
    const printers = IS_WINDOWS ? await getPrinters() : await cupsListPrinters();
    res.json(printers);
  } catch (err) {
    res.status(500).json({ error: "Cannot list system printers", detail: err.message });
  }
});

app.get("/api/printers", (req, res) => {
  try {
    res.json(readPrinters());
  } catch (err) {
    res.status(500).json({ error: "Cannot read printers.json" });
  }
});

app.post("/api/printers", (req, res) => {
  const { id, label, printerName, appliesTo, copies } = req.body;
  if (!id || !label || !printerName || !Array.isArray(appliesTo)) {
    return res.status(400).json({ error: "id, label, printerName, and appliesTo are required" });
  }
  let printInset;
  try {
    printInset = normalizePrintInset(req.body.printInset);
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
  const data = readPrinters();
  if (data.profiles.find((p) => p.id === id)) {
    return res.status(409).json({ error: "Printer profile already exists" });
  }
  const entry = { id, label, printerName, appliesTo, copies: copies || 1, ...(printInset ? { printInset } : {}) };
  data.profiles.push(entry);
  writePrinters(data);
  res.json({ success: true, profile: entry });
});

app.put("/api/printers/:id", (req, res) => {
  const { id } = req.params;
  const changes = { ...req.body };
  const data = readPrinters();
  const idx = data.profiles.findIndex((p) => p.id === id);
  if (idx === -1) return res.status(404).json({ error: "Printer profile not found" });
  let removeInset = false;
  if ("printInset" in changes) {
    try {
      changes.printInset = normalizePrintInset(changes.printInset);
    } catch (err) {
      return res.status(400).json({ error: err.message });
    }
    if (!changes.printInset) {
      delete changes.printInset;
      removeInset = true; // all sides 0 → no compensation
    }
  }
  data.profiles[idx] = { ...data.profiles[idx], ...changes };
  if (removeInset) delete data.profiles[idx].printInset;
  writePrinters(data);
  res.json({ success: true, profile: data.profiles[idx] });
});

// ── Live Printer Monitoring & Spooler Tracking ─────────────
let printerStatusCache = null;
let printerStatusCacheTime = 0;
let simulatedPrinterAlert = null;

function fetchWindowsPrinterStatus() {
  return new Promise((resolve) => {
    const psScript = `
$ProgressPreference = 'SilentlyContinue'
$printers = @(Get-CimInstance Win32_Printer | Select-Object Name, PrinterStatus, ExtendedPrinterStatus, DetectedErrorState, PrinterState, WorkOffline, PortName)
$allJobs = @()
foreach ($pr in $printers) {
    try {
        $pJobs = @(Get-PrintJob -PrinterName $pr.Name -ErrorAction SilentlyContinue | Select-Object Id, PrinterName, DocumentName, JobStatus, Position, TotalPages, PagesPrinted, Size, @{Name='SubmittedTimeEpoch';Expression={if ($_.SubmittedTime) { [double]([DateTimeOffset]$_.SubmittedTime).ToUnixTimeMilliseconds() } else { 0 }}})
        if ($pJobs -and $pJobs.Count -gt 0) {
            $allJobs += $pJobs
        }
    } catch {}
}
[PSCustomObject]@{ printers = $printers; jobs = $allJobs } | ConvertTo-Json -Depth 3 -Compress
`;
    const b64 = Buffer.from(psScript, "utf16le").toString("base64");
    exec(`powershell -NoProfile -EncodedCommand ${b64}`, { windowsHide: true, timeout: 6000 }, (err, stdout) => {
      if (err) {
        return resolve({ success: false, error: err.message, printers: [], jobs: [] });
      }
      try {
        const raw = JSON.parse(stdout);
        const printers = Array.isArray(raw.printers) ? raw.printers : raw.printers ? [raw.printers] : [];
        const jobs = Array.isArray(raw.jobs) ? raw.jobs : raw.jobs ? [raw.jobs] : [];
        resolve({ success: true, printers, jobs });
      } catch (parseErr) {
        resolve({ success: false, error: parseErr.message, printers: [], jobs: [] });
      }
    });
  });
}

async function getDetailedPrinterStatus() {
  const now = Date.now();
  if (printerStatusCache && now - printerStatusCacheTime < 2500) {
    return { ...printerStatusCache, alert: simulatedPrinterAlert || printerStatusCache.alert };
  }

  const printersData = readPrinters();
  const profiles = printersData.profiles || [];
  const profilesFor = (printer) => profiles
    .filter((prof) => IS_WINDOWS
      ? prof.printerName.toLowerCase() === (printer.name || "").toLowerCase()
      : resolveQueueName(prof.printerName, [printer]) === printer.name)
    .map((prof) => ({ id: prof.id, label: prof.label, appliesTo: prof.appliesTo }));

  let error;
  let mappedPrinters;
  if (!IS_WINDOWS) {
    const cups = await cupsPrinterStatus();
    error = cups.error;
    mappedPrinters = cups.printers.map((p) => ({ ...p, profiles: profilesFor(p) }));
  } else {
  const { printers = [], jobs = [], error: winError } = await fetchWindowsPrinterStatus();
  error = winError;

  mappedPrinters = printers.map((p) => {
    const printerState = p.PrinterState || 0;
    const detectedError = p.DetectedErrorState || 0;

    const printerJobs = jobs.filter(
      (j) => (j.PrinterName || "").toLowerCase() === (p.Name || "").toLowerCase() ||
             (j.Name || "").toLowerCase().startsWith((p.Name || "").toLowerCase())
    );

    printerJobs.sort((a, b) => (a.Position || 0) - (b.Position || 0));
    const activeJob = printerJobs[0];

    const isOffline = !!p.WorkOffline || (printerState & 128) !== 0 || p.PrinterStatus === 7;

    let isPaperOut = detectedError === 4 || (printerState & 16) !== 0;
    let isDoorOpen = detectedError === 7 || (printerState & 4194304) !== 0;
    let isPaperJam = detectedError === 8 || (printerState & 8) !== 0;
    const isUserIntervention = (printerState & 1048576) !== 0;
    const isPrinting = (printerState & 1024) !== 0 || p.PrinterStatus === 4;

    // Check stalled jobs (tray closed or paper out)
    // On photo printers (like Epson L8050), when the tray is closed or paper is out,
    // the driver pauses paper feed and leaves the job at Position 1 with 0 pages printed.
    let isStalled = false;
    if (activeJob && !isOffline) {
      const ageMs = activeJob.SubmittedTimeEpoch ? (now - activeJob.SubmittedTimeEpoch) : 10000;
      if (ageMs > 3500 && (activeJob.PagesPrinted || 0) === 0) {
        isStalled = true;
        if (!isDoorOpen && !isPaperOut && !isPaperJam) {
          isDoorOpen = true; // Tray closed / retracted!
        }
      }
    }

    let statusCode = "ready";
    let statusText = "Ready";

    if (isOffline) {
      statusCode = "offline";
      statusText = "Offline";
    } else if (isDoorOpen) {
      statusCode = "door_open";
      statusText = "Tray Tertutup / Belum Ditarik";
    } else if (isPaperOut) {
      statusCode = "paper_out";
      statusText = "Kertas Habis";
    } else if (isPaperJam) {
      statusCode = "paper_jam";
      statusText = "Kertas Macet (Paper Jam)";
    } else if (isUserIntervention) {
      statusCode = "user_intervention";
      statusText = "Perlu Perhatian Kasir";
    } else if (isPrinting) {
      statusCode = "printing";
      statusText = "Sedang Mencetak";
    } else if (printerJobs.length > 0) {
      statusCode = "door_open";
      statusText = "Tray Tertutup / Belum Ditarik";
    }

    return {
      name: p.Name,
      status: statusText,
      statusCode,
      isOffline,
      isPaperOut,
      isDoorOpen,
      isPaperJam,
      isUserIntervention,
      isPrinting,
      jobsCount: printerJobs.length,
      jobs: printerJobs,
      profiles: profilesFor({ name: p.Name }),
    };
  });
  }

  // Calculate alert for customer kiosk and admin
  let activeAlert = null;
  if (simulatedPrinterAlert) {
    activeAlert = simulatedPrinterAlert;
  } else {
    for (const p of mappedPrinters) {
      if (p.profiles.length > 0) {
        const profileLabels = p.profiles.map((pr) => pr.label).join(", ");
        const appliesList = p.profiles.flatMap((pr) => pr.appliesTo);
        const is4R = appliesList.includes("4r");

        if (p.isDoorOpen) {
          activeAlert = {
            type: "door_open",
            title: is4R ? "Tray / Penutup Printer 4R Belum Ditarik" : `Tray Printer ${profileLabels} Belum Ditarik`,
            customerMessage: "Tray penutup printer belum ditarik keluar. Foto kamu akan otomatis keluar setelah tray ditarik ya kak!",
            adminMessage: `Penutup/tray keluaran pada printer "${p.name}" (${profileLabels}) belum ditarik keluar! Mohon tarik keluar tray printer agar foto dapat tercetak.`,
            printerName: p.name,
            profileLabel: profileLabels,
          };
          break;
        } else if (p.isPaperOut) {
          activeAlert = {
            type: "paper_out",
            title: is4R ? "Kertas Printer 4R Habis" : `Kertas Printer ${profileLabels} Habis`,
            customerMessage: "Kertas foto sedang diisi ulang oleh staff. Mohon tunggu beberapa saat ya kak!",
            adminMessage: `Kertas pada printer "${p.name}" (${profileLabels}) telah habis! Mohon segera isi ulang kertas.`,
            printerName: p.name,
            profileLabel: profileLabels,
          };
          break;
        } else if (p.isPaperJam) {
          activeAlert = {
            type: "paper_jam",
            title: `Kertas Macet (${profileLabels})`,
            customerMessage: "Printer sedang diperiksa oleh staff. Mohon tunggu sebentar ya kak!",
            adminMessage: `Terjadi Paper Jam pada printer "${p.name}" (${profileLabels})!`,
            printerName: p.name,
            profileLabel: profileLabels,
          };
          break;
        } else if (p.isOffline && p.jobsCount > 0) {
          activeAlert = {
            type: "offline",
            title: `Printer ${profileLabels} Offline`,
            customerMessage: "Printer sedang disiapkan oleh staff. Mohon tunggu sebentar ya kak!",
            adminMessage: `Printer "${p.name}" (${profileLabels}) Offline dengan ${p.jobsCount} antrean cetak!`,
            printerName: p.name,
            profileLabel: profileLabels,
          };
          break;
        }
      }
    }
  }

  // Supplies: admin-only information, kept out of `alert` (which the kiosk shows to customers).
  const stocks = paperStock.all();
  const ink = [];
  for (const p of mappedPrinters) {
    if (!p.profiles.length) continue; // only printers the kiosk actually uses
    p.ink = inkMarkersFor(p.name); // last known reading, refreshed in the background
    if (p.ink) ink.push(...inkWarnings(p.name, p.ink));
  }
  const supplies = {
    paper: profiles.map((prof) => ({ profileId: prof.id, label: prof.label, printerName: prof.printerName, stock: stocks[prof.id] || null })),
    warnings: [...paperWarnings(stocks, profiles), ...ink],
  };

  const result = {
    success: true,
    hasError: !!activeAlert,
    alert: activeAlert,
    printers: mappedPrinters,
    supplies,
    error,
    updatedAt: new Date().toISOString(),
  };

  printerStatusCache = result;
  printerStatusCacheTime = now;
  return result;
}

let hubStatusCache = null;
let hubStatusCacheTime = 0;

app.get("/api/printer-status", async (req, res) => {
  try {
    const hub = readHubConfig(PRINT_HUB_JSON);
    if (hub.role === "kiosk") {
      // Show the hub's printer alerts (paper out, tray, offline) on this booth too.
      if (!hubStatusCache || Date.now() - hubStatusCacheTime > 2500) {
        try {
          hubStatusCache = { ...(await fetchHubStatus({ hub })), source: "hub" };
        } catch (err) {
          hubStatusCache = hubUnreachableStatus(hub, err.message);
        }
        hubStatusCacheTime = Date.now();
      }
      return res.json(hubStatusCache);
    }
    const status = await getDetailedPrinterStatus();
    res.json(status);
  } catch (err) {
    res.status(500).json({ success: false, error: err.message, printers: [] });
  }
});

// ── Print hub (this machine prints for the other kiosks on the LAN) ─────────
function requireHubToken(req, res, next) {
  let hub;
  try {
    hub = readHubConfig(PRINT_HUB_JSON);
  } catch (err) {
    return res.status(500).json({ success: false, error: err.message });
  }
  if (hub.role !== "hub") return res.status(404).json({ success: false, error: "Komputer ini bukan pusat print." });
  if (!tokenMatches(req.headers[HUB_TOKEN_HEADER], hub.token)) {
    return res.status(401).json({ success: false, error: "Token pusat print salah. Samakan token di data/print-hub.json." });
  }
  next();
}

const hubUpload = multer({
  storage: multer.diskStorage({
    destination: (req, file, cb) => {
      fs.mkdirSync(PRINT_HUB_JOBS_DIR, { recursive: true });
      cb(null, PRINT_HUB_JOBS_DIR);
    },
    filename: (req, file, cb) => {
      const ext = (path.extname(file.originalname).toLowerCase().match(/^\.(png|jpe?g|webp|pdf)$/) || [".png"])[0];
      cb(null, `hub-${Date.now()}-${crypto.randomBytes(4).toString("hex")}${ext}`);
    },
  }),
  limits: { fileSize: 60 * 1024 * 1024, files: 1 },
});

app.post("/api/print-hub/jobs", requireHubToken, hubUpload.single("file"), async (req, res) => {
  if (!req.file) return res.status(400).json({ success: false, error: "File cetak wajib dikirim." });
  const productType = req.query.printProfile?.toString();
  const copies = req.query.copies === undefined ? undefined : Number(req.query.copies);
  const kiosk = (req.query.kiosk?.toString() || "Kiosk").slice(0, 40);
  // Whose print this is (booths that know it): its own folder "<Nama> <HH.mm>" in Hasil Booth.
  const customer = req.query.sessionAt === undefined ? undefined
    : { name: cleanCustomerName(req.query.customer?.toString()), startedAt: parseSessionStart(req.query.sessionAt.toString()) || new Date() };
  // Keep the studio's copy first, so even a failed print is backed up and can be printed again here.
  let backup = null;
  if (productType) {
    try {
      backup = await boothResults.save(req.file.path, { booth: kiosk, productType, customer });
    } catch (err) {
      console.warn(`[print-hub] ${kiosk}: salinan hasil booth tidak tersimpan: ${err.message}`);
    }
  }
  const logEntry = backup && { filename: path.basename(backup), file: backup, booth: kiosk, productType,
    copies: Number.isInteger(copies) ? copies : undefined };
  try {
    if (!productType) throw new Error("printProfile wajib diisi.");
    const { printStatus, job } = await autoPrintFile(req.file.path, productType, copies, { title: `${kiosk} - ${productType}` });
    printerStatusCacheTime = 0;
    console.log(`[print-hub] ${kiosk}: ${productType} x${copies ?? "default"} dikirim ke printer`);
    // The kiosk keeps the job reference so its Riwayat Cetak can cancel this print on our queue.
    if (job?.jobIds === null) job.jobIds = await lookupWindowsJobIds(job).catch(() => null);
    if (logEntry) recordPrint({ ...logEntry, status: printStatus, job });
    res.json({ success: true, printStatus, job: job && { printerName: job.printerName, jobIds: job.jobIds, documentName: job.documentName } });
  } catch (err) {
    console.error(`[print-hub] ${kiosk}: gagal cetak ${productType}:`, err.message);
    if (logEntry) recordPrint({ ...logEntry, status: "failed", error: err.message });
    res.status(502).json({ success: false, printStatus: "failed", error: err.message });
  } finally {
    // The kiosk keeps its own copy; the spooler has ours once lp returns.
    removeQuietly(req.file.path);
  }
});

// ── Print hub setup from Admin → Printer (admin PIN required: not a public route) ──
function localHostName() {
  // macOS Bonjour name ("macs-MacBook-Pro.local"), reachable by the other Macs without an IP.
  if (process.platform !== "darwin") return Promise.resolve(null);
  return new Promise((resolve) => {
    execFile("scutil", ["--get", "LocalHostName"], { timeout: 3000 }, (err, stdout) => {
      const name = String(stdout || "").trim();
      resolve(!err && name ? `${name}.local` : null);
    });
  });
}

app.get("/api/print-hub/config", async (req, res) => {
  try {
    const config = readHubConfig(PRINT_HUB_JSON);
    res.json({ success: true, config, addresses: lanAddresses(os.networkInterfaces(), await localHostName()) });
  } catch (err) {
    // A broken file must not lock the admin out of fixing it.
    res.json({ success: true, config: { role: "off" }, configError: err.message, addresses: lanAddresses(os.networkInterfaces(), await localHostName()) });
  }
});

app.put("/api/print-hub/config", (req, res) => {
  let current = { role: "off" };
  try { current = readHubConfig(PRINT_HUB_JSON); } catch { /* replaced below */ }
  let config;
  try {
    config = buildHubConfigFromForm(req.body, current);
  } catch (err) {
    return res.status(400).json({ success: false, error: err.message.replace("print-hub.json: ", "") });
  }
  writeJsonAtomic(PRINT_HUB_JSON, config);
  hubStatusCache = null;
  printerStatusCacheTime = 0;
  console.log(`[print-hub] mode diubah ke "${config.role}"${config.url ? ` → ${config.url}` : ""}`);
  res.json({ success: true, config });
});

app.post("/api/print-hub/test", async (req, res) => {
  let hub;
  try {
    hub = parseHubConfig({ role: "kiosk", url: req.body?.url, token: String(req.body?.token || "").trim(), name: req.body?.name });
  } catch (err) {
    return res.status(400).json({ success: false, error: err.message.replace("print-hub.json: ", "") });
  }
  try {
    const status = await fetchHubStatus({ hub, timeoutMs: 5000 });
    res.json({ success: true, printers: (status.printers || []).map((p) => ({ name: p.name, status: p.status })), alert: status.alert || null });
  } catch (err) {
    res.json({ success: false, error: err.message });
  }
});

// ── Status Booth: every booth on one screen ───────────────────────────────
const boothRegistry = createBoothRegistry();
const localDate = (d = new Date()) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/** Status of THIS computer, as sent to the hub every 30 s. */
function collectBoothReport() {
  let hub = { role: "off" };
  try { hub = readHubConfig(PRINT_HUB_JSON); } catch { /* broken config: report as standalone */ }
  const disk = getDiskStats();
  const camera = deviceWatcher.state;
  const today = localDate();
  const prints = printLog.list({ booth: THIS_COMPUTER, limit: 500 });
  const lastPrint = prints[0];
  const status = printerStatusCache;
  let uploadQueue = 0;
  try { uploadQueue = fs.readdirSync(UPLOAD_QUEUE_DIR, { withFileTypes: true }).filter((d) => d.isDirectory()).length; } catch { /* no queue yet */ }
  return {
    hostname: os.hostname(),
    name: hub.role === "kiosk" ? hub.name : hub.role === "hub" ? "Pusat Print" : activeBranch()?.name || os.hostname(),
    role: hub.role,
    branch: activeBranch()?.name || null,
    platform: process.platform,
    uptimeSec: Math.round(process.uptime()),
    // Camera detection uses Windows device events + PowerShell; on macOS it is not monitored.
    camera: IS_WINDOWS
      ? { supported: true, connected: !!camera.mtp, deviceName: camera.mtp?.deviceName || null, cardReaders: camera.cards?.length || 0 }
      : { supported: false },
    disk: disk ? { freeBytes: disk.freeBytes, usedPercent: disk.usedPercent } : {},
    uploadQueue,
    uploading: !!uploadProgress?.isUploading,
    ...summarizeBoothSessions(readSessions(), today, queuedSessionIds(UPLOAD_QUEUE_DIR)),
    lastPrint: lastPrint ? { at: lastPrint.at, status: lastPrint.status, productType: lastPrint.productType } : null,
    failedPrintsToday: prints.filter((p) => p.status === "failed" && localDate(new Date(p.at)) === today).length,
    printerAlert: hub.role !== "kiosk" ? status?.alert?.title || null : null,
    supplyWarnings: hub.role !== "kiosk" ? status?.supplies?.warnings?.length || 0 : 0,
    // Kirim ke booth: where the hub reaches this booth, and whether a customer is using it.
    port: SERVER_PORT,
    appVersion: APP_VERSION,
    screen: (({ busy, screen, agoSec }) => ({ busy, label: screen, agoSec }))(screenPresence.state()),
    use: boothUse(),
    // Lets the hub hand over a renewed license (not stored in the booth registry).
    licenseExp: currentLicenseExp(),
  };
}

const selfBooth = () => ({ ...collectBoothReport(), online: true, lastSeenAgoSec: 0, lastSeen: new Date().toISOString() });

// Hub: receive reports from kiosks (shared hub token, like print jobs).
app.post("/api/print-hub/heartbeat", requireHubToken, (req, res) => {
  boothRegistry.report(req.body, req.ip);
  // Pass a renewed license on to kiosks that still have the older one.
  const license = licenseOfferFor(req.body?.licenseExp);
  // Booths send their own transactions to the owner server with this hub's branch connection.
  const notify = readOwnerNotifyConfig(OWNER_NOTIFY_JSON);
  const ownerNotify = notify.enabled ? { url: notify.url, token: notify.token } : null;
  res.json({ success: true, ownerNotify, ...(license ? { license } : {}) });
});

app.get("/api/print-hub/booths", requireHubToken, (req, res) => {
  res.json({ success: true, booths: [selfBooth(), ...boothRegistry.list()] });
});

// Admin page: every booth this computer can see.
app.get("/api/booths", async (req, res) => {
  let hub = { role: "off" };
  try { hub = readHubConfig(PRINT_HUB_JSON); } catch { /* standalone */ }
  const base = { success: true, role: hub.role, thisHostname: os.hostname(), updatedAt: new Date().toISOString() };
  if (hub.role === "hub") return res.json({ ...base, booths: [selfBooth(), ...boothRegistry.list()] });
  if (hub.role === "kiosk") {
    try {
      const fromHub = await fetchHubBooths({ hub });
      return res.json({ ...base, booths: fromHub.booths || [] });
    } catch (err) {
      return res.json({ ...base, booths: [selfBooth()], hubError: err.message });
    }
  }
  res.json({ ...base, booths: [selfBooth()] });
});

// ── Laporan ke Owner (online notifications: Telegram / email) ──────────────
/** This booth's name as Status Booth and Transaksi show it. */
function boothName() {
  let hub = { role: "off" };
  try { hub = readHubConfig(PRINT_HUB_JSON); } catch { /* standalone */ }
  return hub.role === "kiosk" ? hub.name : hub.role === "hub" ? "Pusat Print" : activeBranch()?.name || os.hostname();
}

/** Where this booth sends transactions: its own connection (hub / standalone) or the one its hub passed on. */
function transactionNotifyConfig() {
  if (currentHubRole() === "kiosk") {
    try { return JSON.parse(fs.readFileSync(TRANSACTION_NOTIFY_JSON, "utf8")); } catch { return null; }
  }
  const config = readOwnerNotifyConfig(OWNER_NOTIFY_JSON);
  return config.enabled ? config : null;
}

/** A booth keeps the owner server connection its hub reports (or drops it when the hub has none). */
function adoptHubOwnerNotify(ownerNotify) {
  let current = null;
  try { current = JSON.parse(fs.readFileSync(TRANSACTION_NOTIFY_JSON, "utf8")); } catch { /* none yet */ }
  if (!ownerNotify?.url || !ownerNotify?.token) {
    if (current) {
      fs.rmSync(TRANSACTION_NOTIFY_JSON, { force: true });
      console.log("[transaksi] Pusat print tidak tersambung ke server owner; kirim transaksi berhenti.");
    }
    return;
  }
  if (current?.url === ownerNotify.url && current?.token === ownerNotify.token) return;
  writeJsonAtomic(TRANSACTION_NOTIFY_JSON, { url: String(ownerNotify.url), token: String(ownerNotify.token) });
  console.log("[transaksi] Sambungan server owner diterima dari pusat print.");
}

function currentHubRole() {
  try { return readHubConfig(PRINT_HUB_JSON).role; } catch { return "off"; }
}

async function collectOwnerReport() {
  const role = currentHubRole();
  let printerStatus = null;
  try { printerStatus = await getDetailedPrinterStatus(); } catch { /* printers unreadable: report booths anyway */ }
  return buildOwnerReport({
    source: { hostname: os.hostname(), role, platform: process.platform },
    booths: role === "hub" ? [selfBooth(), ...boothRegistry.list()] : [selfBooth()],
    printerStatus,
    licenseExp: currentLicenseExp(),
  });
}

let ownerReporter = null; // started in app.listen

const notifyServerUrl = () => process.env.IGNOS_NOTIFY_URL || DEFAULT_NOTIFY_URL;

app.get("/api/owner-notify", (req, res) => {
  res.json({
    success: true,
    role: currentHubRole(),
    defaultBranch: activeBranch()?.name || null,
    defaultUrl: notifyServerUrl(),
    hasLicense: currentLicenseExp() !== null,
    config: publicOwnerNotifyConfig(readOwnerNotifyConfig(OWNER_NOTIFY_JSON)),
    status: ownerReporter?.state || null,
  });
});

// "Sambungkan otomatis": this computer's license proves the studio; the server returns a branch token.
app.post("/api/owner-notify/pair", async (req, res) => {
  if (currentHubRole() === "kiosk") {
    return res.status(400).json({ success: false, error: "Komputer Kiosk dilaporkan oleh pusat print. Sambungkan di pusat print." });
  }
  try {
    const paired = await pairWithLicense({
      url: req.body?.url || notifyServerUrl(),
      licenseKey: currentLicenseExp() !== null ? readLicenseRecord().licenseKey : null,
      branch: req.body?.branch,
    });
    const config = { version: 1, enabled: true, url: paired.url, token: paired.token };
    writeOwnerNotifyConfig(OWNER_NOTIFY_JSON, config);
    console.log(`[owner-report] Tersambung otomatis ke ${paired.url} sebagai ${paired.studio} · ${paired.branch}`);
    await ownerReporter?.tick();
    res.json({ success: true, studio: paired.studio, branch: paired.branch, created: paired.created, config: publicOwnerNotifyConfig(config), status: ownerReporter?.state || null });
  } catch (err) {
    res.status(400).json({ success: false, error: err.message });
  }
});

// Save a connect code and/or switch reporting on/off, then report once so the admin sees the result.
app.put("/api/owner-notify", async (req, res) => {
  let config;
  try {
    config = buildOwnerNotifyConfig(req.body, readOwnerNotifyConfig(OWNER_NOTIFY_JSON));
  } catch (err) {
    return res.status(400).json({ success: false, error: err.message });
  }
  writeOwnerNotifyConfig(OWNER_NOTIFY_JSON, config);
  console.log(`[owner-report] Laporan ke owner ${config.enabled ? `aktif → ${config.url}` : "dimatikan"}`);
  if (config.enabled && currentHubRole() !== "kiosk") await ownerReporter?.tick();
  res.json({ success: true, config: publicOwnerNotifyConfig(config), status: ownerReporter?.state || null });
});

// ── Paper stock (admin only; set on the machine that prints) ────────────────
app.put("/api/paper-stock/:profileId", (req, res) => {
  const profile = (readPrinters().profiles || []).find((p) => p.id === req.params.profileId);
  if (!profile) return res.status(404).json({ success: false, error: "Profil printer tidak ditemukan." });
  try {
    const stock = paperStock.set(profile.id, { sheets: req.body?.sheets, lowAt: req.body?.lowAt ?? 15 });
    printerStatusCacheTime = 0;
    console.log(`[paper-stock] ${profile.label}: diisi ${stock.sheets} lembar (peringatan ≤ ${stock.lowAt})`);
    res.json({ success: true, stock });
  } catch (err) {
    res.status(400).json({ success: false, error: err.message });
  }
});

app.delete("/api/paper-stock/:profileId", (req, res) => {
  paperStock.remove(req.params.profileId);
  printerStatusCacheTime = 0;
  res.json({ success: true });
});

// ── Print history & reprint (admin only) ────────────────────────────────
const printFileDirs = () => ({ photosDir: PHOTOS_DIR, queueDir: UPLOAD_QUEUE_DIR, archiveDir: ARCHIVE_DIR, receiptsDir: RECEIPTS_DIR });

// Live queues the listed prints went to: this computer's spooler and/or the print hub's.
// A queue that cannot be read (in time) is null, and its prints show as "unknown".
async function printQueuesFor(entries, { timeoutMs = 8000 } = {}) {
  const since = Date.now() - CANCEL_WINDOW_MS;
  const vias = new Set(entries
    .filter((e) => e.status === "submitted" && Array.isArray(e.job?.jobIds) && e.job.jobIds.length && Date.parse(e.at) > since)
    .map((e) => e.job.via));
  const within = (work) => {
    let timer;
    const timeout = new Promise((resolve) => { timer = setTimeout(() => resolve(null), timeoutMs); });
    return Promise.race([work().catch(() => null), timeout]).finally(() => clearTimeout(timer));
  };
  const [local, hub] = await Promise.all([
    vias.has("local") ? within(async () => {
      const status = await getDetailedPrinterStatus();
      return status.error && !status.printers?.length ? null : status.printers;
    }) : null,
    vias.has("hub") ? within(async () => {
      const config = readHubConfig(PRINT_HUB_JSON);
      if (config.role !== "kiosk") return null;
      return (await fetchHubStatus({ hub: config })).printers || null;
    }) : null,
  ]);
  return { local, hub };
}

app.get("/api/print-log", (req, res) => {
  const status = PRINT_STATUSES.includes(req.query.status) ? req.query.status : undefined;
  const booth = typeof req.query.booth === "string" && req.query.booth ? req.query.booth.slice(0, 40) : undefined;
  const files = findPrintFiles(printFileDirs());
  const everything = printLog.list({ limit: 500 });
  // Booths whose prints this computer (the print hub) has recorded, for the "Booth" filter.
  const booths = [...new Set(everything.map((e) => e.booth).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  const all = printLog.list({ booth, limit: 500 });
  const counts = Object.fromEntries(PRINT_STATUSES.map((s) => [s, all.filter((e) => e.status === s).length]));
  const entries = printLog.list({ status, booth, limit: req.query.limit }).map(({ file, ...e }) => ({ ...e, fileAvailable: Boolean(printFileOf({ file, ...e }, files)) }));
  res.json({ success: true, entries, counts: { all: all.length, ...counts }, booths, thisComputer: THIS_COMPUTER });
});

// Where each tracked print stands in its queue now: { [entryId]: "queued" | "printing" | "done" | "unknown" }.
// Separate from the list because reading the Windows spooler takes a few seconds.
// "untracked": a recent print without a queue reference (sent before 1.0.11, or by a print hub that
// does not send one back yet), so the page can say why it cannot be cancelled here.
app.get("/api/print-log/queue", async (req, res) => {
  const submitted = printLog.list({ status: "submitted", limit: 200 });
  const tracked = submitted.filter((e) => e.job);
  const queues = await printQueuesFor(tracked);
  const states = Object.fromEntries(tracked.map((e) => [e.id, printQueueState(e, queues[e.job.via]).state]));
  const since = Date.now() - CANCEL_WINDOW_MS;
  for (const e of submitted) if (!e.job && Date.parse(e.at) > since) states[e.id] = "untracked";
  res.json({ success: true, states });
});

// "Batalkan cetak": remove ONE print from the queue it is waiting in (here or on the print hub).
// A print that has left the queue is on paper and cannot be taken back.
const NOT_IN_QUEUE = "Cetakan ini sudah keluar dari antrean printer: sudah dicetak, atau dihapus dari antrean lewat cara lain. Kertas yang sudah keluar tidak bisa dibatalkan.";
app.post("/api/print-log/:id/cancel", async (req, res) => {
  const entry = printLog.get(req.params.id);
  const blocker = cancelBlocker(entry);
  if (blocker) return res.status(entry ? 409 : 404).json({ success: false, error: blocker });
  const viaHub = entry.job.via === "hub";
  try {
    // A slightly old reading is safe: cancelling reads the queue again and only removes jobs still there.
    const queues = await printQueuesFor([entry], { timeoutMs: 12000 });
    const { state, jobIds } = printQueueState(entry, queues[entry.job.via]);
    if (state === "done") return res.status(409).json({ success: false, queueState: state, error: NOT_IN_QUEUE });
    if (state !== "queued" && state !== "printing") {
      return res.status(503).json({
        success: false,
        queueState: state,
        error: viaHub
          ? "Antrean di pusat print tidak bisa dibaca. Pastikan pusat print menyala dan terhubung, lalu coba lagi."
          : "Antrean printer tidak bisa dibaca. Coba lagi sebentar, atau batalkan dari Admin → Printer.",
      });
    }
    const request = { printerName: entry.job.printerName, jobIds };
    let reply;
    if (viaHub) {
      const hub = readHubConfig(PRINT_HUB_JSON);
      if (hub.role !== "kiosk") return res.status(409).json({ success: false, error: "Komputer ini tidak lagi terhubung ke pusat print tempat cetakan ini dikirim." });
      reply = await cancelHubJobs({ hub, ...request });
    } else {
      const local = await cancelLocalJobs(request);
      if (local.status !== 200) return res.status(local.status).json(local.body);
      reply = local.body;
    }
    if (!reply.cancelled && !reply.remaining) {
      if (reply.failed) return res.status(502).json({ success: false, error: "Printer menolak pembatalan (butuh hak Administrator?). Coba dari Admin → Printer." });
      return res.status(409).json({ success: false, queueState: "done", error: NOT_IN_QUEUE });
    }
    const updated = printLog.update(entry.id, cancelledRecord({ state, remaining: reply.remaining }));
    console.log(`[print-log] Cetakan ${entry.filename} dibatalkan (${state === "printing" ? "sedang dicetak" : "masih antre"}) di "${request.printerName}"${viaHub ? " lewat pusat print" : ""}`);
    res.json({ success: true, entry: updated, message: updated?.cancelNote });
  } catch (err) {
    console.error("[print-log] Gagal membatalkan cetakan:", err.message);
    res.status(502).json({ success: false, error: err.message });
  }
});

app.get("/api/print-log/:id/thumb", async (req, res) => {
  const entry = printLog.get(req.params.id);
  const filePath = printFileOf(entry, findPrintFiles(printFileDirs()));
  if (!filePath) return res.status(404).json({ success: false, error: "File cetak sudah tidak ada." });
  if (!/\.(png|jpe?g|webp)$/i.test(filePath)) return res.status(415).json({ success: false, error: "Pratinjau hanya untuk gambar." });
  try {
    const thumb = await sharp(filePath).resize({ width: 240, withoutEnlargement: true }).jpeg({ quality: 72 }).toBuffer();
    res.set("Cache-Control", "private, max-age=600").type("jpeg").send(thumb);
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// The print file itself, full size ("Lihat"): images and PDFs open in a new window.
app.get("/api/print-log/:id/file", (req, res) => {
  const entry = printLog.get(req.params.id);
  const filePath = printFileOf(entry, findPrintFiles(printFileDirs()));
  if (!filePath) return res.status(404).json({ success: false, error: "File cetak sudah tidak ada di komputer ini." });
  res.set("Cache-Control", "private, no-store");
  res.sendFile(filePath, { headers: { "Content-Disposition": `inline; filename="${path.basename(filePath).replace(/"/g, "")}"` } });
});

// "Tunjukkan di folder": File Explorer / Finder opens on THIS computer with the file selected.
app.post("/api/print-log/:id/reveal", (req, res) => {
  const entry = printLog.get(req.params.id);
  const filePath = printFileOf(entry, findPrintFiles(printFileDirs()));
  if (!filePath) return res.status(404).json({ success: false, error: "File cetak sudah tidak ada di komputer ini." });
  try {
    revealFile(filePath);
    res.json({ success: true, computer: os.hostname(), folder: path.dirname(filePath) });
  } catch (err) {
    res.status(500).json({ success: false, error: `Folder tidak bisa dibuka: ${err.message}` });
  }
});

app.post("/api/print-log/:id/reprint", async (req, res) => {
  const original = printLog.get(req.params.id);
  if (!original) return res.status(404).json({ success: false, error: "Riwayat cetak tidak ditemukan." });
  let copies;
  try {
    copies = reprintCopies(req.body?.copies, original.copies ?? 1);
  } catch (err) {
    return res.status(400).json({ success: false, error: err.message });
  }
  const filePath = printFileOf(original, findPrintFiles(printFileDirs()));
  if (!filePath) {
    return res.status(410).json({ success: false, error: original.file
      ? "Salinan hasil booth sudah tidak ada di folder cadangan (dipindah atau dihapus)."
      : deleteAfterUploadActive()
        ? "File cetak sudah dihapus dari booth ini setelah terunggah ke Google Drive. Cetak ulang dari pusat print (Admin → Riwayat Cetak, pilih booth ini)."
        : "File cetak sudah dihapus dari komputer ini (melewati masa simpan arsip)." });
  }
  const logEntry = { filename: original.filename, label: original.label, productType: original.productType, copies, reprintOf: original.id,
    booth: original.booth || null, file: original.file || null };
  try {
    const { printStatus, job } = await autoPrintFile(filePath, original.productType, copies);
    const entry = recordPrintWithJob({ ...logEntry, status: printStatus }, job);
    printerStatusCacheTime = 0;
    res.json({ success: true, printStatus, entry });
  } catch (err) {
    const entry = recordPrint({ ...logEntry, status: "failed", error: err.message });
    res.status(502).json({ success: false, printStatus: "failed", error: err.message, entry });
  }
});

app.get("/api/print-hub/status", requireHubToken, async (req, res) => {
  try {
    res.json(await getDetailedPrinterStatus());
  } catch (err) {
    res.status(500).json({ success: false, error: err.message, printers: [] });
  }
});

// Hasil booth (print hub only): the folder where the booths' prints are backed up.
function boothResultsState() {
  let role = "off";
  try { role = readHubConfig(PRINT_HUB_JSON).role; } catch {}
  return { role, ...boothResults.config() };
}
app.get("/api/booth-results", (req, res) => res.json({ success: true, ...boothResultsState() }));
// Owner only (not a staff route): where the backup goes. An empty folder goes back to the default.
app.put("/api/booth-results", (req, res) => {
  try {
    boothResults.setFolder(req.body?.folder);
    const state = boothResultsState();
    console.log(`[hasil-booth] Folder cadangan hasil booth: ${state.folder}`);
    res.json({ success: true, ...state });
  } catch (err) {
    res.status(err.status || 500).json({ success: false, error: err.message });
  }
});
app.post("/api/booth-results/open", (req, res) => {
  try {
    const folder = boothResults.ensureFolder();
    openFolder(folder);
    res.json({ success: true, folder, computer: os.hostname() });
  } catch (err) {
    res.status(500).json({ success: false, error: `Folder tidak bisa dibuka: ${err.message}` });
  }
});

app.post("/api/printer-status/test-alert", (req, res) => {
  const { type, active } = req.body;
  if (!active || type === "normal") {
    simulatedPrinterAlert = null;
  } else if (type === "paper_out") {
    simulatedPrinterAlert = {
      type: "paper_out",
      title: "Kertas Printer 4R Habis (Simulasi)",
      customerMessage: "Kertas foto sedang diisi ulang oleh staff. Mohon tunggu beberapa saat ya kak!",
      adminMessage: "Simulasi: Kertas pada printer 4R habis!",
      printerName: "EPSON L8050 Series",
      profileLabel: "4R mantap",
      isSimulated: true,
    };
  } else if (type === "door_open") {
    simulatedPrinterAlert = {
      type: "door_open",
      title: "Penutup Printer 4R Belum Ditarik (Simulasi)",
      customerMessage: "Tray penutup printer sedang ditarik oleh staff. Foto kamu akan segera keluar!",
      adminMessage: "Simulasi: Tray/penutup printer belum ditarik keluar!",
      printerName: "EPSON L8050 Series",
      profileLabel: "4R mantap",
      isSimulated: true,
    };
  } else if (type === "paper_jam") {
    simulatedPrinterAlert = {
      type: "paper_jam",
      title: "Kertas Macet / Paper Jam (Simulasi)",
      customerMessage: "Printer sedang diperiksa oleh staff. Mohon tunggu sebentar ya kak!",
      adminMessage: "Simulasi: Kertas macet pada printer 4R!",
      printerName: "EPSON L8050 Series",
      profileLabel: "4R mantap",
      isSimulated: true,
    };
  }
  printerStatusCacheTime = 0; // force refresh
  res.json({ success: true, alert: simulatedPrinterAlert });
});

app.post("/api/printers/clear-jobs", async (req, res) => {
  let hub = { role: "off" };
  try { hub = readHubConfig(PRINT_HUB_JSON); } catch { /* broken config: clear this computer's queue */ }
  if (hub.role === "kiosk") {
    // This booth prints on the print hub: its own queue is empty, the prints wait on the hub.
    try {
      const reply = await clearHubQueues({ hub });
      hubStatusCacheTime = 0;
      console.log(`[print] Antrean pusat print dibersihkan dari booth: ${reply.cancelled} cetakan`);
      return res.json({ success: true, viaHub: true, ...reply });
    } catch (err) {
      return res.status(502).json({ success: false, viaHub: true, error: err.message });
    }
  }
  if (!IS_WINDOWS) {
    try {
      await cupsCancelAllJobs();
      printerStatusCacheTime = 0;
      return res.json({ success: true, message: "Antrean cetak berhasil dibersihkan" });
    } catch (err) {
      printerStatusCacheTime = 0;
      return res.status(500).json({ success: false, error: err.message });
    }
  }
  const psScript = `Get-CimInstance Win32_PrintJob | Remove-CimInstance`;
  const b64 = Buffer.from(psScript, "utf16le").toString("base64");
  exec(`powershell -NoProfile -EncodedCommand ${b64}`, { windowsHide: true }, (err) => {
    printerStatusCacheTime = 0;
    if (err) return res.status(500).json({ success: false, error: err.message });
    res.json({ success: true, message: "Antrean cetak berhasil dibersihkan" });
  });
});

// Cancel what is still queued on ONE printer (all, or chosen jobs). Staff first stop the paper
// physically (close the tray or switch the printer off), then cancel the rest here.
async function cancelLocalJobs(body) {
  printerStatusCacheTime = 0;
  const status = await getDetailedPrinterStatus();
  const request = normalizeCancelRequest(body, status.printers.map((p) => p.name));
  if (request.error) return { status: 400, body: { success: false, error: request.error } };
  const unprinted = unprintedEntries(printLog.list({ status: "submitted", limit: 500 }), status.printers, request);
  let result;
  if (IS_WINDOWS) {
    const b64 = Buffer.from(windowsCancelScript(request.printerName, request.jobIds), "utf16le").toString("base64");
    const stdout = await new Promise((resolve, reject) => {
      execFile("powershell.exe", ["-NoProfile", "-NonInteractive", "-EncodedCommand", b64], { windowsHide: true, timeout: 20000 }, (err, out, errOut) => {
        if (err) return reject(new Error(cleanPowerShellError(errOut) || err.message));
        resolve(String(out || ""));
      });
    });
    result = JSON.parse(stdout.trim() || "{}");
  } else {
    result = await cupsCancelJobs(request.printerName, request.jobIds);
  }
  printerStatusCacheTime = 0;
  // Sheets are counted when a print is sent: the ones that never left the tray go back into the count.
  if (Number(result.cancelled) > 0 && !Number(result.failed)) {
    for (const e of unprinted) {
      const profile = findPrinterProfile(e.productType);
      if (profile) paperStock.giveBack(profile.id, e.copies ?? profile.copies ?? 1, e.at);
      printLog.update(e.id, { paperReturned: true });
    }
  }
  const summary = { printerName: request.printerName, cancelled: Number(result.cancelled) || 0, failed: Number(result.failed) || 0, remaining: Number(result.remaining) || 0 };
  console.log(`[print] Antrean "${summary.printerName}" dibatalkan: ${summary.cancelled} cetakan${summary.failed ? `, ${summary.failed} gagal` : ""}${body?.kiosk ? ` (diminta ${String(body.kiosk).slice(0, 40)})` : ""}`);
  return { status: 200, body: { success: true, ...summary, message: cancelMessage(summary) } };
}

app.post("/api/printers/cancel-jobs", async (req, res) => {
  try {
    const hub = readHubConfig(PRINT_HUB_JSON);
    if (hub.role === "kiosk") {
      // This booth prints on the print hub: the queue to cancel is there.
      const reply = await cancelHubJobs({ hub, printerName: req.body?.printerName, jobIds: req.body?.jobIds });
      hubStatusCacheTime = 0;
      return res.json({ ...reply, viaHub: true });
    }
    const { status, body } = await cancelLocalJobs(req.body);
    res.status(status).json(body);
  } catch (err) {
    console.error("[print] Gagal membatalkan antrean:", err.message);
    res.status(500).json({ success: false, error: err.message });
  }
});

app.post("/api/print-hub/cancel-jobs", (req, res, next) => requireHubToken(req, res, next), async (req, res) => {
  try {
    const { status, body } = await cancelLocalJobs(req.body);
    res.status(status).json(body);
  } catch (err) {
    console.error("[print-hub] Gagal membatalkan antrean:", err.message);
    res.status(500).json({ success: false, error: err.message });
  }
});

// ── Session Sales & Shift Endpoints ──────────────────────
app.get("/api/sessions", (req, res) => {
  // Staff (Kasir) see today's transactions only; history and other days are for the owner.
  const staff = req.adminRole === STAFF;
  const { date, all } = staff ? {} : req.query;
  const allSessions = readSessions();
  const now = new Date();
  const todayStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  const targetDate = date ? date.toString() : todayStr;

  const filteredSessions = all === "true" 
    ? allSessions 
    : allSessions.filter((s) => s.date === targetDate);

  const allAvailableDates = staff ? [todayStr] : Array.from(new Set(allSessions.map((s) => s.date))).sort().reverse();

  res.json({
    success: true,
    date: targetDate,
    summary: summarizeSessions(filteredSessions),
    sessions: takesPayments() ? withKeepsakes(webBooking.withBills(filteredSessions)) : filteredSessions,
    allAvailableDates,
  });
});

// ── Period reports & Excel export (admin) ─────────────────────────────
// Excel splits CSV columns on the PC's regional list separator (";" in Indonesian settings).
let csvDelimiter = ";";
execFile("powershell.exe", ["-NoProfile", "-Command", "(Get-Culture).TextInfo.ListSeparator"], { windowsHide: true, timeout: 15000 }, (error, stdout) => {
  const separator = String(stdout || "").trim();
  if (!error && (separator === "," || separator === ";")) csvDelimiter = separator;
});

app.get("/api/reports", (req, res) => {
  try {
    const { sessions, ...report } = buildReport(readSessions(), req.query.from, req.query.to);
    res.json({ success: true, ...report, sessionCount: sessions.length });
  } catch (err) {
    res.status(400).json({ success: false, error: err.message });
  }
});

app.get("/api/reports/export", (req, res) => {
  try {
    const report = buildReport(readSessions(), req.query.from, req.query.to);
    const daily = req.query.kind === "daily";
    const csv = daily ? dailyCsv(report, csvDelimiter) : transactionsCsv(report, csvDelimiter);
    const name = `laporan-${daily ? "harian" : "transaksi"}-${report.from}_sd_${report.to}.csv`;
    res.set({ "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${name}"` }).send(csv);
  } catch (err) {
    res.status(400).json({ success: false, error: err.message });
  }
});

app.post("/api/sessions", (req, res) => {
  const sessionData = req.body;
  if (!sessionData) return res.status(400).json({ error: "Missing session data" });
  const allSessions = readSessions();
  const existing = sessionData.id && allSessions.find((s) => s.id === sessionData.id);
  if (existing) return res.json({ success: true, session: existing });
  if (!sessionData.customerName || !Number.isFinite(sessionData.totalPrice) || sessionData.totalPrice < 0) {
    return res.status(400).json({ success: false, error: "Data transaksi tidak valid." });
  }
  const now = new Date();
  const dateStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  const hours = now.getHours().toString().padStart(2, "0");
  const minutes = now.getMinutes().toString().padStart(2, "0");

  const newEntry = {
    id: sessionData.id || `SES-${Date.now()}`,
    timestamp: sessionData.timestamp || now.toISOString(),
    date: sessionData.date || dateStr,
    time: sessionData.time || `${hours}.${minutes}`,
    ...sessionData,
  };
  allSessions.unshift(newEntry);
  writeSessions(allSessions);
  res.json({ success: true, session: newEntry });
});

app.delete("/api/sessions/:id", (req, res) => {
  const { id } = req.params;
  const allSessions = readSessions();
  const filtered = allSessions.filter((s) => s.id !== id);
  writeSessions(filtered);
  res.json({ success: true, message: "Sesi berhasil dihapus" });
});

app.delete("/api/printers/:id", (req, res) => {
  const { id } = req.params;
  const data = readPrinters();
  const idx = data.profiles.findIndex((p) => p.id === id);
  if (idx === -1) return res.status(404).json({ error: "Printer profile not found" });
  data.profiles.splice(idx, 1);
  writePrinters(data);
  res.json({ success: true });
});

// ─── KIOSK THEME CONFIG API ──────────────────────────────────────
const KIOSK_THEME_JSON = path.join(DATA_ROOT, "public/kiosk-theme.json");

const DEFAULT_KIOSK_THEME = {
  presetId: "neo-brutalism",
  name: "Neo-Brutalism (Pop Studio)",
  backgroundColor: "#f3f4f6",
  cardBackgroundColor: "#ffffff",
  primaryColor: "#000000",
  primaryTextColor: "#ffffff",
  textColor: "#171717",
  accentColor: "#fde047",
  borderColor: "#000000",
  borderRadius: "lg",
  borderWidth: "thick",
  shadowStyle: "none",
  fontFamily: "space-grotesk",
  studioName: "NAMA STUDIO",
  homeHeadline: "Kamu Habis Fotoan Dimana?",
  homeSubheadline: "Pilih studio untuk mulai sesi foto kamu",
  logoUrl: "",
  enableBonusTutorial: true,
  enableAddonsStep: true,
  enableStoryQuestion: true,
  freeEventMode: false,
  kioskPayments: true,
  cashTill: true,
  enableHomeAddonsShortcut: true,
  enableHomePasFotoShortcut: true,
};

function readKioskTheme() {
  if (!fs.existsSync(KIOSK_THEME_JSON)) {
    return DEFAULT_KIOSK_THEME;
  }
  try {
    return { ...DEFAULT_KIOSK_THEME, ...JSON.parse(fs.readFileSync(KIOSK_THEME_JSON, "utf-8")) };
  } catch {
    return DEFAULT_KIOSK_THEME;
  }
}

function writeKioskTheme(data) {
  fs.writeFileSync(KIOSK_THEME_JSON, JSON.stringify(data, null, 2), "utf-8");
}

// The theme THIS computer shows: the base theme with its branch's own part on top (backend/branchTheme.js).
function effectiveKioskTheme() {
  const branch = activeBranch();
  const { theme, groups } = applyBranchTheme(readKioskTheme(), branch?.id || null);
  return { theme, branchTheme: groups.length ? { id: branch.id, name: branch.name, groups } : null };
}

// Customer screens and the admin get this computer's theme; ?base=1 is the whole document.
app.get("/api/kiosk-theme", (req, res) => {
  if (req.query.base === "1") return res.json(readKioskTheme());
  const { theme, branchTheme } = effectiveKioskTheme();
  res.json({ ...theme, branchTheme });
});

const saveKioskThemeHandler = (req, res) => {
  try {
    // On a branch with its own theme (owner panel), its part of the save stays with the branch.
    const updated = splitThemeSave(readKioskTheme(), req.body, activeBranch()?.id || null);
    writeKioskTheme(updated);
    try { updateOnboarding(ONBOARDING_JSON, { themeSavedAt: true }); } catch {} // "Langkah awal": tema dipilih
    const { theme, branchTheme } = effectiveKioskTheme();
    res.json({ success: true, theme: { ...theme, branchTheme } });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

app.put("/api/kiosk-theme", saveKioskThemeHandler);
app.post("/api/kiosk-theme", saveKioskThemeHandler);

app.post("/api/kiosk-theme/reset", (req, res) => {
  // Back to the default look, but keep the studio's own name and logo (Identitas Studio).
  const branding = readBranding();
  // Each branch's own theme (owner panel) stays.
  const { branchThemes } = readKioskTheme();
  const theme = { ...DEFAULT_KIOSK_THEME, studioName: branding.studioName || DEFAULT_KIOSK_THEME.studioName, logoUrl: branding.logoUrl || "",
    ...(branchThemes ? { branchThemes } : {}) };
  writeKioskTheme(theme);
  const effective = effectiveKioskTheme();
  res.json({ success: true, theme: { ...effective.theme, branchTheme: effective.branchTheme } });
});

// ─── PRICING CONFIG API ──────────────────────────────────────────
const PRICING_JSON = path.join(SESSIONS_DIR, "pricing.json");

const DEFAULT_PRICING = {
  currency: "IDR",
  currencySymbol: "Rp",
  session: {
    basePrice: 50000,
    includedPeople: 2,
    extraPersonPrice: 15000,
    softcopyCharge: 25000,
  },
  prints: {
    print4rPrice: 10000,
    printA4Price: 20000,
  },
  keychains: [
    { id: "kotak-plastik", name: "Kotak Plastik", subtitle: "Full Foto", price: 15000, enabled: true, image: "/addons/keychain-kotak-plastik.png" },
    { id: "kotak-metal", name: "Kotak Metal", subtitle: "Full Foto", price: 30000, enabled: true, image: "/addons/keychain-kotak-metal.png" },
    { id: "oval-metal", name: "Oval Metal", subtitle: "Full Foto", price: 30000, enabled: true, image: "/addons/keychain-oval-metal.png" },
    { id: "love-metal", name: "Love Metal", subtitle: "Full Foto", price: 30000, enabled: true, image: "/addons/keychain-love-metal.png" },
  ],
  idCards: [
    { id: "portrait-full", name: "ID Card Portrait", subtitle: "Full Foto", price: 35000, enabled: true, image: "/addons/idcard-portrait-full.png", orientation: "portrait" },
    { id: "landscape-full", name: "ID Card Landscape", subtitle: "Full Foto", price: 35000, enabled: true, image: "/addons/idcard-landscape-full.png", orientation: "landscape" },
    { id: "landscape-blue", name: "ID Card Landscape", subtitle: "Design Biru", price: 35000, enabled: true, image: "/addons/idcard-blue.png", orientation: "landscape" },
    { id: "landscape-red", name: "ID Card Landscape", subtitle: "Design Merah", price: 35000, enabled: true, image: "/addons/idcard-red.png", orientation: "landscape" },
  ],
  addons: [
    { id: "4r-print", title: "Cetak Foto 4R", price: 10000, enabled: true, description: "Cetak foto ukuran 4R dengan hasil tajam, warna akurat, dan kertas premium.", image: "/addons/cetak4r.mp4", path: "/people-count" },
    { id: "10r-print", title: "Cetak Foto A4", price: 20000, enabled: true, description: "Cetak foto ukuran A4 (10R) dengan kualitas tinggi.", image: "/addons/cetaka4.mp4", path: "/people-count" },
    { id: "keychain", title: "Gantungan Kunci", price: 15000, enabled: true, description: "Ubah foto favoritmu jadi gantungan kunci unik dan lucu.", image: "/addons/keychain.mp4", path: "/keychain" },
    { id: "id-card", title: "ID Card", price: 35000, enabled: true, description: "Cetak foto menjadi ID card custom dengan desain menarik.", image: "/addons/idcard.mp4", path: "/id-card" },
    { id: "bingkai-4r", title: "Bingkai 4R", price: 25000, enabled: true, description: "Percantik foto 4R dengan bingkai estetik siap pajang.", image: "/addons/bingkai4r.mp4", path: "/bingkai4r" },
    { id: "bingkai-a4", title: "Bingkai A4", price: 40000, enabled: true, description: "Bingkai elegan untuk foto A4, cocok untuk dekorasi.", image: "/addons/bingkaia4.mp4", path: "/bingkaiA4" },
    { id: "flower-hotwheels", title: "Flower Hotwheels", price: 45000, enabled: true, description: "Dekorasi unik dengan bunga / miniatur, cocok untuk hadiah spesial.", image: "/addons/hotwheel.mp4", path: "/flower-hotwheels" },
    { id: "cetak-bingkai3d-10r", title: "Cetak Bingkai 3D 10R", price: 90000, enabled: true, description: "Foto 10R dengan efek bingkai 3D premium.", image: "/addons/bingkai3d.mp4", path: "/cetak-bingkai3d-10r" },
    { id: "boneka-tabung", title: "Boneka Tabung", price: 60000, enabled: true, description: "Boneka custom dengan foto pilihan, cocok untuk kado.", image: "/addons/boneka.mp4", path: "/boneka-tabung" },
    { id: "puzzle-foto", title: "Puzzle Foto", price: 90000, enabled: true, isPreorder: true, description: "Foto jadi puzzle seru, cocok untuk hadiah unik (PO).", image: "/addons/puzzel.mp4", path: "/puzzle-foto" },
    { id: "photo-calender", title: "Photo Calender", price: 90000, enabled: true, isPreorder: false, description: "Photo Calender custom dengan foto pilihan.", image: "/addons/kalender.mp4", path: "/photo-calender" },
    { id: "cermin-foto-3d", title: "Cermin Foto 3D", price: 70000, enabled: true, description: "Cermin custom dengan efek foto 3D yang estetik.", image: "/addons/cerminfoto.mp4", path: "/cermin-foto-3d" },
  ],
};

function readPricing() {
  const start = isStarter(DATA_ROOT) ? starterPricing(DEFAULT_PRICING) : DEFAULT_PRICING;
  if (!fs.existsSync(PRICING_JSON)) return start;
  try {
    return { ...start, ...JSON.parse(fs.readFileSync(PRICING_JSON, "utf-8")) };
  } catch {
    return start;
  }
}

function writePricing(data) {
  try {
    if (!fs.existsSync(SESSIONS_DIR)) fs.mkdirSync(SESSIONS_DIR, { recursive: true });
    fs.writeFileSync(PRICING_JSON, JSON.stringify(data, null, 2), "utf-8");
  } catch (err) {
    console.error("[Pricing] Gagal simpan pricing.json:", err);
  }
}

// Prices this computer charges: the base list with its branch's prices on top (backend/pricing.js).
function branchPricing() {
  return applyBranchPrices(readPricing(), activeBranch()?.id || null);
}

// Customer screens, cashier and receipts get this computer's branch prices. Admin → Harga & Paket
// edits the whole document (base prices + branchPrices) with ?base=1.
app.get("/api/pricing", (req, res) => {
  if (req.query.base === "1") return res.json(readPricing());
  const branch = activeBranch();
  const pricing = branchPricing();
  res.json({ ...pricing, activeBranch: branch ? { id: branch.id, name: branch.name } : null, addonMedia: addonPanel.urls(), needsPrices: needsPrices(pricing) });
});

const savePricingHandler = (req, res) => {
  let updated;
  try {
    // These three only describe a GET answer; they are never stored.
    const { activeBranch: _ignored, addonMedia: _media, needsPrices: _needs, ...body } = req.body || {};
    updated = withCleanBranchPrices({ ...readPricing(), ...body }, { strict: true });
    updated.session = cleanStudioRates(updated.session, { strict: true });
    updated = keepBookingPrices(updated, readPricing());
  } catch (err) {
    return res.status(400).json({ success: false, error: err.message });
  }
  try {
    writePricing(updated);
    res.json({ success: true, pricing: updated });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

app.put("/api/pricing", savePricingHandler);
app.post("/api/pricing", savePricingHandler);

app.post("/api/pricing/reset", (req, res) => {
  const pricing = keepBookingPrices(resetFor(DEFAULT_PRICING, readPricing()), readPricing());
  writePricing(pricing);
  res.json({ success: true, pricing });
});

// ── STUDIO BRANDING & WHITELABEL API ──────────────────────────
const BRANDING_JSON = path.join(DATA_ROOT, "data/branding.json");

const DEFAULT_BRANDING = {
  studioName: "NAMA STUDIO",
  tagline: "Self-Service Photobooth Station",
  logoUrl: "",
  logoDarkUrl: "",
  address: "",
  phone: "",
  instagram: "",
  tiktok: "",
  website: "",
  reviewUrl: "", // Google review link: QR on the bonus screen, invitation after a session (a branch may set its own)
  reviewInvite: { screen: false, message: false, text: "" }, // backend/reviewInvite.js
  receipt: {
    headerTitle: "NAMA STUDIO",
    headerSub: "Self-Service Photobooth Station",
    addressLine1: "",
    addressLine2: "",
    phoneContact: "",
    footerNote: "Terima kasih telah berfoto bersama kami!",
    socialNote: "",
  },
  whatsapp: {
    headerGreeting: "Halo Kakak {customerName}",
    introText: "Berikut kami kirimkan link Google Drive softcopy foto hari ini, silahkan dicek ya kak.",
    instagramTag: "",
    footerDisclaimer:
      "Mohon segera disimpan dikarenakan link akan expired dalam waktu 7 hari. Terima kasih kak, ditunggu kedatangannya yang selanjutnya!",
    expiryDays: 7,
  },
  watermark: {
    enabled: false,
    text: "",
    position: "bottom-right",
    opacity: 0.6,
  },
};

function readBranding() {
  if (!fs.existsSync(BRANDING_JSON)) {
    return DEFAULT_BRANDING;
  }
  try {
    const raw = JSON.parse(fs.readFileSync(BRANDING_JSON, "utf-8"));
    return {
      ...DEFAULT_BRANDING,
      ...raw,
      receipt: { ...DEFAULT_BRANDING.receipt, ...(raw.receipt || {}) },
      whatsapp: { ...DEFAULT_BRANDING.whatsapp, ...(raw.whatsapp || {}) },
      watermark: { ...DEFAULT_BRANDING.watermark, ...(raw.watermark || {}) },
    };
  } catch {
    return DEFAULT_BRANDING;
  }
}

function writeBranding(data) {
  try {
    const dir = path.dirname(BRANDING_JSON);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(BRANDING_JSON, JSON.stringify(data, null, 2), "utf-8");

    // Also sync studioName & logoUrl to public/kiosk-theme.json if changed
    try {
      if (fs.existsSync(KIOSK_THEME_JSON)) {
        const themeData = JSON.parse(fs.readFileSync(KIOSK_THEME_JSON, "utf-8"));
        let themeChanged = false;
        if (data.studioName && themeData.studioName !== data.studioName) {
          themeData.studioName = data.studioName;
          themeChanged = true;
        }
        if (data.logoUrl !== undefined && themeData.logoUrl !== data.logoUrl) {
          themeData.logoUrl = data.logoUrl;
          themeChanged = true;
        }
        if (themeChanged) {
          fs.writeFileSync(KIOSK_THEME_JSON, JSON.stringify(themeData, null, 2), "utf-8");
        }
      }
    } catch (e) {
      console.warn("[Branding] Gagal sinkronisasi ke kiosk-theme.json:", e.message);
    }
  } catch (err) {
    console.error("[Branding] Gagal simpan branding.json:", err);
  }
}

app.get("/api/branding", (req, res) => {
  res.json(readBranding());
});

const saveBrandingHandler = (req, res) => {
  try {
    const current = readBranding();
    if ("reviewUrl" in (req.body || {})) {
      try {
        req.body.reviewUrl = normalizeReviewUrl(req.body.reviewUrl);
      } catch (err) {
        return res.status(400).json({ success: false, error: err.message });
      }
    }
    const updated = {
      ...current,
      ...req.body,
      receipt: { ...current.receipt, ...(req.body.receipt || {}) },
      whatsapp: { ...current.whatsapp, ...(req.body.whatsapp || {}) },
      watermark: { ...current.watermark, ...(req.body.watermark || {}) },
      reviewInvite: normalizeReviewInvite(req.body.reviewInvite ?? current.reviewInvite),
      lastUpdated: new Date().toISOString(),
    };
    writeBranding(updated);
    res.json({ success: true, branding: updated });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

app.put("/api/branding", saveBrandingHandler);
app.post("/api/branding", saveBrandingHandler);

app.post("/api/branding/reset", (req, res) => {
  writeBranding(DEFAULT_BRANDING);
  res.json({ success: true, branding: DEFAULT_BRANDING });
});

// Logo upload endpoint for branding
const brandingStorage = multer.diskStorage({
  destination: (req, file, cb) => {
    const dir = path.join(DATA_ROOT, "public/img/branding");
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    cb(null, dir);
  },
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase() || ".png";
    const filename = "logo-" + Date.now() + ext;
    cb(null, filename);
  },
});
const uploadBrandingLogo = multer({ storage: brandingStorage });

app.post("/api/branding/logo", uploadBrandingLogo.single("logo"), (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: "File logo tidak ditemukan" });
    }
    const publicUrl = "/img/branding/" + req.file.filename;
    const branding = readBranding();
    const isDark = req.query.type === "dark";
    if (isDark) {
      branding.logoDarkUrl = publicUrl;
    } else {
      branding.logoUrl = publicUrl;
    }
    writeBranding(branding);
    res.json({ success: true, url: publicUrl, branding });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});


// ─────────────────────────────────────────────────────────────

// ─────────────────────────────────────────────────────────────
// POCIP RENTAL LICENSE SYSTEM (B2B Offline Cryptographic Verification)
// ─────────────────────────────────────────────────────────────
const LICENSE_FILE = path.join(DATA_ROOT, "data/license.json");
// Licenses are signed by the notification server; this computer only holds the public key.
const VENDOR_SUPPORT_PHONE = process.env.POCIP_VENDOR_PHONE || process.env.IGNOS_VENDOR_PHONE || "6281234567890";

function readLicenseRecord() {
  try {
    if (fs.existsSync(LICENSE_FILE)) {
      const raw = fs.readFileSync(LICENSE_FILE, "utf-8");
      return JSON.parse(raw);
    }
  } catch (err) {
    console.error("Error reading license.json:", err.message);
  }
  return null;
}

function writeLicenseRecord(record) {
  try {
    const dir = path.dirname(LICENSE_FILE);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(LICENSE_FILE, JSON.stringify(record, null, 2), "utf-8");
  } catch (err) {
    console.error("Error writing license.json:", err.message);
  }
}

function verifyLicenseKey(keyStr) {
  return verifyLicenseKeyWith(keyStr, LICENSE_PUBLIC_KEY);
}

/** Expiry (ms) of this computer's valid license, or null. */
function currentLicenseExp() {
  return installedLicenseExp(readLicenseRecord(), LICENSE_PUBLIC_KEY);
}

/**
 * Automatic renewal: install a key offered by the notification server or the print hub
 * when it is valid and ends later than the installed one. Returns true when installed.
 */
function adoptOfferedLicense(key, source) {
  if (!key) return false;
  const record = chooseNewerLicense({ current: readLicenseRecord(), offeredKey: key, publicKey: LICENSE_PUBLIC_KEY, source });
  if (!record) return false;
  writeLicenseRecord(record);
  console.log(`[license] Lisensi diperpanjang otomatis dari ${source}: berlaku sampai ${new Date(record.expiresAt).toLocaleDateString("id-ID")}.`);
  return true;
}

/** Hub side: this computer's key for a kiosk whose license ends earlier. */
function licenseOfferFor(kioskExp) {
  const mine = currentLicenseExp();
  if (!mine || mine <= Date.now() || mine <= (Number(kioskExp) || 0) + 1000) return null;
  return readLicenseRecord().licenseKey;
}

function calculateLicenseStatus() {
  const record = readLicenseRecord();
  const now = Date.now();
  const hostname = os.hostname();
  const platform = os.platform();

  if (!record || !record.licenseKey) {
    return {
      isValid: false,
      isExpired: true,
      isClockTampered: false,
      status: "unregistered",
      clientName: "Belum Terdaftar",
      plan: "Tanpa Lisensi Aktif",
      daysLeft: 0,
      hoursLeft: 0,
      machineInfo: { hostname, platform },
      supportContact: {
        name: "Vendor Pocip",
        phone: VENDOR_SUPPORT_PHONE,
        whatsappUrl: "https://wa.me/" + VENDOR_SUPPORT_PHONE + "?text=" + encodeURIComponent("Halo Vendor Pocip, saya ingin aktivasi lisensi software studio."),
      },
      lastVerifiedAt: now,
    };
  }

  const verification = verifyLicenseKey(record.licenseKey);
  if (!verification.valid) {
    return {
      isValid: false,
      isExpired: true,
      isClockTampered: false,
      status: "unregistered",
      clientName: record.clientName || "Tidak Diketahui",
      plan: "Lisensi Rusak / Tidak Sah",
      daysLeft: 0,
      hoursLeft: 0,
      machineInfo: { hostname, platform },
      supportContact: {
        name: "Vendor Pocip",
        phone: VENDOR_SUPPORT_PHONE,
        whatsappUrl: "https://wa.me/" + VENDOR_SUPPORT_PHONE + "?text=" + encodeURIComponent("Halo Vendor Pocip, lisensi studio kami tidak sah."),
      },
      lastVerifiedAt: now,
    };
  }

  const { payload } = verification;
  const lastVerified = record.lastVerifiedAt || 0;

  // Anti-rollback jam Windows: toleransi 5 menit untuk sinkronisasi NTP
  let isClockTampered = false;
  if (lastVerified > 0 && now < lastVerified - (5 * 60 * 1000)) {
    isClockTampered = true;
  }

  const expTime = payload.exp;
  const isLifetime = payload.lifetime === true; // exp is year 9999; show "Selamanya" instead
  const diffMs = expTime - now;
  const daysLeft = Math.max(0, Math.floor(diffMs / (24 * 60 * 60 * 1000)));
  const hoursLeft = Math.max(0, Math.floor(diffMs / (60 * 60 * 1000)));
  const isExpired = diffMs <= 0 || isClockTampered;

  let status = "active";
  if (isClockTampered) {
    status = "clock_tampered";
  } else if (isExpired) {
    status = "expired";
  } else if (daysLeft <= 3) {
    status = "warning_expiring_soon";
  }

  // Perbarui lastVerifiedAt jika jam bergerak maju normal
  if (!isClockTampered && now > lastVerified) {
    record.lastVerifiedAt = now;
    writeLicenseRecord(record);
  }

  return {
    isValid: !isExpired && !isClockTampered,
    isExpired,
    isClockTampered,
    status,
    clientName: payload.client,
    plan: payload.plan || "Paket Sewa",
    activatedAt: record.activatedAt,
    expiresAt: new Date(expTime).toISOString(),
    isLifetime,
    daysLeft,
    hoursLeft,
    machineInfo: { hostname, platform },
    supportContact: {
      name: "Vendor Pocip",
      phone: VENDOR_SUPPORT_PHONE,
      whatsappUrl: "https://wa.me/" + VENDOR_SUPPORT_PHONE + "?text=" + encodeURIComponent("Halo Vendor Pocip, saya dari *" + payload.client + "* ingin perpanjang lisensi sewa software."),
    },
    lastVerifiedAt: record.lastVerifiedAt || now,
  };
}

// GET /api/license/status
app.get("/api/license/status", (req, res) => {
  try {
    const status = calculateLicenseStatus();
    res.json(status);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/license/activate
app.post("/api/license/activate", (req, res) => {
  try {
    const { licenseKey } = req.body;
    if (!licenseKey) {
      return res.status(400).json({ success: false, message: "Kode lisensi wajib diisi." });
    }

    const verification = verifyLicenseKey(licenseKey);
    if (!verification.valid) {
      return res.status(400).json({ success: false, message: verification.error });
    }

    const { payload } = verification;
    const now = Date.now();

    if (now >= payload.exp) {
      return res.status(400).json({
        success: false,
        message: "Kode lisensi ini sudah kedaluwarsa sejak " + new Date(payload.exp).toLocaleDateString("id-ID"),
      });
    }

    const newRecord = {
      licenseKey: licenseKey.trim(),
      clientName: payload.client,
      plan: payload.plan || "Paket Sewa Studio",
      activatedAt: new Date(now).toISOString(),
      expiresAt: new Date(payload.exp).toISOString(),
      lastVerifiedAt: now,
      notes: payload.notes || "Aktivasi manual via Admin Portal",
    };

    writeLicenseRecord(newRecord);
    const updatedStatus = calculateLicenseStatus();

    res.json({
      success: true,
      message: "Lisensi berhasil diaktifkan untuk " + payload.client + (payload.lifetime ? "! Berlaku selamanya (Lifetime)." : "! Berlaku hingga " + new Date(payload.exp).toLocaleDateString("id-ID") + "."),
      status: updatedStatus,
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// ─────────────────────────────────────────────────────────────
// Versi & update aplikasi desktop (owner only; backend/appUpdate.js ↔ electron/main.cjs)
// ─────────────────────────────────────────────────────────────
const IS_DESKTOP = process.env.POCIP_DESKTOP === "1";
const APP_VERSION = (() => {
  try { return JSON.parse(fs.readFileSync(path.join(APP_DIR, "package.json"), "utf8")).version || null; } catch { return null; }
})();

app.get("/api/app-update", (req, res) => {
  res.json(readAppUpdateStatus({ desktop: IS_DESKTOP, appVersion: APP_VERSION }));
});

for (const action of APP_UPDATE_ACTIONS) {
  app.post(`/api/app-update/${action}`, (req, res) => {
    const status = readAppUpdateStatus({ desktop: IS_DESKTOP, appVersion: APP_VERSION });
    if (!status.shellReady || !status.updatesOn) {
      return res.status(409).json({ success: false, error: "Update otomatis hanya ada di aplikasi Pocip Kiosk versi installer terbaru." });
    }
    if (action === "apply" && !status.pending) {
      return res.status(409).json({ success: false, error: "Belum ada update yang siap dipasang." });
    }
    try {
      requestAppUpdate(action);
      res.json({ success: true });
    } catch (err) {
      res.status(500).json({ success: false, error: err.message });
    }
  });
}

// ─────────────────────────────────────────────────────────────
// IGNOS ADMIN PIN SECURITY SYSTEM (Kiosk Protection & Access Guard)
// ─────────────────────────────────────────────────────────────
const SECURITY_FILE = path.join(DATA_ROOT, "data/security.json");
const PIN_SALT = process.env.IGNOS_PIN_SALT || "IGNOS_PIN_SALT_2026";
const MASTER_RECOVERY_KEY = process.env.IGNOS_MASTER_KEY || "";

let pinFailedAttempts = 0;
let pinLockoutUntil = 0;

function hashPin(pin) {
  return crypto.createHmac("sha256", PIN_SALT).update(String(pin).trim()).digest("hex");
}

function readSecurityRecord() {
  try {
    if (fs.existsSync(SECURITY_FILE)) {
      const raw = fs.readFileSync(SECURITY_FILE, "utf-8");
      return JSON.parse(raw);
    }
  } catch (err) {
    throw new Error("Data PIN tidak dapat dibaca. Hubungi operator: " + err.message);
  }
  return {
    pinHash: hashPin("1234"),
    isDefaultPin: true,
    updatedAt: new Date().toISOString(),
  };
}

function writeSecurityRecord(record) {
  try {
    const dir = path.dirname(SECURITY_FILE);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(SECURITY_FILE, JSON.stringify(record, null, 2), "utf-8");
  } catch (err) {
    throw err;
  }
}

app.get("/api/security/session", (req, res) => res.json({ authenticated: true, role: req.adminRole || OWNER }));
app.post("/api/security/logout", (req, res) => {
  adminSessions.revoke(req, res);
  res.json({ success: true });
});

// GET /api/security/pin-status
app.get("/api/security/pin-status", (req, res) => {
  try {
    const record = readSecurityRecord();
    const now = Date.now();
    const isLockedOut = now < pinLockoutUntil;
    const remainingSeconds = isLockedOut ? Math.ceil((pinLockoutUntil - now) / 1000) : 0;
    
    res.json({
      hasPin: Boolean(record.pinHash),
      isDefaultPin: Boolean(record.isDefaultPin),
      isLockedOut,
      lockoutRemainingSeconds: remainingSeconds,
      updatedAt: record.updatedAt,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── Tagihan sesi: booking web, sisa bayar, dan nota (backend/webBooking.js) ──
app.get("/api/web-bookings", async (req, res) => {
  const online = req.query.fresh === "1" ? await webBooking.refresh() : undefined;
  const { bookings, ...list } = webBooking.list();
  const places = bookings.length ? await placesOfBookings() : new Map();
  res.json({ success: true, connected: webBooking.connected(), online, ...list, bookings: bookings.map((b) => (places.has(b.id) ? { ...b, at: places.get(b.id) } : b)) });
});

/** A session of this kiosk that can still be paid here, or null. */
function billSession(id) {
  const s = readSessions().find((x) => x.id === id);
  return s && s.source === "kiosk" && Date.now() - Date.parse(s.timestamp) < 36 * 3600 * 1000 ? s : null;
}
/** What this kiosk knows is still unpaid of a finished session; 0 when it was settled in the web, or payments are not taken here. */
function unpaidHere(s) {
  if (!takesPayments() || s.payment || (webBooking.connected() && s.booking && !webBooking.isOpen(s.booking.id))) return 0;
  return sessionBill(s).due;
}
function billAnswer(s) {
  const first = s.extraOf ? firstSession(readSessions(), s.extraOf) : null;
  const due = first ? unpaidHere(first) : 0;
  return { success: true, connected: webBooking.connected(), payHere: takesPayments(), bill: sessionBill(s), payment: publicPayment(s.payment), member: s.member || null, keepsake: keepsakeOf(s),
    ...(due ? { first: { id: first.id, time: first.time, name: nameOf(first), due } } : {}) };
}
const noBill = (res) => res.status(404).json({ success: false, error: "Sesi tidak ditemukan." });
/** Admin and staff sessions may take money; the customer screen needs the ticket a staff PIN gave. */
const mayTakeMoney = (req, id) => Boolean(req.adminRole) || payTickets.valid(req.body?.ticket, id);
const askPin = (res) => res.status(403).json({ success: false, needPin: true, error: "Masukkan PIN staf dulu." });

app.get("/api/session-bill/:id", async (req, res) => {
  const s = billSession(req.params.id);
  // The last page opens this first: a booking has a card without asking for a number.
  if (!s) return noBill(res);
  // `quick`: that page looks every few seconds whether the cashier took the money; nothing is asked of the web.
  const answer = billAnswer(s.member || req.query.quick || webBooking.offline() ? s : await refreshMember(s));
  res.json(answer.member?.state === "ask" ? { ...answer, member: null } : answer); // whom it looks like is for staff only
});

// Staff: "Sepertinya ini Dewi?", or the code on the customer's card.
app.post("/api/session-bill/:id/member", async (req, res) => {
  const s = billSession(req.params.id);
  if (!s) return noBill(res);
  if (!mayTakeMoney(req, s.id)) return askPin(res);
  if (s.payment) return res.status(409).json({ success: false, error: "Sesi ini sudah dibayar." });
  const code = String(req.body?.code || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (!req.body?.new && code.length !== 8) return res.status(400).json({ success: false, error: "Kode member terdiri dari 8 huruf dan angka." });
  try {
    const before = s.member?.state;
    const latest = await refreshMember(s, req.body?.new ? { new: true } : { code });
    if (before === latest.member?.state && latest.member?.code !== code) return res.status(503).json({ success: false, error: "Web booking belum bisa dihubungi. Coba lagi." });
    res.json(billAnswer(billSession(s.id)));
  } catch (err) { res.status(400).json({ success: false, error: err.message }); }
});

// Staff opens the bill: the booking is read again first, so the amount asked is the amount still due.
app.post("/api/session-bill/:id/open", async (req, res) => {
  let s = billSession(req.params.id);
  if (!s) return noBill(res);
  if (!req.adminRole) {
    const { role, status, ...problem } = checkPin(req.body?.pin);
    // 403, not 401: the customer screen has no admin session that could have ended.
    if (!role) return res.status(status === 401 ? 403 : status).json({ ...problem, error: problem.message });
  }
  const web = webBooking.connected();
  const online = !web || await webBooking.refresh(); // without a web there is nothing to be out of date
  s = billSession(s.id); // the web may have cancelled its receipt
  let blocked = null;
  if (web && s.booking && !s.payment) {
    const latest = webBooking.find(s.booking.id);
    if (latest && JSON.stringify(latest) !== JSON.stringify(s.booking)) {
      updateDriveSession(s.id, bookingPatch(s, latest, branchPricing()));
      s = billSession(s.id);
    }
    if (online && !webBooking.isOpen(s.booking.id)) blocked = "Booking ini sudah punya nota atau dibatalkan di web. Cek di Kasir web, jangan terima uang dua kali.";
    else if (s.booking.webOnly) blocked = "DP booking ini harus dicek dulu. Buat notanya di Kasir web.";
  }
  if (online && !blocked) s = await refreshMember(s); // the bonus belongs to this bill, as it is now
  const bookings = web ? webBooking.list().bookings : [];
  res.json({ ...billAnswer(s), ticket: payTickets.issue(s.id), online, blocked,
    bookings: s.payment || s.addonsOnly ? [] : bookings.map((b) => ({ id: b.id, time: b.time, name: b.name, product: b.product, due: Math.max(0, b.total - b.paid) })) });
});

// The booking was not picked at import: staff picks (or removes) it here and the session gets its price.
app.post("/api/session-bill/:id/booking", async (req, res) => {
  const s = billSession(req.params.id);
  if (!s) return noBill(res);
  if (!mayTakeMoney(req, s.id)) return askPin(res);
  if (s.payment) return res.status(409).json({ success: false, error: "Sesi ini sudah dibayar." });
  if (s.addonsOnly) return res.status(400).json({ success: false, error: "Sesi hanya add-on tidak memakai booking." });
  try {
    const booking = pickedBooking(req.body?.booking);
    updateDriveSession(s.id, { ...bookingPatch(s, booking, branchPricing()), member: undefined }); // another booking can be another person
    await refreshMember(billSession(s.id));
    res.json({ ...billAnswer(billSession(s.id)), blocked: booking?.webOnly ? "DP booking ini harus dicek dulu. Buat notanya di Kasir web." : null });
  } catch (err) { res.status(400).json({ success: false, error: err.message }); }
});

app.post("/api/session-bill/:id/pay", async (req, res) => {
  const s = billSession(req.params.id);
  if (!s) return noBill(res);
  if (s.payment) return res.json(billAnswer(s)); // tapped twice
  if (!takesPayments()) return res.status(400).json({ success: false, error: "Pembayaran studio ini tidak diterima di kiosk." });
  const web = webBooking.connected();
  const bill = sessionBill(s);
  // A booking that is already paid in full needs no staff: there is no money to take.
  const free = s.member?.bonus && bill.due === 0; // a free session of the member program
  if (bill.due > 0 || !bill.booking) {
    if (!mayTakeMoney(req, s.id)) return askPin(res);
    if (!bill.due && !free) return res.status(400).json({ success: false, error: "Tidak ada yang perlu dibayar." });
    if (bill.due > 0 && !PAY_METHODS.includes(req.body?.method)) return res.status(400).json({ success: false, error: "Pilih cara bayarnya." });
    if (Number(req.body?.due) !== bill.due) return res.status(409).json({ success: false, error: "Tagihannya baru saja berubah. Tutup lalu buka lagi tagihannya." });
  }
  if (web && s.booking?.webOnly) return res.status(409).json({ success: false, error: "DP booking ini harus dicek dulu. Buat notanya di Kasir web." });
  const received = Number(req.body?.received);
  if (bill.due > 0 && req.body?.method === "cash" && req.body?.received != null && !(received >= bill.due)) {
    return res.status(400).json({ success: false, error: "Uang yang diterima masih kurang." });
  }
  const payment = buildPayment(s, { method: req.body?.method, received: req.body?.received == null ? undefined : Math.round(received), branch: activeBranch()?.id, device: boothName(), web });
  updateDriveSession(s.id, { payment, ...(payment.method ? { paymentMethod: payment.method, cashReceived: payment.received, cashChange: payment.change } : {}) });
  await webBooking.flush();
  void keepsakes.process();
  res.json(billAnswer(billSession(s.id)));
});

// Foto kenangan: staff see the photos of this session and pick one. The customer finds it in the recap, so never on their own.
app.post("/api/session-bill/:id/photos", async (req, res) => {
  const s = billSession(req.params.id);
  if (!s || !keepsakeOf(s)) return noBill(res);
  if (!mayTakeMoney(req, s.id)) return askPin(res);
  res.json({ ...billAnswer(s), ...(await keepsakes.page(s, req.body?.offset)) });
});
app.post("/api/session-bill/:id/keepsake", async (req, res) => {
  const s = billSession(req.params.id);
  if (!s || !keepsakeOf(s)) return noBill(res);
  if (!mayTakeMoney(req, s.id)) return askPin(res);
  try {
    await keepsakes.choose(s, String(req.body?.photo || ""));
    res.json(billAnswer(billSession(s.id)));
  } catch (err) { res.status(400).json({ success: false, error: err.message }); }
});

// The receipt to the customer's WhatsApp, the same way as the softcopy (Admin → Pesan Softcopy).
app.post("/api/session-bill/:id/whatsapp", async (req, res) => {
  const s = billSession(req.params.id);
  if (!s) return noBill(res);
  if (!mayTakeMoney(req, s.id)) return askPin(res);
  if (!s.payment) return res.status(400).json({ success: false, error: "Sesi ini belum dibayar." });
  try {
    const phone = normalizePhone(req.body?.phone || s.customerPhone);
    const flow = readSoftcopyFlow(SOFTCOPY_FLOW_JSON);
    const message = receiptMessage(s, applyBranchToBranding(readBranding(), activeBranch()).studioName || "studio");
    if (!s.customerPhone) updateDriveSession(s.id, { customerPhone: phone });
    if (flow.method === "manual") return res.json({ success: true, phoneMasked: maskPhone(phone), waUrl: waLink(phone, message) });
    await sendViaGateway(flow, { phone, message });
    res.json({ success: true, phoneMasked: maskPhone(phone) });
  } catch (err) { res.status(400).json({ success: false, error: err.message }); }
});

// The receipt as PDF, made on the screen that showed this bill: it goes into the customer's Drive folder.
app.post("/api/session-bill/:id/receipt", (req, res) => {
  const s = billSession(req.params.id);
  if (!s) return noBill(res);
  try {
    const kept = sessionReceipts.keep(s, req.body);
    if (kept) sendReceipts();
    res.json({ success: true, kept });
  } catch (err) { res.status(400).json({ success: false, error: err.message }); }
});

// ── Buka & tutup kasir ──
const tillAnswer = (state) => ({ success: true, enabled: countsTill() && state.available, ...state });
app.get("/api/till", async (req, res) => {
  if (!countsTill()) return res.json({ success: true, enabled: false });
  res.json(tillAnswer(await till.refresh()));
});
app.post("/api/till/:action", async (req, res) => {
  const { action } = req.params;
  if (!["open", "move", "check", "close", "dismiss"].includes(action)) return res.status(404).json({ success: false, error: "Tidak ditemukan." });
  if (!countsTill()) return res.status(400).json({ success: false, error: "Buka & tutup kasir sedang dimatikan." });
  try {
    if (action !== "check") return res.json(tillAnswer(await till[action](req.body || {})));
    const result = await till.check(req.body || {}, { reveal: req.adminRole === OWNER }); // the difference is for the owner only
    if (result.hidden) return res.json({ success: true, ...result, late: false });
    // A payment the booking web does not have yet is not in the calculation.
    const late = readSessions().some((s) => s.payment?.method === "cash" && ["pending", "refused"].includes(s.payment.status));
    res.json({ success: true, ...result, late });
  } catch (err) { res.status(err.status || 500).json({ success: false, error: err.message }); }
});

// ── Tambahan customer: staff picks a finished session of today, and the kiosk opens the add-ons for it ──
app.post("/api/session-extras", (req, res) => {
  if (!req.adminRole) {
    const { role, status, ...problem } = checkPin(req.body?.pin);
    if (!role) return res.status(status === 401 ? 403 : status).json({ ...problem, error: problem.message });
  }
  try {
    const now = new Date();
    const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
    const all = readSessions();
    const photos = sessionExtras.photoCounter();
    const sessions = all.filter((s) => s.date === today && s.source === "kiosk" && !s.extraOf).map((s) => ({
      id: s.id, time: s.time, name: nameOf(s), addonsOnly: s.addonsOnly === true, serviceId: s.serviceId, serviceName: s.serviceName || null, peopleCount: s.peopleCount,
      extras: all.filter((x) => x.extraOf === s.id).length, photos: photos(s), due: unpaidHere(s),
    }));
    res.json({ success: true, ticket: payTickets.issue("extras"), sessions });
  } catch (err) { res.status(500).json({ success: false, error: err.message }); }
});
app.post("/api/session-extras/close", async (req, res) => {
  if (!sessionExtras.active()) return res.json({ success: true, closed: false });
  photoWatcher?.close();
  try { res.json({ success: true, closed: await sessionExtras.close() }); }
  catch (err) { console.error("[Tambahan]", err.message); res.status(500).json({ success: false, error: err.message }); }
  finally { startFileWatcher(); }
});
app.post("/api/session-extras/:id/start", async (req, res) => {
  if (!req.adminRole && !payTickets.valid(req.body?.ticket, "extras")) return askPin(res);
  const first = firstSession(readSessions(), req.params.id);
  if (!first) return noBill(res);
  if (cameraImporter?.busy || manualUploadBusy || photoInboxBusy) return res.status(409).json({ success: false, error: "Foto sedang diimpor. Tunggu sebentar lalu coba lagi." });
  manualUploadBusy = true;
  photoWatcher?.close();
  try {
    const { photos } = await sessionExtras.open(first);
    res.json({ success: true, id: first.id, time: first.time, name: nameOf(first), startedAt: first.sessionStartedAt || first.timestamp, photos });
  } catch (err) {
    console.error("[Tambahan]", err.message);
    res.status(500).json({ success: false, error: `Foto sesi itu belum bisa dibuka: ${err.message}` });
  } finally { manualUploadBusy = false; startFileWatcher(); }
});

/** Null when this is the owner's PIN, otherwise the answer to give. */
function ownerPinProblem(pin) {
  const { role, status, ...problem } = checkPin(pin);
  // 403, not 401: the admin session is fine, only this PIN is not.
  if (!role) return { status: status === 401 ? 403 : status, body: { ...problem, error: problem.message } };
  return role === OWNER ? null : { status: 403, body: { success: false, error: "Itu PIN staf. Pembayaran hanya bisa dibatalkan dengan PIN owner." } };
}

// A payment taken by mistake: the owner's PIN and a reason take it back, and the session is unpaid again.
app.post("/api/session-bill/:id/cancel-payment", async (req, res) => {
  const s = billSession(req.params.id);
  if (!s) return noBill(res);
  if (!s.payment) return res.status(409).json({ success: false, error: "Pembayaran sesi ini sudah dibatalkan." });
  const reason = cancelReason(req.body?.reason);
  if (reason.length < 3) return res.status(400).json({ success: false, error: "Tulis alasannya dulu." });
  const problem = req.ownerChecked ? null : ownerPinProblem(req.body?.pin);
  if (problem) return res.status(problem.status).json(problem.body);
  try {
    await webBooking.cancelPayment(s.id, { reason });
    if (webBooking.connected()) await webBooking.refresh(); // its booking is open again
    res.json(billAnswer(readSessions().find((x) => x.id === s.id)));
  } catch (err) { res.status(409).json({ success: false, error: err.message }); }
});

// A payment the web refused: send it again, or note that staff made the receipt in the web.
app.post("/api/session-bill/:id/:action", async (req, res) => {
  const s = readSessions().find((x) => x.id === req.params.id);
  if (!s?.payment || !["retry", "done"].includes(req.params.action)) return noBill(res);
  if (s.payment.status !== "sent") {
    const { error, ...payment } = s.payment;
    updateDriveSession(s.id, { payment: { ...payment, status: req.params.action === "done" ? "manual" : "pending" } });
    if (req.params.action === "retry") await webBooking.flush();
  }
  res.json(billAnswer(readSessions().find((x) => x.id === s.id)));
});

/**
 * The role a PIN opens, or why it does not: { role, record } or { status, success: false, message, … }.
 * Everything that asks for a PIN shares one count of wrong tries.
 */
function checkPin(pin) {
  const now = Date.now();
  // Check brute force lockout
  if (now < pinLockoutUntil) {
    const waitSec = Math.ceil((pinLockoutUntil - now) / 1000);
    return { status: 429, success: false, isLockedOut: true, remainingSeconds: waitSec, message: "Terlalu banyak percobaan salah. Coba lagi dalam " + waitSec + " detik." };
  }
  if (!pin || typeof pin !== "string") return { status: 400, success: false, message: "PIN wajib diisi." };
  if (pinLockoutUntil && now >= pinLockoutUntil) { pinFailedAttempts = 0; pinLockoutUntil = 0; }
  const record = readSecurityRecord();
  // Owner PIN: every menu. Staff PIN (if the owner set one): the operational menus only.
  const role = roleForPin(record, hashPin(pin));
  if (role) {
    pinFailedAttempts = 0;
    pinLockoutUntil = 0;
    return { role, record };
  }
  pinFailedAttempts++;
  if (pinFailedAttempts >= 5) {
    pinLockoutUntil = now + 30000; // 30 sec lockout
    return { status: 429, success: false, isLockedOut: true, remainingSeconds: 30, message: "PIN salah 5 kali berturut-turut. Sistem dikunci sementara selama 30 detik." };
  }
  return { status: 401, success: false, message: "PIN salah. Sisa percobaan: " + (5 - pinFailedAttempts), attemptsLeft: 5 - pinFailedAttempts };
}

// POST /api/security/verify-pin
app.post("/api/security/verify-pin", (req, res) => {
  try {
    const { role, record, status, ...problem } = checkPin(req.body.pin);
    if (!role) return res.status(status).json(problem);
    const sessionToken = adminSessions.issue(res, role);
    res.json({
      success: true,
      message: role === STAFF ? "PIN staf benar. Menu operasional dibuka." : "PIN benar. Akses Admin dibuka.",
      token: sessionToken,
      role,
      isDefaultPin: role === OWNER ? record.isDefaultPin : false,
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// POST /api/security/change-pin
app.post("/api/security/change-pin", (req, res) => {
  try {
    const { currentPin, newPin } = req.body;
    if (!currentPin || !newPin) {
      return res.status(400).json({ success: false, message: "PIN saat ini dan PIN baru wajib diisi." });
    }

    const cleanNewPin = String(newPin).trim();
    if (!/^\d{4,8}$/.test(cleanNewPin)) {
      return res.status(400).json({ success: false, message: "PIN baru harus berupa 4 hingga 8 digit angka." });
    }

    const record = readSecurityRecord();
    const currentHash = hashPin(currentPin);

    if (currentHash !== record.pinHash) {
      return res.status(401).json({ success: false, message: "PIN saat ini salah." });
    }

    if (record.staffPinHash && hashPin(cleanNewPin) === record.staffPinHash) {
      return res.status(400).json({ success: false, message: "PIN owner tidak boleh sama dengan PIN staf." });
    }

    record.pinHash = hashPin(cleanNewPin);
    record.isDefaultPin = false;
    record.updatedAt = new Date().toISOString();
    writeSecurityRecord(record);
    adminSessions.clear();

    res.json({
      success: true,
      message: "PIN keamanan Admin berhasil diperbarui!",
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// ── Staff PIN (owner only: these routes are not in the staff list in backend/security.js) ──
// GET /api/security/staff-pin
app.get("/api/security/staff-pin", (req, res) => {
  try {
    const record = readSecurityRecord();
    res.json({ hasStaffPin: Boolean(record.staffPinHash), updatedAt: record.staffUpdatedAt || null });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/security/staff-pin  { currentPin, newPin }  sets or changes it; { currentPin, remove: true } removes it.
app.post("/api/security/staff-pin", (req, res) => {
  try {
    const { currentPin, newPin, remove } = req.body || {};
    if (!currentPin) return res.status(400).json({ success: false, message: "Masukkan PIN owner saat ini." });
    const record = readSecurityRecord();
    if (hashPin(currentPin) !== record.pinHash) {
      return res.status(401).json({ success: false, message: "PIN owner saat ini salah." });
    }
    if (remove === true) {
      delete record.staffPinHash;
      record.staffUpdatedAt = new Date().toISOString();
      writeSecurityRecord(record);
      adminSessions.clear(STAFF);
      return res.json({ success: true, hasStaffPin: false, message: "PIN staf dihapus. Hanya PIN owner yang bisa membuka admin." });
    }
    const cleanNewPin = String(newPin ?? "").trim();
    const problem = staffPinProblem(record, cleanNewPin, hashPin);
    if (problem) return res.status(400).json({ success: false, message: problem });
    record.staffPinHash = hashPin(cleanNewPin);
    record.staffUpdatedAt = new Date().toISOString();
    writeSecurityRecord(record);
    adminSessions.clear(STAFF); // staff log in again with the new PIN
    res.json({ success: true, hasStaffPin: true, message: "PIN staf disimpan. Staf hanya melihat menu operasional." });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// POST /api/security/reset-pin
app.post("/api/security/reset-pin", (req, res) => {
  try {
    const { recoveryKey } = req.body;
    if (!MASTER_RECOVERY_KEY || typeof recoveryKey !== "string" || recoveryKey !== MASTER_RECOVERY_KEY) {
      return res.status(403).json({ success: false, message: "Kunci pemulihan master tidak valid." });
    }

    // The staff PIN stays, unless it is 1234: that is now the owner PIN and staff would know it.
    const previous = (() => { try { return readSecurityRecord(); } catch { return {}; } })();
    const record = {
      pinHash: hashPin("1234"),
      isDefaultPin: true,
      updatedAt: new Date().toISOString(),
    };
    if (previous.staffPinHash && previous.staffPinHash !== record.pinHash) {
      record.staffPinHash = previous.staffPinHash;
      record.staffUpdatedAt = previous.staffUpdatedAt;
    }
    writeSecurityRecord(record);
    adminSessions.clear();
    pinFailedAttempts = 0;
    pinLockoutUntil = 0;

    res.json({
      success: true,
      message: "PIN berhasil direset ke nilai default (1234).",
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// Watch PHOTOS_DIR for new files and generate thumbnails immediately
let photoWatcher = null;
function startFileWatcher() {
  photoWatcher?.close();
  console.log(`Watching for new photos in ${PHOTOS_DIR}...`);
  try {
    photoWatcher = fs.watch(PHOTOS_DIR, async (eventType, filename) => {
      if (eventType === "rename" && filename) {
        const filePath = path.join(PHOTOS_DIR, filename);
        // Wait a bit to ensure the file is fully written and unlocked
        await new Promise((resolve) => setTimeout(resolve, 1000));
        
        if (fs.existsSync(filePath) && filename.match(/\.(jpg|jpeg|png|webp)$/i)) {
          console.log(`New photo detected: ${filename}. Generating thumbnail...`);
          await generateThumbnail(filename);
        }
      }
    });
  } catch (err) {
    console.error("Failed to start file watcher:", err);
  }
}

// ── Admin first-run help: menu tour + "Langkah awal" checklist (backend/onboarding.js) ──
const ONBOARDING_JSON = path.join(DATA_ROOT, "data/onboarding.json");

async function onboardingSignals() {
  let printerReady = false;
  try {
    if (currentHubRole() === "kiosk") {
      printerReady = true; // prints through the print hub
    } else {
      // Reading printers on Windows takes seconds (PowerShell). The admin pages poll printer status
      // every few seconds, so use the last reading; only without one wait briefly for a fresh one.
      const status = printerStatusCache
        ?? await Promise.race([getDetailedPrinterStatus(), new Promise((r) => setTimeout(() => r(null), 1200))]);
      printerReady = Boolean(status?.printers?.some((p) => p.profiles?.length > 0));
    }
  } catch {}
  let imported = false;
  try { imported = Boolean(JSON.parse(fs.readFileSync(path.join(DATA_ROOT, ".pocip-data.json"), "utf8")).importedFrom); } catch {}
  const state = readOnboarding(ONBOARDING_JSON);
  return {
    state,
    signals: {
      licenseValid: Boolean(calculateLicenseStatus().isValid),
      defaultPin: Boolean(readSecurityRecord().isDefaultPin),
      brandingSaved: fs.existsSync(BRANDING_JSON),
      pricingSaved: fs.existsSync(PRICING_JSON) && !needsPrices(branchPricing()),
      printerReady,
      driveConnected: hasDriveCredentials(),
      // A kiosk moved over from a git checkout already has its theme; so does running from one.
      themeChosen: Boolean(state.themeSavedAt) || imported || path.resolve(DATA_ROOT) === path.resolve(APP_DIR),
    },
  };
}

app.get("/api/onboarding", async (req, res) => {
  try {
    const { state, signals } = await onboardingSignals();
    res.json({ success: true, ...onboardingStatus(state, signals) });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Body: { tourDone?: boolean, checklistDismissed?: boolean }
app.post("/api/onboarding", async (req, res) => {
  try {
    const patch = {};
    if (typeof req.body?.tourDone === "boolean") patch.tourDoneAt = req.body.tourDone;
    if (typeof req.body?.checklistDismissed === "boolean") patch.checklistDismissedAt = req.body.checklistDismissed;
    updateOnboarding(ONBOARDING_JSON, patch);
    const { state, signals } = await onboardingSignals();
    res.json({ success: true, ...onboardingStatus(state, signals) });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Add-on preview videos and pictures the studio chose itself (Admin → Harga & Paket → Katalog
// Add-Ons). They live in the data folder under the names the add-ons already use, so they stay on
// this computer and the pricing document does not change. Owner only (backend/security.js).
const addonMedia = createAddonMedia({ dataRoot: DATA_ROOT, appDir: APP_DIR });
app.get("/api/addon-media", (req, res) => res.json({ success: true, ...addonMedia.list(), panel: addonPanel.list() }));
app.put("/api/addon-media/:name", async (req, res) => {
  try {
    const status = await addonMedia.save(req.params.name, req, Number(req.headers["content-length"]) || 0);
    res.json({ success: true, file: status });
  } catch (e) {
    if (!e.status) console.error("Video add-on gagal disimpan:", e);
    if (!res.headersSent) res.status(e.status || 500).json({ success: false, error: e.status ? e.message : "File gagal disimpan di komputer ini." });
  }
});
app.delete("/api/addon-media/:name", (req, res) => {
  try {
    res.json({ success: true, file: addonMedia.reset(req.params.name) });
  } catch (e) {
    res.status(e.status || 500).json({ success: false, error: e.status ? e.message : "File gagal dihapus." });
  }
});

// The desktop app loads the kiosk from this server. Lightweight check it waits for at startup.
app.get("/healthz", (req, res) => res.json({ ok: true }));

// Built kiosk UI (npm run build → dist/). The desktop app opens http://localhost:5000; a git
// checkout without a build keeps using the Vite dev server. Templates and logos the studio added
// live in the data folder, so they are served from there before the copies baked into the build.
const DIST_DIR = path.join(APP_DIR, "dist");
if (fs.existsSync(path.join(DIST_DIR, "index.html"))) {
  app.use("/templates", express.static(TEMPLATES_DIR));
  app.use("/img/branding", express.static(path.join(DATA_ROOT, "public/img/branding")));
  app.use("/addons/panel", express.static(addonPanel.dir));
  if (addonMedia.editable) app.use("/addons", express.static(addonMedia.customDir));
  app.use(express.static(DIST_DIR, { index: false }));
  // Client-side routes (/admin/…, /session/…) all get the app shell.
  app.get(/^\/(?!api\/|photos\/|thumbs\/|templates\/|img\/branding\/|addons\/).*/, (req, res) => res.sendFile(path.join(DIST_DIR, "index.html")));
}

// Before anything reads or syncs the list: computers from before 1.0.34 may have it only built in.
try {
  const restored = restoreMissingBranches({ branchesFile: BRANCHES_JSON, activeFile: BRANCH_JSON, syncStateFile: CONFIG_SYNC_JSON, branding: readBranding() });
  if (restored) console.log(`[Cabang] Daftar cabang lama disimpan: ${restored.branches.map((b) => b.name).join(", ") || "(kosong)"}`);
} catch (err) {
  console.error("[Cabang] Daftar cabang lama gagal disimpan:", err.message);
}

app.listen(SERVER_PORT, () => {
  console.log(`Photo API running on http://localhost:${SERVER_PORT}`);
  startFileWatcher();
  addonMedia.copyFromOldFolder({ log: console.warn })
    .then((copied) => { if (copied.length) console.log(`Video add-on dari folder lama disalin: ${copied.join(", ")}`); })
    .catch((e) => console.warn("Video add-on dari folder lama tidak tersalin:", e.message))
    // After an update the running app folder may lack videos the installer's own folder still has.
    .then(() => addonMedia.copyFromInstaller(installerAppDir(), { log: console.warn }))
    .then((copied) => { if (copied?.length) console.log(`Video add-on dari aplikasi bawaan installer disalin: ${copied.join(", ")}`); })
    .catch((e) => console.warn("Video add-on dari aplikasi bawaan installer tidak tersalin:", e.message));
  deviceWatcher.start();
  startDeviceEvents();
  // Kiosk mode: report this booth's status to the print hub every 30 s (Admin → Status Booth).
  startHeartbeat({
    getHub: () => { try { return readHubConfig(PRINT_HUB_JSON); } catch { return null; } },
    buildReport: collectBoothReport,
    send: async (hub, report) => {
      const reply = await sendHeartbeat({ hub, report });
      if (reply?.license) adoptOfferedLicense(reply.license, "pusat print");
      if (reply && "ownerNotify" in reply) adoptHubOwnerNotify(reply.ownerNotify);
    },
  });
  // Every booth: same settings as the rest of the studio (Pengaturan cloud).
  const fileTime = (p) => { try { return fs.statSync(p).mtimeMs; } catch { return 0; } };
  const logoDir = path.join(DATA_ROOT, "public/img/branding");
  configSync = createConfigSync({
    stateFile: CONFIG_SYNC_JSON,
    booth: boothName,
    catalog: () => ({ appVersion: APP_VERSION, items: presetCatalog() }),
    // Google Drive connected in the owner panel and the owner's Drive choices.
    onDrive: (drive, api) => {
      const before = driveCloud();
      const changed = writeDriveCloud(DRIVE_CLOUD_PATH, drive);
      if (changed && drivePanelLoginChanged(before, driveCloud())) {
        panelTokens.clear(); // the access token kept here still belongs to the old account
        queueJob.resume();
      }
      driveExtrasCache.sync(driveCloud().files, api.getDriveFile); // in the background; settings do not wait
      return changed;
    },
    onAddonMedia: (list, api) => {
      addonPanel.sync(list, api.getAddonMedia)
        .then((changed) => { if (changed) settingsStamp = Date.now(); }) // the customer screen reloads on Home
        .catch((err) => console.warn("[Add-on] Gambar dari panel:", err.message));
    },
    templates: templateSync,
    docs: {
      pricing: { read: readPricing, write: writePricing, mtime: () => fileTime(PRICING_JSON) },
      branding: { read: readBranding, write: writeBranding, mtime: () => fileTime(BRANDING_JSON) },
      kiosk_theme: {
        read: readKioskTheme,
        write: (data) => {
          // A style picked in the owner panel (for all, or for one branch) arrives as a request;
          // this kiosk applies its own preset values.
          const { theme, resolved } = applyAllPresetRequests(data);
          writeKioskTheme(theme);
          return resolved ? RESOLVED : undefined;
        },
        mtime: () => fileTime(KIOSK_THEME_JSON),
      },
      branches: {
        read: () => readBranches(BRANCHES_JSON),
        write: (data) => {
          if (!Array.isArray(data?.branches)) throw new Error("Daftar cabang dari server tidak valid.");
          writeBranches(BRANCHES_JSON, data);
        },
        mtime: () => fileTime(BRANCHES_JSON),
      },
      softcopy_flow: {
        read: () => readSoftcopyFlow(SOFTCOPY_FLOW_JSON),
        write: (data) => writeJsonAtomic(SOFTCOPY_FLOW_JSON, parseSoftcopyFlow(data)),
        mtime: () => fileTime(SOFTCOPY_FLOW_JSON),
      },
    },
    assets: {
      has: (name) => fs.existsSync(path.join(logoDir, name)),
      read: (name) => fs.readFileSync(path.join(logoDir, name)),
      write: (name, buf) => { fs.mkdirSync(logoDir, { recursive: true }); fs.writeFileSync(path.join(logoDir, name), buf); },
    },
  });
  const syncWithStamp = { ...configSync, syncOnce: async (api) => {
    const changes = await configSync.syncOnce(api);
    if (changes.some((c) => /diperbarui|digabung/.test(c))) settingsStamp = Date.now();
    return changes;
  } };
  configSyncRunner = startConfigSync({ sync: syncWithStamp, getConfig: transactionNotifyConfig });
  // Studios with the booking web: today's bookings, and payments that could not be sent yet.
  const bookingRound = () => { if (webBooking.connected()) void webBooking.refresh().then(() => webBooking.flush()).then(() => keepsakes.process()); };
  setTimeout(bookingRound, 5_000).unref();
  setInterval(bookingRound, BOOKING_REFRESH_MS).unref();
  // What staff counted without internet.
  setInterval(() => { if (till.waiting()) void till.refresh(); }, BOOKING_REFRESH_MS).unref();
  // Every booth: send its sessions to the owner server (Transaksi online).
  transactionRunner = startTransactionSync({
    sync: createTransactionSync(TRANSACTION_SYNC_JSON),
    getConfig: transactionNotifyConfig,
    getSessions: () => { try { return readSessions(); } catch { return []; } },
    getBooth: boothName,
  });
  // Print hub / standalone: report the studio's status to the owner's notification server every minute.
  ownerReporter = startOwnerReporter({
    getConfig: () => readOwnerNotifyConfig(OWNER_NOTIFY_JSON),
    getRole: currentHubRole,
    buildReport: collectOwnerReport,
    send: async (config, report) => {
      const reply = await sendOwnerReport({ config, report });
      if (reply?.license?.key) adoptOfferedLicense(reply.license.key, "server notifikasi");
      return reply;
    },
  });
});
