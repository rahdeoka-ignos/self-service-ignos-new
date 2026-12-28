// Nama folder sesi di komputer ini, di antrean upload (storage/upload_queue) dan di arsip
// (storage/archive/<tanggal>):
//   - cetak sendiri (print hub mati):  "Dewi - 14.32", nama yang diisi staf saat import + jam mulai sesi (WITA)
//   - multi-device (hub atau booth):   "KIOSK-<id sesi>", seperti sebelumnya
// Dengan nama customer, folder tidak lagi sama dengan id sesi. Id-nya ada di session_info.json.
import fs from "node:fs";
import path from "node:path";
import { safeSegment, witaStamp } from "./boothResults.js";

/** Nama yang belum dipakai di dalam `dir`: "Dewi - 14.32", lalu "Dewi - 14.32 (2)", dan seterusnya. */
export function freeFolderName(dir, name, exists = fs.existsSync) {
  let free = name;
  for (let n = 2; exists(path.join(dir, free)); n++) free = `${name} (${n})`;
  return free;
}

/** Folder antrean milik sesi ini, kalau penyimpanannya pernah dimulai (misalnya server mati di tengah jalan). */
export function findSessionFolder(queueDir, sessionId) {
  let entries = [];
  try { entries = fs.readdirSync(queueDir, { withFileTypes: true }).filter((e) => e.isDirectory()); } catch { return null; }
  if (entries.some((e) => e.name === sessionId)) return sessionId;
  for (const { name } of entries) {
    try {
      if (JSON.parse(fs.readFileSync(path.join(queueDir, name, "session_info.json"), "utf8")).id === sessionId) return name;
    } catch { /* folder tanpa catatan sesi */ }
  }
  return null;
}

/** Id semua sesi yang masih punya folder di antrean. */
export function queuedSessionIds(queueDir) {
  const ids = new Set();
  let entries = [];
  try { entries = fs.readdirSync(queueDir, { withFileTypes: true }).filter((e) => e.isDirectory()); } catch { return ids; }
  for (const { name } of entries) {
    ids.add(name);
    try { ids.add(JSON.parse(fs.readFileSync(path.join(queueDir, name, "session_info.json"), "utf8")).id); } catch { /* folder tanpa catatan sesi */ }
  }
  return ids;
}

/** Folder antrean untuk sesi yang akan disimpan. */
export function sessionFolderName({ queueDir, sessionId, customerName, startedAt, standalone }) {
  const existing = findSessionFolder(queueDir, sessionId);
  if (existing) return existing;
  if (!standalone) return sessionId;
  const { time } = witaStamp(startedAt || new Date());
  return freeFolderName(queueDir, `${safeSegment(customerName, "Customer")} - ${time.slice(0, 5)}`);
}
