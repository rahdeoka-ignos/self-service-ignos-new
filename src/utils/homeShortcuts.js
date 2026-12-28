// Layar awal menampilkan Photo Studio dan Photo Box saja. Layanan lain dari web booking (Polkadot,
// Photobox Large) ditanyakan sesudah kartunya dipilih; Add-ons dan Pas Foto ada di menu samar di
// pojok kiri bawah.
//
// Add-ons dari shortcut adalah sesi "hanya add-on" (`addonsOnly`): tidak ada harga sesi dasar,
// tidak ada print reguler; pelanggan hanya membayar add-on yang dipilih. Pas Foto yang dijual lewat
// web booking punya harga dan struk. Tanpa itu halamannya dibuka apa adanya (mencetak tanpa struk).

const isPasFoto = (s) => s?.kind === "pasfoto";

/**
 * Jenis lain di bawah satu kartu layar awal ("photo-box" atau "photo-studio"), selain layanan bawaannya.
 * @param {Array<{ id: string, kind?: string, parent?: string }> | null | undefined} services layanan web booking cabang ini
 * @param {string} card
 */
export function serviceChoices(services, card) {
  return (services ?? []).filter((s) => !isPasFoto(s) && (s.parent ?? "photo-box") === card);
}

/** Pas Foto berharga di menu; sakelarnya sama dengan Pas Foto tanpa harga. */
export function pasFotoForSale(theme, services) {
  return theme?.enableHomePasFotoShortcut === false ? [] : (services ?? []).filter(isPasFoto);
}

/**
 * Shortcut mana yang tampil di Home.
 * - Add-ons: sakelar "Shortcut Add-ons" aktif, langkah Add-ons tidak dimatikan, dan masih ada
 *   minimal satu add-on yang dijual (Harga & Paket).
 * - Pas Foto tanpa harga: sakelar "Shortcut Pas Foto" aktif, dan Pas Foto tidak dijual sebagai layanan
 *   (kalau dijual, cetakannya tidak boleh lolos tanpa struk).
 * - Tambahan customer (staf, dengan PIN): selama ada add-on yang dijual, juga kalau pintasan Add-ons
 *   untuk pelanggan dimatikan. Tidak di acara gratis.
 * Sakelar yang belum pernah disimpan (tema lama) dianggap aktif.
 * @param {Record<string, any> | null | undefined} theme tema efektif kiosk ini (sudah termasuk tema cabang)
 * @param {Array<{ enabled?: boolean }> | null | undefined} addons daftar add-on dari harga efektif
 * @param {Array<{ kind?: string }> | null} [services] layanan web booking cabang ini
 */
export function homeShortcuts(theme, addons, services) {
  const t = theme || {};
  const anyAddonForSale = Array.isArray(addons) && addons.some((a) => a && a.enabled !== false);
  return {
    addons: t.enableHomeAddonsShortcut !== false && t.enableAddonsStep !== false && anyAddonForSale,
    extra: t.enableAddonsStep !== false && t.freeEventMode !== true && anyAddonForSale,
    pasFoto: t.enableHomePasFotoShortcut !== false && !(services ?? []).some(isPasFoto),
  };
}

/** Route state awal untuk Add-ons dari shortcut Home: sesi tanpa foto utama. */
export function addonsOnlyStartState() {
  return {
    addonsOnly: true,
    peopleCount: 0,
    joinedBonus: false,
    coupleMode: false,
    totalPrint: 0,
    templates: [],
    orders: [],
    a4Count: 0,
    miscAddons: [],
  };
}

/** Sudah ada add-on yang dipilih di sesi ini (cetak, gantungan kunci, ID card, bingkai, A4, …)? */
export function hasAddonPurchases(state) {
  const s = state || {};
  const orders = s.orders ?? s.keychainOrders ?? [];
  return (Array.isArray(s.miscAddons) && s.miscAddons.length > 0)
    || (Array.isArray(orders) && orders.length > 0)
    || Number(s.a4Count) > 0;
}
