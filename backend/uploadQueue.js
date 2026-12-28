import fs from "node:fs";
import path from "node:path";
import { childPath, writeJsonAtomic } from "./safety.js";
import { freeFolderName } from "./sessionFolder.js";
import { uploadErrorReason } from "./queueJob.js";

export const WAITS_FOR_FIRST = "Menunggu sesi pertama customer ini terunggah.";

/**
 * deleteUploaded: () => boolean. True on a booth that sends its prints to a print hub and whose
 * owner turned on "Hapus foto setelah terunggah" (Admin → Penyimpanan): once every file of the
 * session is in Google Drive, those files are removed from this computer. Files that were not
 * uploaded (the owner's "Isi upload" choice) and session_info.json stay in the archive.
 *
 * folderUsable: (folderId) => Promise<boolean>. A waiting session remembers its Drive folder. When the
 * studio has switched to another Google account since (the old Drive was full), that folder refuses new
 * files, so the session gets a new folder with ALL its files: the customer needs one complete link.
 * onLinkChanged: (sessionId) => void, once that new folder is complete.
 *
 * firstFolder: (sessionId) => { folder, queued }. An addition to a finished session (backend/sessionExtras.js)
 * goes into the folder of that first session, and waits while the first one has none.
 */
export function createQueueUploader({ queueDir, archiveDir, createFolder, uploadFiles, updateSession, deleteUploaded = () => false,
  folderUsable = async () => true, onLinkChanged = () => {}, firstFolder = () => ({ folder: null, queued: false }), io = fs }) {
  const active = new Set();
  /** newFolder: the Drive folder was made a moment ago for this very upload; no need to check it. */
  async function uploadQueuedSession(folderName, onProgress, { newFolder = false } = {}) {
    const folder = childPath(queueDir, folderName);
    if (active.has(folder)) throw new Error("Sesi ini sedang diunggah. Tunggu proses selesai.");
    active.add(folder);
    const metaPath = path.join(folder, "session_info.json");
    let meta;
    try {
      meta = JSON.parse(io.readFileSync(metaPath, "utf8"));
      if (meta.status === "staging") throw new Error("Sesi belum selesai disiapkan. Coba simpan sesi kembali dari kiosk; foto tetap tersimpan lokal.");
      const save = () => writeJsonAtomic(metaPath, meta);
      const names = meta.files ?? io.readdirSync(folder).filter((f) => /\.(jpg|jpeg|png|webp|pdf)$/i.test(f));
      meta.files = names;
      const first = meta.extraOf ? firstFolder(meta.extraOf) : null;
      const isNew = first?.folder && first.folder.folderId !== meta.driveFolder?.folderId && !meta.oldDriveFolders?.some((f) => f.folderId === first.folder.folderId);
      if (isNew && !meta.uploadedFiles?.length) meta.driveFolder = first.folder;
      const oldFolder = meta.driveFolder;
      // Everything already uploaded (only archiving failed): the old folder is complete, keep it.
      const unfinished = names.some((name) => !meta.uploadedFiles?.includes(name));
      const replaceFolder = Boolean(oldFolder) && !newFolder && unfinished && !(await folderUsable(oldFolder.photosFolderId || oldFolder.folderId));
      if ((!oldFolder || replaceFolder) && first?.queued) throw Object.assign(new Error(WAITS_FOR_FIRST), { waiting: true });
      if (!oldFolder || replaceFolder) {
        // Branch recorded when the session was saved, so a late retry still lands in the right cabang.
        // Same time as the customer's folder of prints: when the session started on the kiosk.
        const time = meta.sessionStartedAt || meta.timestamp; // unknown start: when it was saved
        const startedAt = time ? new Date(time) : null;
        meta.driveFolder = await createFolder(meta.customerName, { branch: meta.branch || null,
          ...(startedAt && !Number.isNaN(startedAt.getTime()) ? { now: startedAt } : {}) });
        if (replaceFolder) {
          console.log(`[GDrive] Folder lama sesi ${folderName} tidak bisa dipakai lagi; semua file diunggah ke folder baru.`);
          meta.oldDriveFolders = [...(meta.oldDriveFolders || []), oldFolder];
          meta.uploadedFiles = [];
          meta.linkChanged = true;
        }
        save();
        if (replaceFolder) updateSession(meta.id, { driveFolderName: meta.driveFolder.folderName, driveWebViewLink: meta.driveFolder.webViewLink });
      }
      meta.uploadedFiles ??= [];
      const pending = names.filter((name) => !meta.uploadedFiles.includes(name));
      await uploadFiles(pending.map((name) => childPath(folder, name)), meta.driveFolder.photosFolderId || meta.driveFolder.folderId,
        async (_count, _total, name, status) => {
          if (status === "done") {
            meta.uploadedFiles.push(name);
            save();
          }
          if (onProgress) await onProgress(meta.uploadedFiles.length, names.length, name, status);
        });
      if (meta.uploadedFiles.length !== names.length) throw new Error("Sebagian file belum terunggah. Antrean lokal dipertahankan.");
      meta.status = "uploaded";
      const linkChanged = meta.linkChanged === true;
      delete meta.linkChanged;
      save();
      updateSession(meta.id, {
        driveFolderName: meta.driveFolder.folderName, driveWebViewLink: meta.driveFolder.webViewLink,
        driveStatus: "uploaded", driveError: null,
      });
      if (linkChanged) onLinkChanged(meta.id);
      const date = /^\d{4}-\d{2}-\d{2}$/.test(meta.date) ? meta.date : new Date().toISOString().slice(0, 10);
      const dateDir = childPath(archiveDir, date);
      io.mkdirSync(dateDir, { recursive: true });
      // If archiving fails, keep the queue and its completed-file manifest for retry.
      // Two customers may share a name and a minute: "Dewi - 14.32 (2)".
      const archived = childPath(dateDir, freeFolderName(dateDir, folderName));
      io.renameSync(folder, archived);
      let localDeleted = 0;
      if (names.length && deleteUploaded()) localDeleted = removeUploaded(archived, meta, io, updateSession);
      return { folderResult: meta.driveFolder, filesUploaded: names.length, localDeleted };
    } catch (error) {
      if (meta) {
        updateSession(meta.id, { driveStatus: error.waiting ? "queued" : meta.status === "uploaded" ? "archive_pending" : "upload_failed", driveError: uploadErrorReason(error) });
      }
      throw error;
    } finally {
      active.delete(folder);
    }
  }
  /** Is this queue folder being uploaded right now? */
  uploadQueuedSession.isActive = (folderName) => active.has(path.resolve(queueDir, folderName));
  return uploadQueuedSession;
}

/** Removes the session's uploaded files from its archive folder; the upload itself already succeeded. */
function removeUploaded(archived, meta, io, updateSession) {
  const removed = [];
  for (const name of meta.uploadedFiles) {
    try {
      io.unlinkSync(childPath(archived, name));
      removed.push(name);
    } catch (err) {
      if (err?.code === "ENOENT") removed.push(name);
      else console.warn(`[GDrive] ${name} tidak bisa dihapus dari booth setelah terunggah: ${err.message}`);
    }
  }
  meta.localDeleted = removed;
  meta.localDeletedAt = new Date().toISOString();
  try {
    writeJsonAtomic(path.join(archived, "session_info.json"), meta);
  } catch { /* the files are gone either way; the note is only for the archive list */ }
  updateSession(meta.id, { localFilesDeleted: removed.length });
  console.log(`[GDrive] ${removed.length} file sesi dihapus dari booth ini (sudah ada di Google Drive).`);
  return removed.length;
}
