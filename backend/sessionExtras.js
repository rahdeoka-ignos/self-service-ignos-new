// "Tambahan customer": a customer whose session is finished comes back and buys something more.
//
// The finished session is never opened again: its receipt is made and may already be counted. The
// addition is a session of its own (`addonsOnly`, with `extraOf`: the id of the first one), under the
// same name, and what it makes goes into the Google Drive folder the customer already has.
//
// Add-ons need the customer's photos, but the gallery is emptied when a session ends. open() lends the
// photos of the first session (upload queue or archive) to the gallery as copies. Photos that were
// waiting there for the next customer are set aside in storage/session-extra and come back on close(),
// with their name and booking. data/session-extra.json says a loan is running, also through a restart.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { prepareGallery, publishGallery } from "./photoTransfer.js";
import { childPath, writeJsonAtomic } from "./safety.js";
import { GALLERY_CHANGED } from "./sessionCustomer.js";
import { sessionPhotosDir, folderOf } from "./sessionReceipts.js";

export const EXTRA_SOURCE = "tambahan";
const IMAGE = /\.(jpe?g|png|webp)$/i;
const SESSION_ID = /^KIOSK-[a-f0-9-]{36}$/;

const readJson = (file) => { try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return null; } };
const images = (dir) => { try { return fs.readdirSync(dir).filter((f) => !f.startsWith(".") && IMAGE.test(f)); } catch { return []; } };

/** The customer's name on a session: typed at import, or the one of the booking. Empty when nobody gave one. */
export const nameOf = (s) => (s.customerName && s.customerName !== "Customer" ? s.customerName : s.booking?.name || "");

/** The first session of a visit, by its id or the id of one of its additions. Null when it is not on this computer. */
export function firstSession(sessions, id) {
  if (!SESSION_ID.test(String(id || ""))) return null;
  const s = sessions.find((x) => x.id === id);
  if (!s || s.source === "cashier") return null;
  return s.extraOf ? sessions.find((x) => x.id === s.extraOf) || null : s;
}

/**
 * The Drive folder of a first session, for its additions: { folder, queued }. `folder` is null when it
 * has none (yet); `queued`: its own photos still wait for Google Drive, so it may get one, or another one.
 */
export function sharedDriveFolder({ queueDir, archiveDir }, first) {
  if (!first) return { folder: null, queued: false };
  const dir = sessionPhotosDir({ queueDir, archiveDir }, first);
  const queued = Boolean(dir) && path.dirname(dir) === path.resolve(queueDir);
  const known = dir && readJson(path.join(dir, "session_info.json"))?.driveFolder;
  if (known?.folderId) return { folder: known, queued };
  const folderId = folderOf(first);
  return { folder: folderId ? { folderId, folderName: first.driveFolderName || "", webViewLink: first.driveWebViewLink } : null, queued };
}

/**
 * @param {{ stateFile: string, workDir: string, photosDir: string, thumbsDir: string, queueDir: string, archiveDir: string, backupsDir: string,
 *   getSessions: () => object[], currentCustomer: object, log?: Console }} o
 * backupsDir: where imports keep the gallery they replaced (backend/importBackups.js cleans it).
 */
export function createSessionExtras({ stateFile, workDir, photosDir, thumbsDir, queueDir, archiveDir, backupsDir, getSessions, currentCustomer, log = console }) {
  const parked = path.join(workDir, "parked");
  const state = () => { const s = readJson(stateFile); return s && typeof s.id === "string" ? s : null; };
  /** Is the gallery still the one that was lent? Not after an import; photos that arrived on their own only end the name. */
  const mine = (loan) => {
    const source = currentCustomer.snapshot()?.source;
    return source === EXTRA_SOURCE || (source === GALLERY_CHANGED && images(photosDir).some((f) => loan.borrowed?.includes(f)));
  };

  /** The camera photos of a visit that are still on this computer, without the prints made from them. */
  function photosOf(first, all = getSessions(), dirOf = (s) => sessionPhotosDir({ queueDir, archiveDir }, s)) {
    for (const s of [first, ...all.filter((x) => x.extraOf === first.id)]) {
      const dir = dirOf(s);
      if (!dir) continue;
      const prints = new Set(readJson(path.join(dir, "session_info.json"))?.printFiles || []);
      const names = images(dir).filter((f) => !prints.has(f));
      if (names.length) return names.map((name) => ({ path: path.join(dir, name), destName: name }));
    }
    return [];
  }

  /** Photos of this customer that staff imported again: they are in the gallery already. */
  function inGallery(first) {
    const name = nameOf(first).toLowerCase();
    return name && !state() && currentCustomer.get().name.toLowerCase() === name ? images(photosDir) : [];
  }

  async function lend(first, files) {
    fs.rmSync(workDir, { recursive: true, force: true });
    const prepared = await prepareGallery({ files, workDir, photosDir, clearExisting: true,
      copy: async (to) => { for (const f of files) await fs.promises.copyFile(f.path, childPath(to, f.destName)); } });
    writeJsonAtomic(stateFile, { id: first.id, borrowed: files.map((f) => f.destName), before: currentCustomer.snapshot() });
    try { publishGallery({ photosDir, thumbsDir, ...prepared, backupDir: parked }); }
    catch (err) { fs.rmSync(stateFile, { force: true }); throw err; }
  }

  async function open(first) {
    close();
    const own = inGallery(first);
    let files = photosOf(first);
    if (!files.length && own.length) {
      writeJsonAtomic(stateFile, { id: first.id, borrowed: own, before: currentCustomer.snapshot(), inPlace: true });
    } else {
      try { await lend(first, files); }
      catch (err) {
        // The upload may have moved the session from the queue to the archive while it was copied.
        if (err.code !== "ENOENT") throw err;
        files = photosOf(first);
        await lend(first, files);
      }
    }
    currentCustomer.set(nameOf(first), { source: EXTRA_SOURCE });
    return { photos: files.length || own.length };
  }

  /** Prints of an addition the customer did not finish. */
  function keepPrints(first, dir, names) {
    if (!names.length) return;
    const to = (first && sessionPhotosDir({ queueDir, archiveDir }, first)) || path.join(backupsDir, crypto.randomUUID(), "previous-gallery", "photos");
    fs.mkdirSync(to, { recursive: true });
    for (const name of names) fs.renameSync(path.join(dir, name), path.join(to, name));
  }

  /** Ends the loan: the borrowed copies go, and what was set aside comes back. Returns whether there was one. */
  function close({ done = false } = {}) {
    const loan = state();
    if (!loan) return false;
    const borrowed = new Set(loan.borrowed || []);
    const prints = new Set(loan.prints || []);
    if (loan.inPlace) {
      // Imported again by staff. Not finished: the photos stay, for another try. Finished: they moved with the session.
      if (mine(loan)) currentCustomer.restore(done ? null : loan.before);
    } else if (mine(loan)) {
      const out = path.join(workDir, "out");
      for (const name of ["photos", "thumbs"]) fs.mkdirSync(path.join(parked, name), { recursive: true });
      publishGallery({ photosDir, thumbsDir, stagePhotos: path.join(parked, "photos"), stageThumbs: path.join(parked, "thumbs"), backupDir: out });
      currentCustomer.restore(loan.before);
      const left = path.join(out, "photos");
      try {
        const names = fs.readdirSync(left).filter((f) => !borrowed.has(f));
        // Photos that arrived meanwhile (camera folder, copied by hand) are of the next customer: they stay.
        for (const name of names.filter((f) => !prints.has(f))) {
          for (const [from, to] of [[left, photosDir], [path.join(out, "thumbs"), thumbsDir]]) {
            if (fs.existsSync(path.join(from, name)) && !fs.existsSync(path.join(to, name))) fs.renameSync(path.join(from, name), path.join(to, name));
          }
        }
        keepPrints(firstSession(getSessions(), loan.id), left, names.filter((f) => prints.has(f)));
      } catch (err) { log.warn(`[Tambahan] File yang tersisa di galeri tidak bisa dipindah: ${err.message}`); return finish(false); }
    } else {
      // Photos of another customer were imported meanwhile: they stay, like after any import.
      for (const name of borrowed) for (const dir of [photosDir, thumbsDir]) fs.rmSync(path.join(dir, name), { force: true });
      if (images(path.join(parked, "photos")).length) {
        const to = path.join(backupsDir, crypto.randomUUID());
        fs.mkdirSync(to, { recursive: true });
        fs.renameSync(parked, path.join(to, "previous-gallery"));
      }
    }
    return finish(true);
  }
  function finish(clean) {
    fs.rmSync(stateFile, { force: true });
    if (clean) try { fs.rmSync(workDir, { recursive: true, force: true }); } catch { /* in use: the next loan clears it */ }
    return true;
  }

  // One at a time: the home screen may close a loan while the next one is being prepared.
  let turn = Promise.resolve();
  const queue = (job) => { const run = turn.then(job); turn = run.catch(() => {}); return run; };

  return {
    open: (first) => queue(() => open(first)),
    close: (o) => queue(() => close(o)),
    active: () => state() !== null,
    /** (first) => how many photos an addition of this session would start with. Reads the folders once for a whole list. */
    photoCounter() {
      const all = getSessions();
      const found = new Map(); // folder with sessions → id → its folder
      const look = (dir) => {
        if (!found.has(dir)) {
          let names = [];
          try { names = fs.readdirSync(dir); } catch { /* nothing saved there yet */ }
          found.set(dir, new Map(names.map((n) => [readJson(path.join(dir, n, "session_info.json"))?.id, path.join(dir, n)])));
        }
        return found.get(dir);
      };
      const dirOf = (s) => look(queueDir).get(s.id) ?? look(path.join(archiveDir, String(s.date))).get(s.id) ?? null;
      return (first) => photosOf(first, all, dirOf).length || inGallery(first).length;
    },
    /**
     * Whose file is this one in the gallery, now that the addition is being saved? "print": made by the
     * addition; "photo": imported again for it, kept with it; null: a borrowed copy, or not of this customer.
     */
    fileKind(name, isPrintFile) {
      const loan = state();
      if (isPrintFile || loan?.prints?.includes(name)) return "print";
      return loan?.inPlace && mine(loan) && loan.borrowed.includes(name) ? "photo" : null;
    },
    /** A print was written into the gallery folder: with an addition running, it belongs to that. */
    keepPrint(name) {
      const loan = state();
      if (loan && !loan.prints?.includes(name)) writeJsonAtomic(stateFile, { ...loan, prints: [...(loan.prints || []), name] });
    },
  };
}
