// Nama customer yang diisi staf saat import foto (kamera, upload manual, atau kiriman dari kasir).
// Disimpan di data/current-customer.json milik komputer yang galerinya diganti, lalu dibaca kiosk
// saat sesi customer dimulai. Nama ini menjadi nama folder di semua tempat:
//   - Google Drive softcopy:     "IGNOS STUDIO - 14.32 (Dewi)"
//   - Hasil Booth di pusat print: "<tanggal>/<Booth 1>/Dewi 14.32/…"
// Jam diambil dari awal sesi customer di booth (WITA), sehingga folder di Drive dan di MacBook cocok.
import fs from "node:fs";
import { writeJsonAtomic } from "./safety.js";

export const CUSTOMER_NAME_MAX = 40;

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
 * Simpan dan baca nama customer galeri saat ini.
 * @param {{ file: string, now?: () => Date }} o
 */
export function createCurrentCustomer({ file, now = () => new Date() }) {
  function get() {
    try {
      const data = JSON.parse(fs.readFileSync(file, "utf8"));
      const name = cleanCustomerName(data?.name);
      return name ? { name, importedAt: typeof data.importedAt === "string" ? data.importedAt : null, source: data.source || null } : { name: "", importedAt: null, source: null };
    } catch {
      return { name: "", importedAt: null, source: null };
    }
  }
  /** Ganti nama galeri (dipanggil setelah import berhasil). Nama kosong menghapus nama lama. */
  function set(name, { source = "import" } = {}) {
    const clean = cleanCustomerName(name);
    const record = { name: clean, importedAt: now().toISOString(), source: String(source || "import").slice(0, 60) };
    writeJsonAtomic(file, record);
    return record;
  }
  return { get, set };
}
