// Print history of THIS computer, so staff can see failed prints and print again.
//
// Every /api/save-print that asks for a printer profile is recorded in
// data/print-log.json (git-ignored, per machine). The print file itself is not
// copied: it moves on its own from public/photos → storage/upload_queue/<sesi> →
// storage/archive/<tanggal>/<sesi> as the session is saved and uploaded, and is
// deleted by the storage retention cleanup. findPrintFiles() looks in all three.
//
// `job` points at the print job in the spooler (Windows spooler, CUPS, or the print hub's),
// so Admin → Riwayat Cetak can cancel a print that is still waiting there:
//   { via: "local" | "hub", printerName, jobIds: number[] | null, documentName? }
// jobIds is null while the Windows job id is still being looked up.
import crypto from "crypto";
import fs from "fs";
import path from "path";
import { writeJsonAtomic } from "./safety.js";

export const PRINT_STATUSES = ["submitted", "failed", "skipped", "cancelled"];
const MAX_ENTRIES = 500;

export function createPrintLog({ file, maxEntries = MAX_ENTRIES, now = () => new Date() }) {
  const read = () => {
    try {
      const data = JSON.parse(fs.readFileSync(file, "utf8"));
      return Array.isArray(data.entries) ? data.entries : [];
    } catch {
      return []; // missing or unreadable: start a fresh history
    }
  };

  return {
    /** Newest first. status: one of PRINT_STATUSES or undefined for all. */
    list({ status, limit = 200 } = {}) {
      const entries = read().filter((e) => !status || e.status === status);
      return entries.slice(0, Math.max(1, Math.min(Number(limit) || 200, MAX_ENTRIES)));
    },
    get(id) {
      return read().find((e) => e.id === id) || null;
    },
    /** Never throws: a broken history must not break printing. */
    record({ filename, label, productType, copies, status, error = null, reprintOf = null, branch = null, job = null }) {
      try {
        const entry = {
          id: crypto.randomUUID(),
          at: now().toISOString(),
          filename,
          label: label || null,
          productType,
          copies: Number.isInteger(copies) ? copies : null,
          status,
          error: error ? String(error).slice(0, 400) : null,
          reprintOf,
          branch,
          job,
        };
        writeJsonAtomic(file, { version: 1, entries: [entry, ...read()].slice(0, maxEntries) });
        return entry;
      } catch (err) {
        console.error("[print-log] Gagal mencatat riwayat cetak:", err.message);
        return null;
      }
    },
    /** Change fields of one entry (id and time stay). Returns the updated entry, or null. */
    update(id, patch) {
      try {
        const entries = read();
        const index = entries.findIndex((e) => e.id === id);
        if (index < 0) return null;
        const { id: _id, at: _at, ...rest } = patch || {};
        entries[index] = { ...entries[index], ...rest };
        writeJsonAtomic(file, { version: 1, entries });
        return entries[index];
      } catch (err) {
        console.error("[print-log] Gagal memperbarui riwayat cetak:", err.message);
        return null;
      }
    },
  };
}

const safeReaddir = (dir, opts) => {
  try {
    return fs.readdirSync(dir, opts);
  } catch {
    return [];
  }
};

/**
 * Map of filename → current path for every print file still on disk.
 * Newer locations win when a name exists twice (photos, then queue, then newest archive day).
 */
export function findPrintFiles({ photosDir, queueDir, archiveDir }) {
  const found = new Map();
  const add = (dir) => {
    for (const ent of safeReaddir(dir, { withFileTypes: true })) {
      if (ent.isFile() && !found.has(ent.name)) found.set(ent.name, path.join(dir, ent.name));
    }
  };
  add(photosDir);
  for (const session of safeReaddir(queueDir, { withFileTypes: true })) {
    if (session.isDirectory()) add(path.join(queueDir, session.name));
  }
  const days = safeReaddir(archiveDir, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort()
    .reverse();
  for (const day of days) {
    for (const session of safeReaddir(path.join(archiveDir, day), { withFileTypes: true })) {
      if (session.isDirectory()) add(path.join(archiveDir, day, session.name));
    }
  }
  return found;
}

/** Validated number of copies for a reprint (1–20). */
export function reprintCopies(raw, fallback = 1) {
  const copies = raw === undefined || raw === null || raw === "" ? fallback : Number(raw);
  if (!Number.isInteger(copies) || copies < 1 || copies > 20) throw new Error("Jumlah salinan cetak ulang harus 1–20.");
  return copies;
}
