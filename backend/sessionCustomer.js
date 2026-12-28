// Nama customer yang diisi staf saat import foto (kamera, upload manual, atau kiriman dari kasir).
// Disimpan di data/current-customer.json milik komputer yang galerinya diganti, lalu dibaca kiosk
// saat sesi customer dimulai. Nama ini menjadi nama folder di semua tempat:
//   - Google Drive softcopy:     "IGNOS STUDIO - 14.32 (Dewi)"
//   - Hasil Booth di pusat print: "<tanggal>/<Booth 1>/Dewi 14.32/…"
// Jam diambil dari awal sesi customer di booth (WITA), sehingga folder di Drive dan di MacBook cocok.
import fs from "node:fs";
import { writeJsonAtomic } from "./safety.js";

export const CUSTOMER_NAME_MAX = 40;
/** `source` of a name that ended because other photos arrived in the gallery. */
export const GALLERY_CHANGED = "galeri berubah";

/** Rapikan nama ketikan staf: tanpa "@" di depan, spasi tunggal, tanpa karakter kontrol, maksimal 40 huruf. */
export function cleanCustomerName(name) {
  return String(name ?? "")
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/^[\s@]+/, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, CUSTOMER_NAME_MAX)
    .trim();
}

/** Nama wajib saat import: melempar error berstatus 400 dengan pesan Indonesia kalau kosong. */
export function requireCustomerName(name) {
  const clean = cleanCustomerName(name);
  if (!clean) throw Object.assign(new Error("Isi nama customer dulu sebelum import foto."), { status: 400 });
  return clean;
}

/** Waktu awal sesi dari kiosk (ISO atau angka ms). null kalau tidak sah atau terlalu jauh dari sekarang. */
export function parseSessionStart(value, now = new Date()) {
  if (value === undefined || value === null || value === "") return null;
  const date = new Date(/^\d+$/.test(String(value)) ? Number(value) : String(value));
  if (Number.isNaN(date.getTime())) return null;
  // Sesi kiosk tidak pernah lebih dari sehari; jam yang aneh (jam booth salah) tidak dipakai.
  if (Math.abs(now.getTime() - date.getTime()) > 36 * 3600 * 1000) return null;
  return date;
}

/**
 * Masih galeri yang sama dengan saat import? Nama customer hanya berlaku untuk foto yang diimpor
 * bersamanya: galeri kosong (dikosongkan admin, atau dipindah ke antrean upload saat sesi selesai)
 * atau ada foto yang tidak ikut import (hot folder, Lightroom, salin manual) berarti customer lain.
 * Foto yang hilang sebagian tidak masalah.
 * @param {string[]|undefined} recorded foto galeri saat import (plus file cetak sesi itu)
 * @param {string[]} current foto galeri sekarang
 */
export function galleryStillMatches(recorded, current) {
  if (!Array.isArray(recorded) || !current.length) return false;
  const known = new Set(recorded);
  return current.every((name) => known.has(name));
}

/**
 * Simpan dan baca nama customer galeri saat ini.
 * listPhotos: daftar foto di galeri. Bila diberikan, nama habis begitu galeri berubah di luar import
 * (lihat galleryStillMatches).
 * @param {{ file: string, now?: () => Date, listPhotos?: () => string[] }} o
 */
export function createCurrentCustomer({ file, now = () => new Date(), listPhotos }) {
  const EMPTY = { name: "", importedAt: null, source: null };
  const read = () => {
    try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return null; }
  };
  function get() {
    const data = read();
    const name = cleanCustomerName(data?.name);
    if (!name) return { ...EMPTY };
    if (listPhotos && !galleryStillMatches(data.photos, listPhotos())) {
      // Simpan bahwa nama sudah habis, supaya tidak hidup lagi kalau fotonya kebetulan kembali.
      try { writeJsonAtomic(file, { name: "", importedAt: now().toISOString(), source: GALLERY_CHANGED }); } catch {}
      return { ...EMPTY };
    }
    return { name, importedAt: typeof data.importedAt === "string" ? data.importedAt : null, source: data.source || null, ...(data.booking ? { booking: data.booking } : {}) };
  }
  /** Ganti nama galeri (dipanggil setelah import berhasil). Nama kosong menghapus nama lama. `booking`: booking web customer ini. */
  function set(name, { source = "import", booking = null } = {}) {
    const clean = cleanCustomerName(name);
    const record = { name: clean, importedAt: now().toISOString(), source: String(source || "import").slice(0, 60) };
    if (clean && booking) record.booking = booking;
    if (clean && listPhotos) record.photos = listPhotos();
    writeJsonAtomic(file, record);
    return record;
  }
  /** File cetak sesi ini ditulis ke folder galeri: itu bukan foto customer lain. */
  function keepFile(fileName) {
    const data = read();
    if (!cleanCustomerName(data?.name) || !Array.isArray(data.photos) || data.photos.includes(fileName)) return;
    writeJsonAtomic(file, { ...data, photos: [...data.photos, String(fileName)] });
  }
  /** The record as it is on disk, and putting it back later (backend/sessionExtras.js). */
  const snapshot = () => read();
  const restore = (record) => writeJsonAtomic(file, record || { name: "", importedAt: now().toISOString(), source: null });
  return { get, set, keepFile, snapshot, restore };
}
