// Struk sesi di folder Google Drive customer.
//
// The kiosk screen makes the PDF (src/utils/sessionBill.ts, the format of Admin → Kasir) and hands it
// over here. It is kept in storage/receipts and goes into the session's Drive folder as soon as there
// is one: also after an outage, and again when the queue moved the session to a new folder because the
// studio switched Google accounts (backend/uploadQueue.js). Progress is on the session: `driveReceipt`.
//
// Staff find a copy next to the session's photos, in the upload queue or the archive. It is only a copy:
// the queue uploads the files listed in session_info.json, so the receipt never goes to Drive twice.
// The receipts sent to the receipt printer are in the same storage/receipts (server.js /save-print).
import fs from "node:fs";
import path from "node:path";
import { safeSegment } from "./boothResults.js";
import { findSessionFolder } from "./sessionFolder.js";

export const MAX_RECEIPT_BYTES = 2 * 1024 * 1024;
const KEEP_MS = 30 * 24 * 3600 * 1000;
const WAIT_MS = 5 * 60_000;
const SESSION_ID = /^KIOSK-[a-f0-9-]{36}$/;

/** The staff's A4 sheet of a session (sessionFinish.ts): printed and archived, never for the customer's Drive. */
export const isWorkSheet = (name) => /^struk-tambahan-.*\.pdf$/i.test(name);

/** The Drive folder a session's link points at now, or null while it waits in the local queue. */
export const folderOf = (session) => String(session?.driveWebViewLink || "").match(/\/folders\/([\w-]+)/)?.[1] ?? null;

/** Where a saved session's photos are on this computer: the upload queue, or the archive of its day. Null when gone. */
export function sessionPhotosDir({ queueDir, archiveDir }, session) {
  const queued = findSessionFolder(queueDir, session.id);
  if (queued) return path.join(queueDir, queued);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(session.date)) return null;
  const day = path.join(archiveDir, session.date);
  const archived = findSessionFolder(day, session.id);
  return archived && path.join(day, archived);
}

function receiptName(session) {
  const own = session.customerName && session.customerName !== "Customer" ? session.customerName : session.booking?.name;
  const name = String(own || "").replace(/[\u0000-\u001f\u007f\\/\s]+/g, " ").trim().slice(0, 80);
  // The addition's receipt lies next to the first one, in the same folder.
  if (session.extraOf) return `Struk tambahan - ${[name, session.time].filter(Boolean).join(" ")}.pdf`;
  return name ? `Struk - ${name}.pdf` : "Struk.pdf";
}

/**
 * upload(folderId, { id, name }, localPath, { again }): puts the file in the folder; `again`: an earlier
 * try may have got it there already (gdrive.js uploadExtraFile). ready(): is Google Drive connected?
 * photosDir(session): the folder with this session's photos, for the copy next to them, or null.
 */
export function createSessionReceipts({ dir, getSessions, updateSession, upload, photosDir = () => null, ready = () => true, now = Date.now, log = console }) {
  const fileOf = (id) => path.join(dir, `${id}.pdf`);
  const waitUntil = new Map(); // session id → next try after a failure
  let running = null;

  const waiting = () => getSessions().filter((s) => {
    const folder = s.driveReceipt && folderOf(s);
    return folder && s.driveReceipt.folderId !== folder && (waitUntil.get(s.id) ?? 0) <= now() && fs.existsSync(fileOf(s.id));
  });

  async function send(s) {
    const folderId = folderOf(s);
    const receipt = s.driveReceipt;
    updateSession(s.id, { driveReceipt: { ...receipt, triedIn: folderId } }); // first, so a crash halfway is looked up next time
    try {
      await upload(folderId, { id: `receipt-${s.id}${receipt.paid ? "" : "-bill"}`, name: receipt.name }, fileOf(s.id), { again: receipt.triedIn === folderId });
    } catch (err) {
      // 404: the folder was deleted, or belongs to the Google account used before. Nothing to retry there.
      if (Number(err?.code ?? err?.status) !== 404) {
        waitUntil.set(s.id, now() + WAIT_MS);
        log.warn(`[GDrive] Struk sesi ${s.id} belum terkirim (dicoba lagi): ${err.message}`);
        return;
      }
      log.warn(`[GDrive] Struk sesi ${s.id} dilewati: folder Drive-nya tidak ditemukan.`);
    }
    waitUntil.delete(s.id);
    // A newer receipt may have arrived while this one was on its way: that one still has to go.
    const latest = getSessions().find((x) => x.id === s.id)?.driveReceipt;
    if (latest?.paid === receipt.paid) updateSession(s.id, { driveReceipt: { ...latest, folderId } });
  }

  /** The receipt next to the session's photos. The one for Drive is already safe, so a failure here is only logged. */
  function copyToPhotos(session, name) {
    try {
      const folder = photosDir(session);
      if (folder) fs.copyFileSync(fileOf(session.id), path.join(folder, `${safeSegment(name.replace(/\.pdf$/, ""), "Struk")}.pdf`));
    } catch (err) { log.warn(`[Struk] Salinan struk sesi ${session.id} belum masuk ke folder fotonya: ${err.message}`); }
  }

  function clean() {
    let names = [];
    try { names = fs.readdirSync(dir); } catch { return; }
    for (const name of names) {
      const file = path.join(dir, name);
      try { if (now() - fs.statSync(file).mtimeMs > KEEP_MS) fs.rmSync(file); } catch { /* in use: next round */ }
    }
  }

  const process = () => (running ??= (async () => {
    clean();
    if (!ready()) return;
    const done = new Set();
    for (let s; (s = waiting().find((x) => !done.has(`${x.id}${x.driveReceipt.paid}`))); ) {
      done.add(`${s.id}${s.driveReceipt.paid}`);
      await send(s);
    }
  })().finally(() => { running = null; }));

  return {
    process,
    /** Keeps the receipt of a session. The first one stays; only a paid one replaces one made before payment. */
    keep(session, pdf) {
      if (!SESSION_ID.test(session.id)) throw new Error("ID sesi tidak valid.");
      if (!Buffer.isBuffer(pdf) || pdf.length > MAX_RECEIPT_BYTES || pdf.subarray(0, 5).toString("latin1") !== "%PDF-") throw new Error("File struk tidak valid.");
      const paid = Boolean(session.payment);
      if (session.driveReceipt && (session.driveReceipt.paid || !paid)) return false;
      fs.mkdirSync(dir, { recursive: true });
      const partial = `${fileOf(session.id)}.part`;
      fs.writeFileSync(partial, pdf);
      fs.renameSync(partial, fileOf(session.id));
      waitUntil.delete(session.id);
      const name = receiptName(session);
      updateSession(session.id, { driveReceipt: { paid, name } });
      copyToPhotos(session, name);
      return true;
    },
  };
}
