// Shortcut di pojok kiri bawah Home: langsung ke Add-ons atau Pas Foto, tanpa sesi foto dulu.
//
// Add-ons dari shortcut adalah sesi "hanya add-on" (`addonsOnly`): tidak ada harga sesi dasar,
// tidak ada print reguler; pelanggan hanya membayar add-on yang dipilih. Pas Foto dibuka apa
// adanya (halaman itu mencetak sendiri, tanpa struk).

/**
 * Shortcut mana yang tampil di Home.
 * - Add-ons: sakelar "Shortcut Add-ons" aktif, langkah Add-ons tidak dimatikan, dan masih ada
 *   minimal satu add-on yang dijual (Harga & Paket).
 * - Pas Foto: sakelar "Shortcut Pas Foto" aktif.
 * Sakelar yang belum pernah disimpan (tema lama) dianggap aktif.
 * @param {Record<string, any> | null | undefined} theme tema efektif kiosk ini (sudah termasuk tema cabang)
 * @param {Array<{ enabled?: boolean }> | null | undefined} addons daftar add-on dari harga efektif
 */
export function homeShortcuts(theme, addons) {
  const t = theme || {};
  const anyAddonForSale = Array.isArray(addons) && addons.some((a) => a && a.enabled !== false);
  return {
    addons: t.enableHomeAddonsShortcut !== false && t.enableAddonsStep !== false && anyAddonForSale,
    pasFoto: t.enableHomePasFotoShortcut !== false,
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
