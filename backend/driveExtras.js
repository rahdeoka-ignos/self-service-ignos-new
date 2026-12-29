// "File tambahan": files the owner adds in the panel (ignos-notify, Google Drive → File tambahan),
// e.g. a photo consent letter, that every customer gets in their softcopy folder. The list arrives
// with the panel's `drive` block (backend/driveCloud.js parseDriveCloud, `files`); each file is
// downloaded once to storage/drive-files and a copy goes into every new session folder.
//
// The customer's photos never wait for these: each copy is a job in data/drive-extras.json, done in
// the background and retried until it works or is a day old.
import crypto from "crypto";
import fs from "fs";
import path from "path";
import { writeJsonAtomic } from "./safety.js";

export const EXTRAS_RETRY_MS = 5 * 60_000;
export const EXTRAS_MAX_AGE_MS = 24 * 3_600_000;

const sha256 = (buf) => crypto.createHash("sha256").update(buf).digest("hex");
const extOf = (name) => path.extname(name).toLowerCase();

/** Local copies of the owner's files: <dir>/<id>-<hash>.<ext>, so a replaced file never mixes with the old one. */
export function createExtrasCache({ dir, log = console, label = (file) => `[GDrive] File tambahan "${file.name}"` }) {
  const nameFor = (file) => `${file.id}-${file.sha256.slice(0, 16)}${extOf(file.name)}`;
  const pathFor = (file) => path.join(dir, nameFor(file));
  const warned = new Map(); // file id → last problem, so a lasting one is logged once
  let busy = false;
  return {
    /** The file's local path, or null while it has not been downloaded. */
    path(file) {
      try {
        return fs.statSync(pathFor(file)).size === file.size ? pathFor(file) : null;
      } catch {
        return null;
      }
    },
    /** Downloads what is missing and removes what the owner deleted. One failure does not stop the rest. */
    async sync(files, download) {
      if (busy) return; // a large file can take longer than the minute between settings syncs
      busy = true;
      try {
        await fetchMissing(this.path, files, download);
        removeOthers(files);
      } finally {
        busy = false;
      }
    },
  };

  async function fetchMissing(localPath, files, download) {
    for (const file of files) {
      if (localPath(file)) continue;
      try {
        const buf = await download(file.id);
        if (buf.length !== file.size || sha256(buf) !== file.sha256) throw new Error("isi file tidak cocok");
        fs.mkdirSync(dir, { recursive: true });
        const tmp = `${pathFor(file)}.tmp`;
        fs.writeFileSync(tmp, buf);
        fs.renameSync(tmp, pathFor(file));
        warned.delete(file.id);
        log.log(`${label(file)} diunduh dari panel.`);
      } catch (err) {
        if (warned.get(file.id) !== err.message) log.warn(`${label(file)} belum bisa diunduh: ${err.message}`);
        warned.set(file.id, err.message);
      }
    }
  }

  function removeOthers(files) {
    const keep = new Set(files.map(nameFor));
    let present = [];
    try { present = fs.readdirSync(dir); } catch { /* nothing downloaded yet */ }
    for (const name of present) {
      if (!keep.has(name)) try { fs.rmSync(path.join(dir, name), { force: true }); } catch { /* in use: next round */ }
    }
  }
}

/**
 * jobsFile: data/drive-extras.json.
 * getFiles(): the owner's files now. getPath(file): its local copy, or null.
 * upload(folderId, file, localPath, { again }): puts it in the folder and returns its Drive id
 *   (`again`: an earlier try may have got it there already). allowComments(driveFileId): opens it for comments.
 */
export function createDriveExtras({ jobsFile, getFiles, getPath, upload, allowComments, log = console, now = Date.now }) {
  const read = () => {
    try {
      const list = JSON.parse(fs.readFileSync(jobsFile, "utf8"));
      return Array.isArray(list) ? list : [];
    } catch {
      return [];
    }
  };
  const same = (a, b) => a.folderId === b.folderId && a.fileId === b.fileId;
  // Read again right before every write: a session can add jobs while others are being done.
  const replace = (job, next) => writeJsonAtomic(jobsFile, read().flatMap((j) => (same(j, job) ? (next ? [next] : []) : [j])));
  let running = null;

  async function runOne(job) {
    const file = getFiles().find((f) => f.id === job.fileId);
    if (!file) return replace(job, null); // the owner removed it meanwhile
    if (now() - job.createdAt > EXTRAS_MAX_AGE_MS) {
      log.warn(`[GDrive] File tambahan "${file.name}" tidak terkirim dalam 24 jam, dilewati: ${job.lastError || "tanpa keterangan"}`);
      return replace(job, null);
    }
    const next = { ...job, tries: job.tries + 1 };
    replace(job, next); // counted before the try, so a crash halfway is also looked up next time
    try {
      if (!next.driveFileId) {
        const localPath = getPath(file);
        if (!localPath) throw new Error("file belum diunduh dari panel");
        next.driveFileId = await upload(job.folderId, file, localPath, { again: job.tries > 0 });
        replace(job, next);
      }
      // The folder's own access already covers everything else; a private folder stays private.
      if (file.access === "comment" && job.link === "anyone") await allowComments(next.driveFileId);
      replace(job, null);
    } catch (err) {
      if (Number(err?.code ?? err?.status) === 404) return replace(job, null); // the session folder was deleted in Drive
      if (job.lastError !== err.message) log.warn(`[GDrive] File tambahan "${file.name}" belum terkirim (dicoba lagi): ${err.message}`);
      replace(job, { ...next, lastError: err.message });
    }
  }

  const process = () => (running ??= (async () => {
    const done = [];
    // Jobs added while this runs are picked up too; each is tried once per run.
    for (let job; (job = read().find((j) => !done.some((d) => same(d, j)))); ) {
      done.push(job);
      await runOne(job);
    }
  })().finally(() => { running = null; }));

  return {
    pending: read,
    process,
    /** A session folder was just made: queue the owner's files for it and start sending. */
    add(folderId, link) {
      const jobs = getFiles().map((f) => ({ folderId, fileId: f.id, link, tries: 0, createdAt: now() }));
      if (!jobs.length) return Promise.resolve();
      writeJsonAtomic(jobsFile, [...read(), ...jobs]);
      return process();
    },
  };
}
