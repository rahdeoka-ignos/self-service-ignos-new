// Moves a kiosk that ran from a git checkout (node server.js) to the desktop app: copies that
// folder's data into the app's data folder, in the same layout (see backend/paths.js).
const fs = require("node:fs");
const path = require("node:path");

/** Written once the first start on this computer is settled (imported or started fresh). */
const MARKER_FILE = ".pocip-data.json";

/** Everything in a checkout that is this studio's data rather than code. */
const IMPORT_ENTRIES = [
  "data",
  "storage",
  "public/photos",
  "public/thumbnails",
  "public/templates",
  "public/printers.json",
  "public/kiosk-theme.json",
  "public/img/branding",
];

/** Rebuilt automatically, so not worth copying (can be large). */
const SKIP = new Set([path.join("storage", "camera_cache")]);

/** Google Drive login and keys, kept at the top of the checkout. */
const CREDENTIAL_FILE = /^(oauth-token|client_secret_.+|ignos-kiosk-.+)\.json$/;

function isEmptyDataDir(dataDir) {
  const dir = path.join(dataDir, "data");
  return !fs.existsSync(dir) || !fs.readdirSync(dir).some((f) => f.endsWith(".json"));
}

function looksLikeKioskFolder(dir) {
  return fs.existsSync(path.join(dir, "server.js")) || fs.existsSync(path.join(dir, "data", "pricing.json"));
}

/**
 * Copy the data of an old kiosk folder into dataDir. Files already in dataDir are kept.
 * @returns {Promise<string[]>} the entries that were copied
 */
async function importLegacyData(fromDir, dataDir) {
  const from = path.resolve(fromDir);
  if (path.resolve(dataDir).startsWith(from + path.sep) || path.resolve(dataDir) === from) {
    throw new Error("Folder data aplikasi tidak boleh berada di dalam folder yang diimpor.");
  }
  if (!looksLikeKioskFolder(from)) {
    throw new Error(`Folder ini bukan folder kiosk (tidak ada server.js atau data/pricing.json):\n${from}`);
  }
  const entries = [
    ...IMPORT_ENTRIES,
    ...fs.readdirSync(from).filter((f) => CREDENTIAL_FILE.test(f)),
  ];
  const copied = [];
  for (const entry of entries) {
    const source = path.join(from, entry);
    if (!fs.existsSync(source)) continue;
    await fs.promises.mkdir(path.dirname(path.join(dataDir, entry)), { recursive: true });
    await fs.promises.cp(source, path.join(dataDir, entry), {
      recursive: true,
      force: false,
      errorOnExist: false,
      filter: (src) => !SKIP.has(path.relative(from, src)),
    });
    copied.push(entry);
  }
  return copied;
}

module.exports = { importLegacyData, isEmptyDataDir, MARKER_FILE, IMPORT_ENTRIES };
