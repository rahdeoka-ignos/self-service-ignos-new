// Add-on preview media (the looping videos and pictures the customer sees when picking an add-on).
//
// The build carries the pictures and small copies of the videos (640 px, no sound, about 1 MB each;
// the originals are about 60 MB, too big for the app and its updates). A studio puts its own files in the data folder, public/addons/<name>, under the same
// name the add-on already points at (/addons/cetak4r.mp4 …). The server serves that folder before
// the build, so nothing in the pricing document changes: the files belong to this computer only and
// never travel with the settings sync.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

/** Biggest upload accepted. The original preview videos are about 60 MB. */
export const MAX_ADDON_MEDIA_BYTES = 250 * 1024 * 1024;

const VIDEO_EXT = new Set([".mp4", ".webm"]);
const IMAGE_EXT = new Set([".png", ".jpg", ".jpeg", ".webp"]);
const SAFE_NAME = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,80}$/;
const TMP_PREFIX = ".upload-";
/** Written in the data folder once the videos of the old kiosk folder have been looked for. */
export const COPY_DONE_FILE = "data/addon-media.json";
/** Files already brought over from the installer's own app folder (each one once). */
export const INSTALLER_COPY_FILE = "data/addon-media-installer.json";

/**
 * File name an add-on's `image` points at, when it is one of our add-on files: "/addons/cetak4r.mp4"
 * → "cetak4r.mp4". Null for anything else (links elsewhere, sub-folders, odd names).
 */
export function addonMediaSlot(image) {
  if (typeof image !== "string") return null;
  const m = /^\/addons\/([^/?#]+)$/.exec(image.trim());
  if (!m) return null;
  return isAddonMediaName(m[1]) ? m[1] : null;
}

export function isAddonMediaName(name) {
  if (typeof name !== "string" || !SAFE_NAME.test(name) || name.includes("..")) return false;
  const ext = path.extname(name).toLowerCase();
  return VIDEO_EXT.has(ext) || IMAGE_EXT.has(ext);
}

export function addonMediaKind(name) {
  return VIDEO_EXT.has(path.extname(name).toLowerCase()) ? "video" : "image";
}

/** What the first bytes of a file say it is: mp4, mov, webm, png, jpeg, webp, or null. */
export function sniffMedia(head) {
  if (!head || head.length < 12) return null;
  if (head.toString("latin1", 4, 8) === "ftyp") {
    return head.toString("latin1", 8, 12) === "qt  " ? "mov" : "mp4";
  }
  if (head[0] === 0x1a && head[1] === 0x45 && head[2] === 0xdf && head[3] === 0xa3) return "webm";
  if (head[0] === 0x89 && head.toString("latin1", 1, 4) === "PNG") return "png";
  if (head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return "jpeg";
  if (head.toString("latin1", 0, 4) === "RIFF" && head.toString("latin1", 8, 12) === "WEBP") return "webp";
  return null;
}

/** Null when a file of type `sniffed` may take the place of `name`, else the reason (Indonesian). */
export function mediaProblem(name, sniffed) {
  const ext = path.extname(name).toLowerCase();
  if (sniffed === "mov") return "File .MOV belum tentu bisa diputar di kiosk. Ubah dulu ke MP4 (H.264), lalu unggah lagi.";
  const fits = {
    ".mp4": ["mp4"], ".webm": ["webm"],
    ".png": ["png", "jpeg", "webp"], ".jpg": ["png", "jpeg", "webp"], ".jpeg": ["png", "jpeg", "webp"], ".webp": ["png", "jpeg", "webp"],
  }[ext] || [];
  if (fits.includes(sniffed)) return null;
  if (VIDEO_EXT.has(ext)) return ext === ".mp4" ? "Pilih file video MP4." : "Pilih file video WEBM.";
  return "Pilih file gambar (PNG, JPG atau WEBP).";
}

/**
 * @param {object} o
 * @param {string} o.dataRoot  the data folder (DATA_ROOT)
 * @param {string} o.appDir    the app folder (APP_DIR)
 */
export function createAddonMedia({ dataRoot, appDir }) {
  const customDir = path.join(dataRoot, "public", "addons");
  // A git checkout without POCIP_DATA_DIR keeps its data in the app folder, where public/addons is
  // part of the code: replacing files there would change tracked files, so it is not offered.
  const editable = path.resolve(dataRoot) !== path.resolve(appDir);
  const builtInDirs = [path.join(appDir, "dist", "addons"), path.join(appDir, "public", "addons")];

  const builtIn = (name) => builtInDirs.some((d) => fs.existsSync(path.join(d, name)));

  function customFile(name) {
    if (!editable) return null;
    try {
      const st = fs.statSync(path.join(customDir, name));
      return st.isFile() ? { size: st.size, updatedAt: st.mtime.toISOString() } : null;
    } catch {
      return null;
    }
  }

  /** Status of every add-on file we know of (built in or added by the studio). */
  function list() {
    const names = new Set();
    for (const dir of [...builtInDirs, ...(editable ? [customDir] : [])]) {
      let entries = [];
      try { entries = fs.readdirSync(dir); } catch {}
      for (const f of entries) if (isAddonMediaName(f)) names.add(f);
    }
    const files = {};
    for (const name of [...names].sort()) {
      files[name] = { kind: addonMediaKind(name), builtIn: builtIn(name), custom: customFile(name) };
    }
    return { editable, maxBytes: MAX_ADDON_MEDIA_BYTES, files };
  }

  function status(name) {
    return { name, kind: addonMediaKind(name), builtIn: builtIn(name), custom: customFile(name) };
  }

  /**
   * Store a request body as the studio's own copy of `name`. Streams to a temporary file first
   * and renames it only when it is whole and of the right type, so the kiosk never shows half a
   * video. Resolves to the new status; rejects with an Error carrying `status` (HTTP) and an
   * Indonesian message.
   */
  async function save(name, stream, declaredLength) {
    const fail = (status, message) => Object.assign(new Error(message), { status });
    if (!editable) throw fail(409, "Ganti video hanya bisa di aplikasi Pocip (folder data terpisah).");
    if (!isAddonMediaName(name)) throw fail(400, "Nama file add-on tidak dikenal.");
    if (declaredLength > MAX_ADDON_MEDIA_BYTES) throw fail(413, `File terlalu besar (maks ${MAX_ADDON_MEDIA_BYTES / 1024 / 1024} MB).`);
    fs.mkdirSync(customDir, { recursive: true });
    const tmp = path.join(customDir, `${TMP_PREFIX}${crypto.randomBytes(6).toString("hex")}`);
    let size = 0;
    let head = Buffer.alloc(0);
    try {
      await new Promise((resolve, reject) => {
        const out = fs.createWriteStream(tmp);
        let failed = null;
        stream.on("data", (chunk) => {
          if (failed) return;
          size += chunk.length;
          if (head.length < 16) head = Buffer.concat([head, chunk.subarray(0, 16 - head.length)]);
          if (size > MAX_ADDON_MEDIA_BYTES) {
            failed = fail(413, `File terlalu besar (maks ${MAX_ADDON_MEDIA_BYTES / 1024 / 1024} MB).`);
            stream.unpipe?.(out);
            out.destroy();
            reject(failed);
          }
        });
        stream.on("error", (e) => { if (!failed) { failed = e; reject(fail(400, "Unggahan terputus. Coba lagi.")); } });
        stream.on("aborted", () => { if (!failed) { failed = true; reject(fail(400, "Unggahan terputus. Coba lagi.")); } });
        out.on("error", (e) => { if (!failed) { failed = e; reject(e); } });
        out.on("finish", () => { if (!failed) resolve(); });
        stream.pipe(out);
      });
      if (size === 0) throw fail(400, "File kosong.");
      const problem = mediaProblem(name, sniffMedia(head));
      if (problem) throw fail(400, problem);
      fs.renameSync(tmp, path.join(customDir, name));
    } finally {
      fs.rmSync(tmp, { force: true });
    }
    return status(name);
  }

  /** Go back to the built-in file: removes the studio's own copy. */
  function reset(name) {
    if (!editable) throw Object.assign(new Error("Ganti video hanya bisa di aplikasi Pocip (folder data terpisah)."), { status: 409 });
    if (!isAddonMediaName(name)) throw Object.assign(new Error("Nama file add-on tidak dikenal."), { status: 400 });
    fs.rmSync(path.join(customDir, name), { force: true });
    return status(name);
  }

  /**
   * Once per data folder: bring over the add-on files of the kiosk folder this data was imported
   * from (the import of version ≤1.0.12 left them behind). Only files the build does not already
   * have the same way (same size) and that the data folder does not have yet. Leftover temp files
   * of an interrupted upload are cleaned at the same time.
   */
  async function copyFromOldFolder({ log = () => {} } = {}) {
    if (!editable) return [];
    try {
      for (const f of fs.readdirSync(customDir)) if (f.startsWith(TMP_PREFIX)) fs.rmSync(path.join(customDir, f), { force: true });
    } catch {}
    const doneFile = path.join(dataRoot, COPY_DONE_FILE);
    if (fs.existsSync(doneFile)) return [];
    let from;
    try {
      from = JSON.parse(fs.readFileSync(path.join(dataRoot, ".pocip-data.json"), "utf8")).importedFrom;
    } catch {}
    if (typeof from !== "string" || !from) return [];
    // Old folder not reachable now (drive not plugged in): try again at the next start.
    if (!fs.existsSync(from)) return [];
    const oldDir = path.join(from, "public", "addons");
    let names = [];
    try { names = fs.readdirSync(oldDir).filter(isAddonMediaName); } catch {}
    const copied = [];
    for (const name of names) {
      const src = path.join(oldDir, name);
      const dest = path.join(customDir, name);
      try {
        const st = fs.statSync(src);
        if (!st.isFile() || st.size === 0 || st.size > MAX_ADDON_MEDIA_BYTES || fs.existsSync(dest)) continue;
        const same = builtInDirs.some((d) => { try { return fs.statSync(path.join(d, name)).size === st.size; } catch { return false; } });
        if (same) continue;
        const fd = fs.openSync(src, "r");
        const head = Buffer.alloc(16);
        try { fs.readSync(fd, head, 0, 16, 0); } finally { fs.closeSync(fd); }
        if (mediaProblem(name, sniffMedia(head))) continue;
        fs.mkdirSync(customDir, { recursive: true });
        const tmp = path.join(customDir, `${TMP_PREFIX}${crypto.randomBytes(6).toString("hex")}`);
        try {
          await fs.promises.copyFile(src, tmp);
          fs.renameSync(tmp, dest);
        } finally {
          fs.rmSync(tmp, { force: true });
        }
        copied.push(name);
      } catch (e) {
        log(`Video add-on ${name} tidak tersalin dari folder lama: ${e.message}`);
      }
    }
    fs.mkdirSync(path.dirname(doneFile), { recursive: true });
    fs.writeFileSync(doneFile, JSON.stringify({ copiedFromOldFolderAt: new Date().toISOString(), from, copied }, null, 2), "utf8");
    return copied;
  }

  /**
   * A Mac installed from a .dmg that was built in a folder holding the videos carries them inside the
   * installer's app folder (Resources/app/dist/addons). An update runs another app folder without
   * them, so the kiosk lost its preview videos. The installer's folder stays on the computer: copy
   * every add-on file it has and the running app does not into the data folder, where they survive
   * any update or reinstall. Each file once, so "Pakai bawaan" on one of them is not undone.
   */
  async function copyFromInstaller(installerDir, { log = () => {} } = {}) {
    if (!editable || !installerDir || path.resolve(installerDir) === path.resolve(appDir)) return [];
    const recordFile = path.join(dataRoot, INSTALLER_COPY_FILE);
    let record = {};
    try { record = JSON.parse(fs.readFileSync(recordFile, "utf8")) || {}; } catch {}
    const done = new Set(Array.isArray(record.copied) ? record.copied : []);
    const copied = [];
    for (const dir of [path.join(installerDir, "dist", "addons"), path.join(installerDir, "public", "addons")]) {
      let names = [];
      try { names = fs.readdirSync(dir).filter(isAddonMediaName); } catch {}
      for (const name of names) {
        if (done.has(name) || builtIn(name) || customFile(name)) continue;
        const src = path.join(dir, name);
        try {
          if (!(await copyMedia(src, name))) continue;
          done.add(name);
          copied.push(name);
        } catch (e) {
          log(`Video add-on ${name} tidak tersalin dari aplikasi bawaan installer: ${e.message}`);
        }
      }
    }
    if (copied.length) {
      fs.mkdirSync(path.dirname(recordFile), { recursive: true });
      fs.writeFileSync(recordFile, JSON.stringify({ updatedAt: new Date().toISOString(), from: installerDir, copied: [...done].sort() }, null, 2), "utf8");
    }
    return copied;
  }

  /** Copies one checked media file into the data folder through a temp file. False when skipped. */
  async function copyMedia(src, name) {
    const st = fs.statSync(src);
    if (!st.isFile() || st.size === 0 || st.size > MAX_ADDON_MEDIA_BYTES) return false;
    const fd = fs.openSync(src, "r");
    const head = Buffer.alloc(16);
    try { fs.readSync(fd, head, 0, 16, 0); } finally { fs.closeSync(fd); }
    if (mediaProblem(name, sniffMedia(head))) return false;
    fs.mkdirSync(customDir, { recursive: true });
    const tmp = path.join(customDir, `${TMP_PREFIX}${crypto.randomBytes(6).toString("hex")}`);
    try {
      await fs.promises.copyFile(src, tmp);
      fs.renameSync(tmp, path.join(customDir, name));
    } finally {
      fs.rmSync(tmp, { force: true });
    }
    return true;
  }

  return { customDir, editable, list, status, save, reset, copyFromOldFolder, copyFromInstaller };
}

/**
 * The app folder the installer put on this computer (the .app's Resources/app on a Mac,
 * resources/app next to the .exe on Windows), found from the Electron binary that runs the server.
 * Null outside the desktop app or when it is not there.
 */
export function installerAppDir({ desktop = process.env.POCIP_DESKTOP === "1", execPath = process.execPath, platform = process.platform } = {}) {
  if (!desktop) return null;
  const exeDir = path.dirname(execPath);
  const dir = platform === "darwin" ? path.join(exeDir, "..", "Resources", "app") : path.join(exeDir, "resources", "app");
  return fs.existsSync(path.join(dir, "package.json")) ? path.resolve(dir) : null;
}
