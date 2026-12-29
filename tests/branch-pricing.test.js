import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import vm from "node:vm";
import { applyBranchPrices, normalizeBranchSold, normalizeBranchPrices, withCleanBranchPrices, countBranchOverrides, priceKioskSession, cleanStudioRates, keepBookingPrices } from "../backend/pricing.js";
import { mergeSettings, hashOf } from "../backend/configSync.js";
import { needsPrices, keepPictures, starterPricing } from "../backend/starter.js";

const base = () => ({
  currency: "IDR",
  session: { basePrice: 100000, includedPeople: 2, extraPersonPrice: 35000, softcopyCharge: 25000 },
  prints: { print4rPrice: 10000, printA4Price: 20000 },
  keychains: [{ id: "kotak-plastik", name: "Kotak Plastik", price: 15000, enabled: true }, { id: "kotak-metal", name: "Kotak Metal", price: 30000, enabled: true }],
  idCards: [{ id: "portrait-full", name: "ID Card Portrait", price: 35000, enabled: true }],
  addons: [{ id: "4r-print", title: "Cetak Foto 4R", price: 10000, enabled: true }, { id: "bingkai-4r", title: "Bingkai 4R", price: 25000, enabled: true }],
});

test("a branch's prices replace only the base prices it overrides", () => {
  const pricing = { ...base(), branchPrices: {
    tabanan: { session: { basePrice: 90000 }, prints: { printA4Price: 25000 }, items: { keychains: { "kotak-plastik": 20000 }, addons: { "bingkai-4r": 30000 } } },
  } };
  const tabanan = applyBranchPrices(pricing, "tabanan");
  assert.equal(tabanan.session.basePrice, 90000);
  assert.equal(tabanan.session.extraPersonPrice, 35000); // not overridden → base
  assert.equal(tabanan.prints.printA4Price, 25000);
  assert.equal(tabanan.prints.print4rPrice, 10000);
  assert.deepEqual(tabanan.keychains.map((k) => k.price), [20000, 30000]);
  assert.equal(tabanan.keychains[0].name, "Kotak Plastik"); // the rest of the item is the base item
  assert.equal(tabanan.addons[1].price, 30000);
  assert.equal("branchPrices" in tabanan, false);

  // Another branch, no branch, or an unknown branch: base prices.
  for (const id of ["abiansemal", null, "hilang"]) {
    const plain = applyBranchPrices(pricing, id);
    assert.equal(plain.session.basePrice, 100000);
    assert.equal(plain.keychains[0].price, 15000);
  }
  // The stored document is never changed.
  assert.equal(pricing.session.basePrice, 100000);
  assert.equal(pricing.keychains[0].price, 15000);
});

test("kiosk sessions are priced with the branch's prices", () => {
  const pricing = { ...base(), branchPrices: { tabanan: { session: { basePrice: 80000, includedPeople: 3, softcopyCharge: 30000 }, prints: { printA4Price: 30000 }, items: { idCards: { "portrait-full": 40000 } } } } };
  const body = { peopleCount: 4, makeStory: false, a4Count: 1, miscAddons: [{ productId: "portrait-full", kind: "idcard", name: "ID Card", qty: 2 }] };
  const tabanan = priceKioskSession(body, applyBranchPrices(pricing, "tabanan"));
  assert.equal(tabanan.basePrice, 80000 + 1 * 35000); // 3 people included in Tabanan
  assert.equal(tabanan.a4Total, 30000);
  assert.equal(tabanan.softcopyTotal, 30000);
  assert.equal(tabanan.addonsTotal, 80000);
  assert.equal(tabanan.totalPrice, 115000 + 30000 + 30000 + 80000);
  const abiansemal = priceKioskSession(body, applyBranchPrices(pricing, "abiansemal"));
  assert.equal(abiansemal.totalPrice, (100000 + 2 * 35000) + 20000 + 25000 + 70000);
});

test("branch prices are cleaned: unknown fields dropped, empty parts removed, bad values refused in the admin form", () => {
  assert.equal(normalizeBranchPrices(undefined), undefined);
  assert.equal(normalizeBranchPrices([]), undefined); // the owner server's empty object
  assert.equal(normalizeBranchPrices({ tabanan: { session: {}, items: { keychains: {} } }, abiansemal: [] }), undefined);
  assert.deepEqual(normalizeBranchPrices({ tabanan: { session: { basePrice: "90000", hack: 1, includedPeople: null }, items: { keychains: { "kotak-plastik": 20000 }, other: { x: 1 } }, extra: true } }),
    { tabanan: { session: { basePrice: 90000 }, items: { keychains: { "kotak-plastik": 20000 } } } });
  // From the cloud a bad value is just ignored; from the admin form it is an error.
  assert.deepEqual(normalizeBranchPrices({ tabanan: { session: { basePrice: -5, softcopyCharge: 1000 } } }), { tabanan: { session: { softcopyCharge: 1000 } } });
  assert.throws(() => normalizeBranchPrices({ tabanan: { session: { basePrice: -5 } } }, { strict: true }), /non-negatif/);
  assert.throws(() => normalizeBranchPrices({ tabanan: { session: { includedPeople: 0 } } }, { strict: true }), /1–50/);
  assert.throws(() => normalizeBranchPrices({ tabanan: { items: { addons: { x: 1.5 } } } }, { strict: true }));
  assert.throws(() => normalizeBranchPrices("x", { strict: true }));

  const doc = withCleanBranchPrices({ ...base(), branchPrices: { tabanan: { session: {} } } });
  assert.equal("branchPrices" in doc, false);
  assert.equal(countBranchOverrides({ session: { basePrice: 1 }, prints: { print4rPrice: 1 }, items: { keychains: { a: 1, b: 2 } } }), 4);
  assert.equal(countBranchOverrides(undefined), 0);
});

test("cloud sync merges branch prices changed on different kiosks per branch and per field", () => {
  const common = { ...base(), branchPrices: { tabanan: { session: { basePrice: 90000 } } } };
  // Kiosk in Abiansemal changes its own price; meanwhile the owner panel changes a Tabanan item.
  const local = { ...common, branchPrices: { ...common.branchPrices, abiansemal: { prints: { print4rPrice: 12000 } } } };
  const server = { ...common, branchPrices: { tabanan: { session: { basePrice: 90000 }, items: { keychains: { "kotak-plastik": 20000 } } } } };
  const merged = mergeSettings(common, local, server, true);
  assert.deepEqual(merged.branchPrices, {
    tabanan: { session: { basePrice: 90000 }, items: { keychains: { "kotak-plastik": 20000 } } },
    abiansemal: { prints: { print4rPrice: 12000 } },
  });
  // A price reset to follow the base on one side, while the other side changed something else.
  const reset = { ...common, branchPrices: undefined };
  delete reset.branchPrices;
  const other = { ...common, session: { ...common.session, basePrice: 110000 } };
  const merged2 = mergeSettings(common, reset, other, true);
  assert.equal("branchPrices" in merged2, false);
  assert.equal(merged2.session.basePrice, 110000);
  // A kiosk without this feature keeps the field as it came (same hash, so nothing to push back).
  assert.equal(hashOf({ ...server }), hashOf(server));
});

// GET/PUT /api/pricing as server.js defines them (vm slice).
function loadPricingRoutes({ stored, branch }) {
  const source = fs.readFileSync(new URL("../server.js", import.meta.url), "utf8");
  const routes = {};
  let file = structuredClone(stored);
  const ctx = {
    app: { get: (p, h) => { routes[`GET ${p}`] = h; }, put: (p, h) => { routes[`PUT ${p}`] = h; }, post: (p, h) => { routes[`POST ${p}`] = h; } },
    readPricing: () => structuredClone(file),
    writePricing: (d) => { file = structuredClone(d); },
    activeBranch: () => branch,
    needsPrices, keepPictures, isStarter: () => false, DATA_ROOT: "", starterPricing,
    addonPanel: { urls: () => ({ "cetak4r.mp4": "/addons/panel/a.jpg" }) },
    applyBranchPrices, withCleanBranchPrices, cleanStudioRates, keepBookingPrices,
  };
  const start = source.indexOf("// Prices this computer charges");
  const end = source.indexOf('app.post("/api/pricing/reset"');
  assert.ok(start > 0 && end > start);
  vm.runInNewContext(source.slice(start, end), ctx);
  const call = (key, req) => {
    const res = { statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = JSON.parse(JSON.stringify(b)); return this; } };
    routes[key]({ query: {}, body: {}, ...req }, res);
    return res;
  };
  return { call, file: () => file };
}

test("/api/pricing gives this computer's branch prices; ?base=1 and saving work on the whole document", () => {
  const stored = { ...base(), branchPrices: { tabanan: { session: { basePrice: 90000 } } } };
  const api = loadPricingRoutes({ stored, branch: { id: "tabanan", name: "Tabanan", phone: "" } });

  const customer = api.call("GET /api/pricing").body;
  assert.equal(customer.session.basePrice, 90000);
  assert.deepEqual(customer.activeBranch, { id: "tabanan", name: "Tabanan" });
  assert.equal("branchPrices" in customer, false);
  assert.equal(customer.needsPrices, false);
  assert.deepEqual(customer.addonMedia, { "cetak4r.mp4": "/addons/panel/a.jpg" });

  const admin = api.call("GET /api/pricing", { query: { base: "1" } }).body;
  assert.equal(admin.session.basePrice, 100000);
  assert.deepEqual(admin.branchPrices, stored.branchPrices);

  // Admin saves: a new Abiansemal price, Tabanan back to the base price (left out), and the
  // activeBranch field of a GET answer is not stored.
  const saved = api.call("PUT /api/pricing", { body: { ...admin, activeBranch: { id: "x" }, addonMedia: { a: "b" }, needsPrices: true, branchPrices: { abiansemal: { items: { addons: { "bingkai-4r": "27000" } } }, tabanan: { session: {} } } } });
  assert.equal(saved.statusCode, 200);
  assert.deepEqual(api.file().branchPrices, { abiansemal: { items: { addons: { "bingkai-4r": 27000 } } } });
  assert.equal("activeBranch" in api.file(), false);
  assert.equal("addonMedia" in api.file(), false);
  assert.equal("needsPrices" in api.file(), false);
  assert.equal(api.call("GET /api/pricing").body.session.basePrice, 100000);

  // A bad branch price is refused and nothing is written.
  const before = api.file();
  const bad = api.call("PUT /api/pricing", { body: { branchPrices: { tabanan: { session: { basePrice: -1 } } } } });
  assert.equal(bad.statusCode, 400);
  assert.deepEqual(api.file(), before);

  // Saving base prices only (an older admin page) keeps the branch prices.
  api.call("PUT /api/pricing", { body: { session: { ...before.session, basePrice: 120000 } } });
  assert.deepEqual(api.file().branchPrices, before.branchPrices);
});

test("saving in the kiosk admin keeps the booking web's prices", () => {
  const web = { tabanan: { session: { basePrice: 80000 } } };
  const api = loadPricingRoutes({ stored: { ...base(), branchPrices: web, bookingPrices: web }, branch: { id: "tabanan", name: "Tabanan", phone: "" } });
  const admin = api.call("GET /api/pricing", { query: { base: "1" } }).body;
  const saved = api.call("PUT /api/pricing", { body: { ...admin, bookingPrices: {}, branchPrices: { tabanan: { session: { basePrice: 1, extraPersonPrice: 20000 } } } } });
  assert.equal(saved.statusCode, 200);
  assert.deepEqual(saved.body.pricing.branchPrices.tabanan.session, { basePrice: 80000, extraPersonPrice: 20000 });
  assert.deepEqual(api.file().bookingPrices, web);
  assert.equal(api.call("GET /api/pricing").body.session.basePrice, 80000);
});

test("a computer without a branch charges the base prices", () => {
  const api = loadPricingRoutes({ stored: { ...base(), branchPrices: { tabanan: { session: { basePrice: 90000 } } } }, branch: null });
  const body = api.call("GET /api/pricing").body;
  assert.equal(body.session.basePrice, 100000);
  assert.equal(body.activeBranch, null);
});

test("a branch can stop selling an item, or sell one the others do not", () => {
  const pricing = { ...base(), branchPrices: { tabanan: { items: { addons: { "bingkai-4r": 30000 } } } }, branchSold: { tabanan: { addons: { "bingkai-4r": false }, keychains: { "kotak-metal": true } } } };
  pricing.keychains[1].enabled = false;
  const enabled = (id) => Object.fromEntries([...applyBranchPrices(pricing, id).addons, ...applyBranchPrices(pricing, id).keychains].map((i) => [i.id, i.enabled]));
  assert.deepEqual(enabled("tabanan"), { "4r-print": true, "bingkai-4r": false, "kotak-plastik": true, "kotak-metal": true });
  assert.deepEqual(enabled("abiansemal"), { "4r-print": true, "bingkai-4r": true, "kotak-plastik": true, "kotak-metal": false });
  const tabanan = applyBranchPrices(pricing, "tabanan");
  assert.equal(tabanan.addons[1].price, 30000); // its price stays for when it is sold again
  assert.equal("branchSold" in tabanan, false);
  assert.equal(pricing.addons[1].enabled, true); // the stored document is never changed

  // Works without any price of its own, too.
  assert.equal(applyBranchPrices({ ...base(), branchSold: { tabanan: { addons: { "4r-print": false } } } }, "tabanan").addons[0].enabled, false);
});

test("a card whose whole list is not sold is hidden", () => {
  const pricing = base();
  pricing.addons.push({ id: "keychain", title: "Gantungan Kunci", price: 15000, enabled: true }, { id: "id-card", title: "ID Card", price: 35000, enabled: true });
  pricing.branchSold = { tabanan: { keychains: { "kotak-plastik": false, "kotak-metal": false } } };
  const card = (branch, id) => applyBranchPrices(pricing, branch).addons.find((a) => a.id === id).enabled;
  assert.deepEqual([card("tabanan", "keychain"), card("tabanan", "id-card"), card(null, "keychain")], [false, true, true]);
  assert.equal(applyBranchPrices({ ...pricing, keychains: [] }, "tabanan").addons.find((a) => a.id === "keychain").enabled, true); // empty: the app's own list is used
});

test("branchSold is cleaned, survives saving and merges per item", () => {
  assert.equal(normalizeBranchSold([]), undefined);
  assert.equal(normalizeBranchSold({ tabanan: { addons: { a: "ya" } }, "../x": { addons: { a: true } } }), undefined);
  const sold = { tabanan: { addons: { "bingkai-4r": false } } };
  assert.deepEqual(withCleanBranchPrices({ ...base(), branchSold: { ...sold, abiansemal: { keychains: [] } } }).branchSold, sold);
  assert.equal("branchSold" in withCleanBranchPrices({ ...base(), branchSold: {} }), false);
  assert.deepEqual(keepBookingPrices({ ...base(), branchSold: sold }, { bookingPrices: { tabanan: { session: { basePrice: 80000 } } } }).branchSold, sold);
  // One computer switches an item off while the panel switches another one off: both stay.
  const b = { ...base(), branchSold: { tabanan: { addons: { "4r-print": false } } } };
  const merged = mergeSettings(b, { ...base(), branchSold: { tabanan: { addons: { "4r-print": false, "bingkai-4r": false } } } }, { ...base(), branchSold: { tabanan: { addons: { "4r-print": false }, keychains: { "kotak-metal": false } } } }, true);
  assert.deepEqual(merged.branchSold, { tabanan: { addons: { "4r-print": false, "bingkai-4r": false }, keychains: { "kotak-metal": false } } });
});
