// Admin → Penyimpanan → "Sisa antrean upload". Only removes what is certainly in Google Drive already (the upload was done,
// moving the folder to the archive failed) and empty folders. A session that is not in Drive yet is kept:
// this folder may be the only place with the customer's photos.
import fs from "node:fs";
import path from "node:path";

/** @returns {{ name: string, sent: boolean }[]} sent: may be removed */
export function listQueue(queueDir) {
  let entries = [];
  try { entries = fs.readdirSync(queueDir, { withFileTypes: true }).filter((e) => e.isDirectory()); } catch { return []; }
  return entries.map(({ name }) => {
    const dir = path.join(queueDir, name);
    let sent = false;
    try {
      const files = fs.readdirSync(dir);
      if (!files.length) sent = true;
      else {
        const { status, files: names, uploadedFiles } = JSON.parse(fs.readFileSync(path.join(dir, "session_info.json"), "utf8"));
        sent = status === "uploaded" && (names || []).every((f) => uploadedFiles?.includes(f));
      }
    } catch { /* unknown content: keep */ }
    return { name, sent };
  });
}

/** isBusy: (folder) => boolean, being saved or uploaded right now. sizeOf: (dir) => bytes. */
export function cleanQueue(queueDir, { isBusy = () => false, sizeOf = () => 0, log = console } = {}) {
  const result = { freedBytes: 0, deletedCount: 0, keptCount: 0 };
  for (const { name, sent } of listQueue(queueDir)) {
    if (isBusy(name)) continue;
    if (!sent) { result.keptCount++; continue; }
    const dir = path.join(queueDir, name);
    try {
      const bytes = sizeOf(dir);
      fs.rmSync(dir, { recursive: true, force: true });
      result.freedBytes += bytes;
      result.deletedCount++;
    } catch (err) {
      log.error(`[Storage] Gagal hapus antrean ${name}: ${err.message}`);
    }
  }
  return result;
}
