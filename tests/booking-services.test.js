import test from "node:test";
import assert from "node:assert/strict";
import { applyBranchPrices, cleanServices, keepBookingPrices, priceKioskSession, reportSoftcopy } from "../backend/pricing.js";
import { buildTransaction } from "../backend/transactionSync.js";

const polkadot = { id: "paket-30", name: "Polkadot", kind: "photo", basePrice: 100000, includedPeople: 2, extraPersonPrice: 35000, maxPeople: 2 };
const pasfoto = { id: "paket-36", name: "Pas Foto · Softcopy + Cetak", kind: "pasfoto", basePrice: 50000, includedPeople: 1, extraPersonPrice: 50000, maxPeople: 1, sheets: 1, sheetPrice: 10000 };
const softcopyOnly = { ...pasfoto, id: "paket-35", name: "Pas Foto · Softcopy", basePrice: 35000, sheets: 0 };
const doc = {
  session: { basePrice: 80000, includedPeople: 2, extraPersonPrice: 35000, softcopyCharge: 25000 },
  prints: { print4rPrice: 10000, printA4Price: 20000 }, keychains: [], idCards: [],
  addons: [{ id: "bingkai-4r", title: "Bingkai 4R", price: 20000 }],
  bookingPrices: { tabanan: { services: [polkadot, softcopyOnly, pasfoto] }, abiansemal: { session: { basePrice: 70000 } } },
};
const tabanan = applyBranchPrices(doc, "tabanan");

test("each branch sells its own services of the booking web", () => {
  assert.deepEqual(tabanan.services.map((s) => s.name), ["Polkadot", "Pas Foto · Softcopy", "Pas Foto · Softcopy + Cetak"]);
  assert.ok(!("services" in applyBranchPrices(doc, "abiansemal")));
  assert.ok(!("services" in applyBranchPrices({ ...doc, services: [polkadot] }, null)), "a kiosk without a branch sells none");
});

test("a service is charged at its own price", () => {
  const paid = priceKioskSession({ peopleCount: 3, serviceId: "paket-30", makeStory: false }, tabanan);
  assert.deepEqual([paid.basePrice, paid.softcopyTotal, paid.softcopyType, paid.serviceId, paid.serviceName], [135000, 25000, "paid", "paket-30", "Polkadot"]);
  // Not sold here (or any more): Photo Box, as before.
  const other = priceKioskSession({ peopleCount: 2, serviceId: "paket-30" }, applyBranchPrices(doc, "abiansemal"));
  assert.deepEqual([other.serviceId, other.serviceName, other.softcopyType], ["photo-box", null, "story_free"]);
});

test("Pas Foto has its softcopy included and charges only extra sheets", () => {
  const one = priceKioskSession({ peopleCount: 1, serviceId: "paket-36", makeStory: false, pasfotoSheets: 1 }, tabanan);
  assert.deepEqual([one.totalPrice, one.softcopyType, one.miscAddons], [50000, "included", []]);
  const three = priceKioskSession({ peopleCount: 1, serviceId: "paket-36", makeStory: false, pasfotoSheets: 3 }, tabanan);
  assert.deepEqual([three.basePrice, three.addonsTotal, three.totalPrice], [50000, 20000, 70000]);
  assert.equal(three.miscAddons[0].qty, 2);
  assert.equal(priceKioskSession({ peopleCount: 1, serviceId: "paket-36", makeStory: false, pasfotoSheets: 3 }, tabanan, true).totalPrice, 0, "free event");
  assert.equal(priceKioskSession({ peopleCount: 1, serviceId: "paket-35", makeStory: false, pasfotoSheets: 9 }, tabanan).totalPrice, 35000, "no printing in this package");
  assert.throws(() => priceKioskSession({ peopleCount: 1, serviceId: "paket-36", pasfotoSheets: 1.5 }, tabanan), /cetak/);
  const softcopy = reportSoftcopy({ softcopyType: "included", makeStory: false });
  assert.deepEqual([softcopy.free, softcopy.paid, softcopy.revenue], [false, false, 0]);
});

test("an admin save keeps the services; broken ones are dropped", () => {
  const out = keepBookingPrices({ session: doc.session }, doc);
  assert.deepEqual(out.bookingPrices, doc.bookingPrices);
  assert.deepEqual(out.branchPrices, { abiansemal: { session: { basePrice: 70000 } } });
  const { maxPeople, ...noLimit } = polkadot;
  assert.deepEqual(cleanServices([polkadot, { ...polkadot }, { ...polkadot, id: "photo-box" }, { ...polkadot, id: "x", basePrice: -1 }, { ...noLimit, id: "y" }, null, "z"]), [polkadot]);
  assert.deepEqual(cleanServices("x"), []);
  const own = { ...polkadot, parent: "photo-studio" };
  assert.deepEqual(cleanServices([own, { ...pasfoto, parent: "photo-studio" }]), [own, pasfoto]);
  assert.deepEqual(cleanServices([{ ...polkadot, parent: "lain" }]), [polkadot]);
  assert.deepEqual(cleanServices([{ ...pasfoto, perSheet: { "2x3": 21, "3x4": 4, "4x6": 0, lain: 9 } }]), [{ ...pasfoto, perSheet: { "2x3": 21, "3x4": 4 } }]);
  assert.deepEqual(cleanServices([{ ...pasfoto, perSheet: "x" }, { ...polkadot, perSheet: { "3x4": 4 } }]), [pasfoto, polkadot]);
});

test("the owner's transactions name the service, other sessions are sent as before", () => {
  const session = { id: "S1", timestamp: "2026-12-27T10:00:00Z", peopleCount: 2, makeStory: true };
  assert.equal(buildTransaction({ ...session, serviceName: "Polkadot" }).serviceName, "Polkadot");
  assert.ok(!("serviceName" in buildTransaction(session)));
});
