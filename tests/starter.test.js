import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { seedDataRoot } from "../backend/paths.js";
import { isStarter, needsPrices, resetFor, starterPricing, STARTER_FILE } from "../backend/starter.js";
import { addonMediaSlot } from "../backend/addonMedia.js";
import { toArrangeTemplate, slotCountOf } from "../src/utils/arrangeSlots.js";

const { importLegacyData } = createRequire(import.meta.url)("../electron/dataImport.cjs");
const ROOT = path.resolve(import.meta.dirname, "..");
const source = fs.readFileSync(path.join(ROOT, "server.js"), "utf8");
const from = source.indexOf("const DEFAULT_PRICING = ") + "const DEFAULT_PRICING = ".length;
const DEFAULTS = new Function(`return ${source.slice(from, source.indexOf("\n};", from) + 2)}`)();
const templatesOf = (dir) => JSON.parse(fs.readFileSync(path.join(dir, "public/templates/templates.json"), "utf8"));

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pocip-starter-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
const write = (file, text = "{}") => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };

test("a new studio gets neutral templates whose files all exist", (t) => {
  const dataRoot = tempDir(t);
  assert.ok(seedDataRoot({ appDir: ROOT, dataRoot }).includes("public/templates"));
  assert.equal(isStarter(dataRoot), true);
  const data = templatesOf(dataRoot);
  const all = Object.values(data.templates).flat();
  assert.ok(all.length >= 5);
  assert.deepEqual(Object.keys(data.templates), data.categories.map((c) => c.id));
  assert.equal(data.categories[0].id, "basic"); // what the customer screen opens with
  assert.equal(new Set(all.map((x) => x.id)).size, all.length);
  for (const x of all) {
    for (const url of [x.preview, x.previewTemplate, toArrangeTemplate(x).background]) assert.ok(fs.existsSync(path.join(dataRoot, "public", url)), url);
    assert.ok(slotCountOf(toArrangeTemplate(x)) > 0);
    for (const s of x.slots) assert.ok(s.x >= 0 && s.y >= 0 && s.x + s.width <= 2400 && s.y + s.height <= 3600, x.name);
  }
  assert.deepEqual(fs.readdirSync(path.join(dataRoot, "public/templates")).sort(), [...all.map((x) => x.name), "templates.json"].sort());
  assert.doesNotMatch(JSON.stringify(data), /ignos|disney|1975|https?:/i);
  assert.deepEqual(seedDataRoot({ appDir: ROOT, dataRoot }), []);
});

test("a computer that was already in use is not turned into a new studio", (t) => {
  const used = tempDir(t);
  write(path.join(used, "data/sessions.json"), "[]");
  seedDataRoot({ appDir: ROOT, dataRoot: used });
  assert.equal(isStarter(used), false);
  assert.ok(Object.values(templatesOf(used).templates).flat().some((x) => x.name === "newspaper-1975")); // the ones it had

  const imported = tempDir(t);
  write(path.join(imported, "public/templates/templates.json"), "[]");
  seedDataRoot({ appDir: ROOT, dataRoot: imported });
  assert.equal(isStarter(imported), false);
});

test("the starting price list costs nothing, sells no add-on and shows pictures that exist", () => {
  const p = starterPricing(DEFAULTS);
  assert.deepEqual([p.session.basePrice, p.session.extraPersonPrice, p.session.softcopyCharge, p.session.includedPeople, p.prints.print4rPrice], [0, 0, 0, 2, 0]);
  const items = [...p.addons, ...p.keychains, ...p.idCards];
  assert.deepEqual(items.map((i) => i.id), ["4r-print", "10r-print", "bingkai-4r", "bingkai-a4"]);
  for (const i of items) {
    assert.deepEqual([i.price, i.enabled], [0, false]);
    assert.ok(addonMediaSlot(i.image), i.image); // replaceable in the owner panel
    assert.ok(fs.existsSync(path.join(ROOT, "public", i.image)), i.image);
  }
  // The first client's own products are not part of Pocip.
  assert.deepEqual([p.keychains, p.idCards], [[], []]);
  assert.doesNotMatch(JSON.stringify(p), /keychain-|gantungan|id.?card"|hotwheels|3d|boneka|puzzle|calender|cermin/i);
  assert.equal(DEFAULTS.session.basePrice, 50000); // untouched
});

test("prices are missing until one session type costs something", () => {
  assert.equal(needsPrices(starterPricing(DEFAULTS)), true);
  assert.equal(needsPrices({}), true);
  assert.equal(needsPrices(DEFAULTS), false);
  assert.equal(needsPrices({ session: { basePrice: 0, studioBasePrice: 90000 } }), false);
  assert.equal(needsPrices({ session: { basePrice: 0 }, services: [{ basePrice: 60000 }] }), false);
});

test("resetting the prices keeps each studio's own pictures and products", () => {
  const renter = resetFor(DEFAULTS, starterPricing(DEFAULTS));
  assert.equal(renter.addons[0].image, "/addons/awal-cetak-4r.jpg");
  assert.equal(renter.addons[0].price, 10000);
  assert.deepEqual([renter.addons.length, renter.keychains, renter.idCards], [4, [], []]);
  const own = resetFor(DEFAULTS, { ...starterPricing(DEFAULTS), keychains: DEFAULTS.keychains.slice(0, 1) }); // a studio that sells them
  assert.equal(own.keychains.length, 4);
  assert.deepEqual(own.addons.filter((i) => ["keychain", "id-card"].includes(i.id)).map((i) => i.id), ["keychain"]);
  const puzzle = resetFor(DEFAULTS, { ...starterPricing(DEFAULTS), addons: DEFAULTS.addons.filter((i) => ["4r-print", "puzzle-foto"].includes(i.id)) });
  assert.deepEqual(puzzle.addons.map((i) => i.id), ["4r-print", "10r-print", "bingkai-4r", "bingkai-a4", "puzzle-foto"]);
  assert.deepEqual(resetFor(DEFAULTS, DEFAULTS), DEFAULTS);
  assert.deepEqual(resetFor(DEFAULTS, {}), DEFAULTS);
});

test("importing an old kiosk after starting as new brings its templates and prices", async (t) => {
  const old = tempDir(t);
  write(path.join(old, "server.js"), "// code");
  write(path.join(old, "public/templates/templates.json"), '{"old":true}');
  write(path.join(old, "data/pricing.json"), '{"session":{"basePrice":70000}}');

  const data = tempDir(t);
  seedDataRoot({ appDir: ROOT, dataRoot: data });
  await importLegacyData(old, data);
  assert.deepEqual(templatesOf(data), { old: true });
  assert.equal(fs.existsSync(path.join(data, STARTER_FILE)), false);

  // Templates the studio already changed here stay its own.
  const changed = tempDir(t);
  seedDataRoot({ appDir: ROOT, dataRoot: changed });
  write(path.join(changed, "public/templates/templates.json"), '{"mine":true}');
  await importLegacyData(old, changed);
  assert.deepEqual(templatesOf(changed), { mine: true });
});
