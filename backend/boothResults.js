// "Hasil booth" on the cashier computer (the print hub): every print a booth sends to the hub is
// also kept as a file, so the studio has one backup of all booths' results in one folder:
//
//   <folder>/<YYYY-MM-DD>/<Nama booth>/<Nama customer> <HH.mm>/<HH.mm.ss>-<produk>-<acak>.<ext>
//
// (date and time in WITA; the customer folder is the name the staff typed at import and the time the
// session started, like the Google Drive softcopy folder. Booths on an older version send no customer:
// their prints go straight into the booth's folder.)
//
// The folder is chosen by the owner (Admin → Riwayat Cetak), default "Pictures/Pocip Hasil Booth"
// in the user's home folder, and is never cleaned by the storage retention: it is the backup.
// The setting lives in data/booth-results.json of this computer only.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { writeJsonAtomic } from "./safety.js";

export const DEFAULT_FOLDER_NAME = "Pocip Hasil Booth";
const TIME_ZONE = "Asia/Makassar"; // WITA

export function defaultResultsFolder(home = os.homedir()) {
  return path.join(home, "Pictures", DEFAULT_FOLDER_NAME);
}

/** A name that is safe as one folder or file name part on Windows and macOS. */
export function safeSegment(name, fallback = "Booth", max = 40) {
  const clean = String(name ?? "")
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, "-")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^[.\s]+|[.\s]+$/g, "")
    .slice(0, max)
    .trim();
  if (!clean || /^(con|prn|aux|nul|com\d|lpt\d)$/i.test(clean)) return fallback;
  return clean;
}

/** { day: "2026-12-04", time: "14.05.09" } of `date` in WITA. */
export function witaStamp(date = new Date()) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-GB", {
    timeZone: TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
  }).formatToParts(date).map((p) => [p.type, p.value]));
  return { day: `${parts.year}-${parts.month}-${parts.day}`, time: `${parts.hour}.${parts.minute}.${parts.second}` };
}

/**
 * The folder of one customer's prints: { day: "2026-12-09", name: "Dewi 14.32" } from the name the
 * staff typed at import and the start of the session (WITA). No name (a session "hanya add-on")
 * gives "Customer 14.32".
 */
export function customerFolder({ name, startedAt } = {}) {
  const at = startedAt instanceof Date && !Number.isNaN(startedAt.getTime()) ? startedAt : new Date();
  const { day, time } = witaStamp(at);
  return { day, name: `${safeSegment(name, "Customer")} ${time.slice(0, 5)}` };
}

const fail = (status, message) => Object.assign(new Error(message), { status });

/**
 * @param {object} o
 * @param {string} o.configFile     data/booth-results.json
 * @param {string} [o.defaultFolder]
 */
export function createBoothResults({ configFile, defaultFolder = defaultResultsFolder(), now = () => new Date() }) {
  const readConfig = () => {
    try {
      const data = JSON.parse(fs.readFileSync(configFile, "utf8"));
      return typeof data.folder === "string" && path.isAbsolute(data.folder) ? data : {};
    } catch {
      return {};
    }
  };

  function config() {
    const { folder } = readConfig();
    return { folder: folder || defaultFolder, isDefault: !folder, defaultFolder };
  }

  /** Check that `dir` can hold the backup: absolute, creatable, writable. Throws with an Indonesian message. */
  function checkFolder(dir) {
    try {
      fs.mkdirSync(dir, { recursive: true });
      const probe = path.join(dir, `.pocip-cek-${crypto.randomBytes(4).toString("hex")}`);
      fs.writeFileSync(probe, "ok");
      fs.rmSync(probe, { force: true });
    } catch (err) {
      throw fail(400, `Folder tidak bisa dipakai (${err.code || err.message}). Pilih folder lain atau periksa izinnya.`);
    }
  }

  /** Change the folder; empty = back to the default. Earlier copies stay where they are. */
  function setFolder(folder) {
    const raw = String(folder ?? "").trim();
    if (!raw) {
      writeJsonAtomic(configFile, { folder: null, updatedAt: now().toISOString() });
      return config();
    }
    if (raw.length > 400 || !path.isAbsolute(raw)) throw fail(400, "Tulis alamat folder lengkap, misalnya D:\Hasil Booth atau /Users/nama/Pictures/Hasil Booth.");
    const dir = path.resolve(raw);
    checkFolder(dir);
    writeJsonAtomic(configFile, { folder: dir, updatedAt: now().toISOString() });
    return config();
  }

  /** The folder, created when missing (for "Buka folder"). */
  function ensureFolder() {
    const { folder } = config();
    fs.mkdirSync(folder, { recursive: true });
    return folder;
  }

  /**
   * Copy one print file a booth sent. Resolves to the absolute path of the copy. Rejects when the
   * folder cannot be written: the caller still prints (a full disk must not stop the booth).
   */
  async function save(srcPath, { booth, productType, at = now(), customer } = {}) {
    const { day, time } = witaStamp(at);
    // A booth sends who the print is for: each customer gets a folder "<Nama> <HH.mm>" (WITA,
    // the session's start) inside the booth's folder of the session's day. Older booths send nothing: flat, as before.
    const folder = customer ? customerFolder(customer) : null;
    const dir = folder
      ? path.join(config().folder, folder.day, safeSegment(booth, "Booth"), folder.name)
      : path.join(config().folder, day, safeSegment(booth, "Booth"));
    await fs.promises.mkdir(dir, { recursive: true });
    const ext = (path.extname(srcPath).toLowerCase().match(/^\.(png|jpe?g|webp|pdf)$/) || [".png"])[0];
    const name = `${time}-${safeSegment(productType, "cetak", 30).replace(/ /g, "-")}-${crypto.randomBytes(3).toString("hex")}${ext}`;
    const target = path.join(dir, name);
    await fs.promises.copyFile(srcPath, target, fs.constants.COPYFILE_EXCL);
    return target;
  }

  return { config, setFolder, ensureFolder, save };
}
