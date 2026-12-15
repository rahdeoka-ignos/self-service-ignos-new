import fs from "node:fs";
import path from "node:path";
import { childPath, writeJsonAtomic } from "./safety.js";
import { freeFolderName } from "./sessionFolder.js";
import { uploadErrorReason } from "./queueJob.js";

/**
 * deleteUploaded: () => boolean. True on a booth that sends its prints to a print hub and whose
 * owner turned on "Hapus foto setelah terunggah" (Admin → Penyimpanan): once every file of the
 * session is in Google Drive, those files are removed from this computer. Files that were not
 * uploaded (the owner's "Isi upload" choice) and session_info.json stay in the archive.
 */
export function createQueueUploader({ queueDir, archiveDir, createFolder, uploadFiles, updateSession, deleteUploaded = () => false, io = fs }) {
  const active = new Set();
  async function uploadQueuedSession(folderName, onProgress) {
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
      if (!meta.driveFolder) {
        // Branch recorded when the session was saved, so a late retry still lands in the right cabang.
        // Same time as the customer's folder of prints: when the session started on the kiosk.
        const startedAt = meta.sessionStartedAt ? new Date(meta.sessionStartedAt) : null;
        meta.driveFolder = await createFolder(meta.customerName, { branch: meta.branch || null,
          ...(startedAt && !Number.isNaN(startedAt.getTime()) ? { now: startedAt } : {}) });
        save();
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
      save();
      updateSession(meta.id, {
        driveFolderName: meta.driveFolder.folderName, driveWebViewLink: meta.driveFolder.webViewLink,
        driveStatus: "uploaded", driveError: null,
      });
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
        updateSession(meta.id, { driveStatus: meta.status === "uploaded" ? "archive_pending" : "upload_failed", driveError: uploadErrorReason(error) });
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
