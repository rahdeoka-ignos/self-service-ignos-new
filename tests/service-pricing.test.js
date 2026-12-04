import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { sessionRates, priceKioskSession, serviceOf, cleanStudioRates, applyBranchPrices, normalizeBranchPrices } from "../backend/pricing.js";

const pricing = (session, extra = {}) => ({
  session: { basePrice: 50000, includedPeople: 2, extraPersonPrice: 15000, softcopyCharge: 25000, ...session },
  prints: { print4rPrice: 10000, printA4Price: 20000 },
  keychains: [], idCards: [], addons: [],
  ...extra,
});

test("Photo Studio follows Photo Box until it has its own rates", () => {
  assert.deepEqual(sessionRates(pricing().session, "photo-studio"), { basePrice: 50000, includedPeople: 2, extraPersonPrice: 15000 });
  const own = pricing({ studioBasePrice: 120000, studioIncludedPeople: 4 }).session;
  assert.deepEqual(sessionRates(own, "photo-studio"), { basePrice: 120000, includedPeople: 4, extraPersonPrice: 15000 });
  assert.deepEqual(sessionRates(own, "photo-box"), { basePrice: 50000, includedPeople: 2, extraPersonPrice: 15000 });
  assert.equal(serviceOf("photo-studio"), "photo-studio");
  assert.equal(serviceOf(undefined), "photo-box");
  assert.equal(serviceOf("lain"), "photo-box");
  // Laravel turns "" into null; a broken value never breaks checkout.
  assert.equal(sessionRates({ ...own, studioExtraPersonPrice: null }, "photo-studio").extraPersonPrice, 15000);
  assert.equal(sessionRates({ ...own, studioBasePrice: -5 }, "photo-studio").basePrice, 50000);
  assert.equal(sessionRates({ ...own, studioIncludedPeople: 0 }, "photo-studio").includedPeople, 2);
});

test("a kiosk session is priced by the service the customer picked", () => {
  const p = pricing({ studioBasePrice: 120000, studioIncludedPeople: 4, studioExtraPersonPrice: 25000 });
  const box = priceKioskSession({ peopleCount: 5, serviceId: "photo-box" }, p);
  assert.equal(box.basePrice, 50000 + 3 * 15000);
  assert.equal(box.serviceId, "photo-box");
  const studio = priceKioskSession({ peopleCount: 5, serviceId: "photo-studio" }, p);
  assert.equal(studio.basePrice, 120000 + 1 * 25000);
  assert.equal(studio.serviceId, "photo-studio");
  assert.equal(priceKioskSession({ peopleCount: 5 }, p).basePrice, 95000, "older screens without a service pay Photo Box");
  assert.equal(priceKioskSession({ peopleCount: 5, serviceId: "photo-studio" }, p, true).basePrice, 0, "free event mode");
});

test("each branch may price Photo Studio differently", () => {
  const p = pricing({ studioBasePrice: 120000 }, {
    branchPrices: {
      tabanan: { session: { studioBasePrice: 150000, studioIncludedPeople: 3 } },
      abiansemal: { session: { basePrice: 60000 } },
    },
  });
  const tabanan = applyBranchPrices(p, "tabanan").session;
  assert.deepEqual(sessionRates(tabanan, "photo-studio"), { basePrice: 150000, includedPeople: 3, extraPersonPrice: 15000 });
  assert.equal(sessionRates(tabanan, "photo-box").basePrice, 50000);
  const abiansemal = applyBranchPrices(p, "abiansemal").session;
  assert.equal(sessionRates(abiansemal, "photo-studio").basePrice, 120000);
  assert.equal(sessionRates(abiansemal, "photo-box").basePrice, 60000);
  assert.throws(() => normalizeBranchPrices({ x: { session: { studioIncludedPeople: 0 } } }, { strict: true }), /orang/);
  assert.deepEqual(normalizeBranchPrices({ x: { session: { studioIncludedPeople: 0, studioBasePrice: 1 } } }), { x: { session: { studioBasePrice: 1 } } });
});

test("admin saves: empty Photo Studio rates are removed, bad ones refused", () => {
  assert.deepEqual(cleanStudioRates({ basePrice: 1, studioBasePrice: "", studioIncludedPeople: null, studioExtraPersonPrice: "20000" }),
    { basePrice: 1, studioExtraPersonPrice: 20000 });
  assert.throws(() => cleanStudioRates({ studioBasePrice: -1 }, { strict: true }), /angka/);
  assert.throws(() => cleanStudioRates({ studioIncludedPeople: 99 }, { strict: true }), /1–50/);
  const server = fs.readFileSync(new URL("../server.js", import.meta.url), "utf8");
  assert.match(server, /cleanStudioRates\(updated\.session, \{ strict: true \}\)/);
  assert.match(server, /serviceId: priced\.serviceId/);
});
