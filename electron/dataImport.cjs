// Moves a kiosk that ran from a git checkout (node server.js) to the desktop app: copies that
// folder's data into the app's data folder, in the same layout (see backend/paths.js).
//
// An import can take long (years of photos and archives). It reports progress, and it can be
// interrupted and run again: every file is copied to a temporary name and renamed when complete,
// so a file under its final name is always whole, and a second run copies only what is missing.
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

/** Written once the first start on this computer is settled (imported or started fresh). */
const MARKER_FILE = ".pocip-data.json";

/**
 * Everything in a checkout that is this studio's data rather than code. Small settings first, so
 * an interrupted import has already brought prices, branding and the license over; bulky photo
 * history last.
 */
const IMPORT_ENTRIES = [
  "data",
  "public/printers.json",
  "public/kiosk-theme.json",
  "public/img/branding",
  "public/templates",
  "storage/upload_queue",
  "storage/print-hub",
  "public/photos",
  "storage",
  "public/thumbnails",
];

/** Rebuilt automatically, so not worth copying (can be large). */
const SKIP = new Set([path.join("storage", "camera_cache")]);

/** Google Drive login and keys, kept at the top of the checkout. */
const CREDENTIAL_FILE = /^(oauth-token|client_secret_.+|ignos-kiosk-.+)\.json$/;

const TMP_SUFFIX = ".pocip-import";

function isEmptyDataDir(dataDir) {
  const dir = path.join(dataDir, "data");
  return !fs.existsSync(dir) || !fs.readdirSync(dir).some((f) => f.endsWith(".json"));
}

function looksLikeKioskFolder(dir) {
  return fs.existsSync(path.join(dir, "server.js")) || fs.existsSync(path.join(dir, "data", "pricing.json"));
}

/** Files (relative paths) under `rel` in `from`, skipping SKIP folders and our temp files. */
async function listFiles(from, rel, out, seen) {
  if (SKIP.has(rel) || seen.has(rel)) return;
  seen.add(rel);
  const abs = path.join(from, rel);
  let stat;
  try { stat = await fs.promises.lstat(abs); } catch { return; }
  if (stat.isSymbolicLink()) return;
  if (stat.isFile()) {
    if (!rel.endsWith(TMP_SUFFIX)) out.push({ rel, size: stat.size });
    return;
  }
  if (!stat.isDirectory()) return;
  for (const name of await fs.promises.readdir(abs)) await listFiles(from, path.join(rel, name), out, seen);
}

async function exists(file) {
  try { await fs.promises.access(file); return true; } catch { return false; }
}

/**
 * A folder that was started as new holds the neutral starter templates (backend/starter.js). With an old
 * kiosk's data coming in, its own list must take their place, unless the studio already changed it here.
 */
function dropStarterData(fromDir, dataDir) {
  const flag = path.join(dataDir, "data", "starter.json");
  const list = path.join(dataDir, "public", "templates", "templates.json");
  let starter;
  try { starter = JSON.parse(fs.readFileSync(flag, "utf8")); } catch { return; }
  try {
    if (fs.existsSync(path.join(fromDir, "public", "templates", "templates.json")) && starter.templates === crypto.createHash("sha256").update(fs.readFileSync(list)).digest("hex")) fs.rmSync(list);
  } catch {} // no list: nothing in the way
  fs.rmSync(flag, { force: true });
}

/**
 * Copy the data of an old kiosk folder into dataDir. Files already in dataDir are never
 * overwritten: they were copied by an earlier run, or they are the studio's own.
 * @param {(p: {files: number, totalFiles: number, bytes: number, totalBytes: number}) => void} [onProgress]
 * @returns {Promise<{entries: string[], copied: number, skipped: number, totalFiles: number, totalBytes: number}>}
 */
async function importLegacyData(fromDir, dataDir, { onProgress = () => {} } = {}) {
  const from = path.resolve(fromDir);
  const to = path.resolve(dataDir);
  if (to.startsWith(from + path.sep) || to === from) {
    throw new Error("Folder data aplikasi tidak boleh berada di dalam folder yang diimpor.");
  }
  if (!looksLikeKioskFolder(from)) {
    throw new Error(`Folder ini bukan folder kiosk (tidak ada server.js atau data/pricing.json):\n${from}`);
  }

  const entries = [...IMPORT_ENTRIES, ...fs.readdirSync(from).filter((f) => CREDENTIAL_FILE.test(f))]
    .map((e) => path.normalize(e))
    .filter((e) => fs.existsSync(path.join(from, e)));
  dropStarterData(from, to);
  const files = [];
  const seen = new Set();
  for (const entry of entries) await listFiles(from, entry, files, seen);
  const totalFiles = files.length;
  const totalBytes = files.reduce((sum, f) => sum + f.size, 0);

  let done = 0;
  let bytes = 0;
  let copied = 0;
  let lastReport = 0;
  const report = (force) => {
    const now = Date.now();
    if (!force && now - lastReport < 250) return;
    lastReport = now;
    onProgress({ files: done, totalFiles, bytes, totalBytes });
  };
  report(true);

  for (const { rel, size } of files) {
    const target = path.join(to, rel);
    if (!(await exists(target))) {
      await fs.promises.mkdir(path.dirname(target), { recursive: true });
      const tmp = target + TMP_SUFFIX;
      await fs.promises.copyFile(path.join(from, rel), tmp);
      await fs.promises.rename(tmp, target);
      copied++;
    }
    done++;
    bytes += size;
    report(false);
  }
  report(true);
  return { entries, copied, skipped: totalFiles - copied, totalFiles, totalBytes };
}

/** "1,2 GB" style size for progress messages (Indonesian decimal comma). */
function formatBytes(n) {
  const units = ["B", "KB", "MB", "GB", "TB"];
  let i = 0;
  while (n >= 1024 && i < units.length - 1) { n /= 1024; i++; }
  return `${(i === 0 ? n : n.toFixed(1)).toString().replace(".", ",")} ${units[i]}`;
}

module.exports = { importLegacyData, isEmptyDataDir, formatBytes, MARKER_FILE, IMPORT_ENTRIES };
