import test from "node:test";
import assert from "node:assert/strict";
import { homeShortcuts, addonsOnlyStartState, hasAddonPurchases, pasFotoForSale, serviceChoices } from "../src/utils/homeShortcuts.js";
import { priceKioskSession, reportPeople } from "../backend/pricing.js";
import { summarizeSessions } from "../backend/reports.js";
import { applyBranchTheme, splitThemeSave } from "../backend/branchTheme.js";

const forSale = [{ id: "keychain", enabled: true }, { id: "id-card", enabled: false }];

test("kedua shortcut tampil pada tema lama yang belum punya sakelarnya", () => {
  assert.deepEqual(homeShortcuts({ enableAddonsStep: true }, forSale), { addons: true, extra: true, pasFoto: true });
  assert.deepEqual(homeShortcuts(undefined, forSale), { addons: true, extra: true, pasFoto: true });
});

test("sakelar di Tema & Alur Kiosk menyembunyikan masing-masing shortcut", () => {
  assert.deepEqual(homeShortcuts({ enableHomeAddonsShortcut: false }, forSale), { addons: false, extra: true, pasFoto: true });
  assert.deepEqual(homeShortcuts({ enableHomePasFotoShortcut: false }, forSale), { addons: true, extra: true, pasFoto: false });
});

test("shortcut Add-ons ikut mati bila langkah Add-ons mati atau tidak ada add-on yang dijual", () => {
  assert.equal(homeShortcuts({ enableAddonsStep: false }, forSale).addons, false);
  assert.equal(homeShortcuts({}, [{ id: "keychain", enabled: false }]).addons, false);
  assert.equal(homeShortcuts({}, []).addons, false);
  assert.equal(homeShortcuts({}, null).addons, false);
  // Pas Foto tidak bergantung pada daftar add-on.
  assert.equal(homeShortcuts({ enableAddonsStep: false }, []).pasFoto, true);
});

test("Add-ons dari Home dimulai sebagai sesi hanya add-on yang masih kosong", () => {
  const start = addonsOnlyStartState();
  assert.equal(start.addonsOnly, true);
  assert.equal(start.peopleCount, 0);
  assert.equal(start.totalPrint, 0);
  assert.equal(hasAddonPurchases(start), false);
  assert.equal(hasAddonPurchases(undefined), false);
});

test("pilihan add-on apa pun dihitung sebagai pembelian", () => {
  const start = addonsOnlyStartState();
  assert.equal(hasAddonPurchases({ ...start, miscAddons: [{ name: "Cetak Foto 4R", qty: 2 }] }), true);
  assert.equal(hasAddonPurchases({ ...start, orders: [{ id: "kotak-plastik", qty: 1 }] }), true);
  assert.equal(hasAddonPurchases({ ...start, orders: undefined, keychainOrders: [{ id: "x" }] }), true);
  assert.equal(hasAddonPurchases({ ...start, a4Count: 1 }), true);
});

const pricing = {
  session: { basePrice: 50000, includedPeople: 2, extraPersonPrice: 15000, softcopyCharge: 25000 },
  prints: { print4rPrice: 10000, printA4Price: 20000 },
  keychains: [{ id: "kotak-plastik", price: 20000 }], idCards: [], addons: [{ id: "4r-print", price: 0 }],
};

test("sesi hanya add-on tidak menagih harga sesi dasar", () => {
  const p = priceKioskSession({
    addonsOnly: true, peopleCount: 0, makeStory: true, a4Count: 1,
    miscAddons: [
      { name: "Gantungan Kunci", qty: 2, productId: "kotak-plastik", kind: "keychain" },
      { name: "Cetak Foto 4R", qty: 3, productId: "4r-print", kind: "addon" },
    ],
  }, pricing);
  assert.equal(p.addonsOnly, true);
  assert.equal(p.peopleCount, 0);
  assert.equal(p.basePrice, 0);
  assert.equal(p.totalPrice, 2 * 20000 + 3 * 10000 + 20000);
});

test("sesi biasa tetap menagih harga sesi dan tetap menolak 0 orang", () => {
  const p = priceKioskSession({ peopleCount: 3, makeStory: true }, pricing);
  assert.equal(p.addonsOnly, false);
  assert.equal(p.basePrice, 50000 + 15000);
  assert.throws(() => priceKioskSession({ peopleCount: 0 }, pricing), /Jumlah orang/);
  // Hanya boolean true yang dihitung sebagai hanya add-on.
  assert.equal(priceKioskSession({ peopleCount: 1, addonsOnly: "true" }, pricing).basePrice, 50000);
});

test("laporan tidak menghitung orang untuk sesi hanya add-on", () => {
  assert.equal(reportPeople({ addonsOnly: true, peopleCount: 0 }), 0);
  assert.equal(reportPeople({ peopleCount: 4 }), 4);
  assert.equal(reportPeople({}), 1);
  const sum = summarizeSessions([
    { peopleCount: 3, totalPrice: 65000, prints: { regular: 3, total: 3 } },
    { addonsOnly: true, peopleCount: 0, totalPrice: 40000, prints: { regular: 0, total: 0 }, miscAddons: [] },
  ]);
  assert.equal(sum.totalPeople, 3);
  assert.equal(sum.totalOmset, 105000);
});

test("sakelar shortcut ikut alur per cabang", () => {
  const doc = {
    enableHomeAddonsShortcut: true, enableHomePasFotoShortcut: true,
    branchThemes: { tabanan: { enableAddonsStep: true, enableHomePasFotoShortcut: false } },
  };
  const { theme } = applyBranchTheme(doc, "tabanan");
  assert.equal(theme.enableHomePasFotoShortcut, false);
  assert.equal(theme.enableHomeAddonsShortcut, true);
  assert.equal(applyBranchTheme(doc, "denpasar").theme.enableHomePasFotoShortcut, true);
  // Disimpan dari admin kiosk cabang itu: masuk ke tema cabang, tema dasar tetap.
  const saved = splitThemeSave(doc, { enableHomeAddonsShortcut: false }, "tabanan");
  assert.equal(saved.branchThemes.tabanan.enableHomeAddonsShortcut, false);
  assert.equal(saved.enableHomeAddonsShortcut, true);
});

test("semua preset tema membawa kedua sakelar shortcut (normalizeTheme membuang kunci yang tidak ada di preset)", async () => {
  const { THEME_PRESETS } = await import("../backend/themePresets.js");
  for (const [id, preset] of Object.entries(THEME_PRESETS)) {
    assert.equal(typeof preset.enableHomeAddonsShortcut, "boolean", id);
    assert.equal(typeof preset.enableHomePasFotoShortcut, "boolean", id);
  }
});

test("sesi hanya add-on tidak menagih softcopy dan tidak dihitung sebagai Story atau softcopy berbayar", async () => {
  const { reportSoftcopy } = await import("../backend/pricing.js");
  const p = priceKioskSession({ addonsOnly: true, makeStory: false, miscAddons: [] }, pricing);
  assert.equal(p.softcopyTotal, 0);
  assert.equal(p.totalPrice, 0);
  assert.deepEqual(reportSoftcopy({ addonsOnly: true, softcopyType: "none" }), { free: false, paid: false, revenue: 0 });
  assert.deepEqual(reportSoftcopy({ addonsOnly: true }), { free: false, paid: false, revenue: 0 });
  // Sesi biasa tidak berubah.
  assert.equal(priceKioskSession({ peopleCount: 1, makeStory: false }, pricing).softcopyTotal, 25000);
  assert.equal(reportSoftcopy({ makeStory: false, softcopyCharge: 25000 }).paid, true);
});

test("other kinds are asked after Photo Box or Photo Studio, Pas Foto is in the menu", () => {
  const services = [{ id: "a", kind: "photo" }, { id: "b", kind: "photo", parent: "photo-studio" }, { id: "c", kind: "pasfoto" }];
  const ids = (list) => list.map((s) => s.id);
  assert.deepEqual(ids(serviceChoices(services, "photo-box")), ["a"]);
  assert.deepEqual(ids(serviceChoices(services, "photo-studio")), ["b"]);
  assert.deepEqual(ids(pasFotoForSale({}, services)), ["c"]);
  assert.deepEqual(pasFotoForSale({ enableHomePasFotoShortcut: false }, services), []);
  assert.deepEqual([serviceChoices(undefined, "photo-box"), pasFotoForSale(undefined, undefined)], [[], []]);
});

test("Pas Foto without a price is not offered when it is sold", () => {
  assert.equal(homeShortcuts({}, forSale, [{ id: "c", kind: "pasfoto" }]).pasFoto, false);
  assert.equal(homeShortcuts({}, forSale, [{ id: "a", kind: "photo" }]).pasFoto, true);
  assert.equal(homeShortcuts({}, forSale).pasFoto, true);
});
