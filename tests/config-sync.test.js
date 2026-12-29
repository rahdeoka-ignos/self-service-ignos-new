import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { decide, hashOf, logoNames, createConfigApi, createConfigSync, CONFIG_KEYS } from "../backend/configSync.js";

const tmp = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), "cfg-sync-")), "state.json");
const T0 = Date.parse("2026-12-03T10:00:00Z");

test("decide: first kiosk seeds, new kiosks take the server, the later change wins", () => {
  const h = hashOf({ a: 1 });
  assert.equal(decide({ local: { hash: h, mtime: T0 }, state: undefined, server: undefined }), "push");
  assert.equal(decide({ local: { hash: h, mtime: T0 + 999999 }, state: undefined, server: { version: 3, data: { a: 2 }, updatedAt: "2026-12-01T00:00:00Z" } }), "pull");
  assert.equal(decide({ local: { hash: h, mtime: T0 }, state: undefined, server: { version: 3, data: { a: 1 } } }), "adopt");
  const state = { version: 3, hash: h };
  assert.equal(decide({ local: { hash: h }, state, server: { version: 3 } }), "none");
  assert.equal(decide({ local: { hash: h }, state, server: { version: 4 } }), "pull");
  assert.equal(decide({ local: { hash: "edited" }, state, server: { version: 3 } }), "push");
  const both = { version: 4, updatedAt: new Date(T0).toISOString() };
  assert.equal(decide({ local: { hash: "edited", mtime: T0 + 1000 }, state, server: both }), "push");
  assert.equal(decide({ local: { hash: "edited", mtime: T0 - 1000 }, state, server: both }), "pull");
  assert.equal(hashOf({ b: 1, a: [1, { d: 1, c: 2 }] }), hashOf({ a: [1, { c: 2, d: 1 }], b: 1 })); // key order does not matter
  assert.deepEqual(logoNames({ logoUrl: "/img/branding/logo-1.png", logoDarkUrl: "https://x/y.png" }), ["logo-1.png"]);
});

/** A kiosk with settings in memory, talking to an in-memory server. */
function setup(server) {
  const files = { pricing: { session: { basePrice: 50000 } }, branding: { studioName: "IGNOS", logoUrl: "/img/branding/logo-1.png" } };
  const mtimes = { pricing: T0, branding: T0 };
  const logos = new Map([["logo-1.png", Buffer.from("LOCAL-LOGO")]]);
  const docs = Object.fromEntries(Object.keys(files).map((k) => [k, {
    read: () => structuredClone(files[k]),
    write: (d) => { files[k] = structuredClone(d); mtimes[k] = Date.now(); },
    mtime: () => mtimes[k],
  }]));
  const sync = createConfigSync({ stateFile: tmp(), docs, booth: () => "Booth 1", log: { log() {} },
    assets: { has: (n) => logos.has(n), read: (n) => logos.get(n), write: (n, b) => logos.set(n, b) } });
  return { files, mtimes, logos, sync };
}

function fakeServer() {
  const srv = { docs: {}, assets: new Map(), puts: [] };
  srv.api = {
    get: async (who) => { srv.who = who; return { docs: structuredClone(srv.docs), assets: [...srv.assets.keys()] }; },
    put: async (key, { data, baseVersion, booth }) => {
      srv.puts.push(key);
      const cur = srv.docs[key];
      if ((cur?.version || 0) !== baseVersion) return { status: 409, doc: cur };
      srv.docs[key] = { version: baseVersion + 1, data, updatedAt: new Date().toISOString(), updatedBy: booth };
      return { status: 200, version: baseVersion + 1 };
    },
    putAsset: async (name, buf) => { srv.assets.set(name, buf); return { status: 200 }; },
    getAsset: async (name) => srv.assets.get(name),
  };
  return srv;
}

test("the first kiosk sends its settings and logo; a second kiosk receives them", async () => {
  const srv = fakeServer();
  const a = setup(srv);
  await a.sync.syncOnce(srv.api);
  assert.deepEqual(Object.keys(srv.docs).sort(), ["branding", "pricing"]);
  assert.equal(srv.assets.get("logo-1.png").toString(), "LOCAL-LOGO");
  assert.equal(srv.docs.pricing.updatedBy, "Booth 1");

  const b = setup(srv);
  b.files.pricing = { session: { basePrice: 99999 } }; // a new booth with other (default) prices
  b.logos.clear();
  b.mtimes.pricing = Date.now() + 60_000; // even if its file looks newer
  await b.sync.syncOnce(srv.api);
  assert.equal(b.files.pricing.session.basePrice, 50000); // the studio's settings win on a first sync
  assert.equal(b.logos.get("logo-1.png").toString(), "LOCAL-LOGO");
  assert.deepEqual(srv.puts, ["pricing", "branding"]); // b sent nothing
  assert.deepEqual(b.sync.status().versions, { pricing: 1, branding: 1 });
});

test("edits travel both ways and a stale push is decided again next round", async () => {
  const srv = fakeServer();
  const a = setup(srv);
  const b = setup(srv);
  await a.sync.syncOnce(srv.api);
  await b.sync.syncOnce(srv.api);

  a.files.pricing.session.basePrice = 60000; // edited in kiosk A's admin
  a.mtimes.pricing = Date.now();
  await a.sync.syncOnce(srv.api);
  assert.equal(srv.docs.pricing.version, 2);
  await b.sync.syncOnce(srv.api);
  assert.equal(b.files.pricing.session.basePrice, 60000);

  // The owner panel changes it (version 3) while kiosk B is offline and also edits it.
  srv.docs.pricing = { version: 3, data: { session: { basePrice: 70000 } }, updatedAt: new Date(Date.now() + 5_000).toISOString(), updatedBy: "Owner: X" };
  b.files.pricing.session.basePrice = 65000;
  b.mtimes.pricing = Date.now(); // older than the owner's change
  await b.sync.syncOnce(srv.api);
  assert.equal(b.files.pricing.session.basePrice, 70000); // later change (owner) wins

  // Nothing changed: nothing sent.
  const before = srv.puts.length;
  await a.sync.syncOnce(srv.api);
  await b.sync.syncOnce(srv.api);
  assert.equal(srv.puts.length, before);
  assert.equal(a.files.pricing.session.basePrice, 70000);
});

test("only the known settings are synced", () => {
  assert.deepEqual(CONFIG_KEYS, ["pricing", "branding", "kiosk_theme", "branches", "softcopy_flow"]);
});

test("both sides changed: different fields are both kept, the same field takes the later change", async () => {
  const { mergeSettings } = await import("../backend/configSync.js");
  const base = { session: { basePrice: 100000, extraPersonPrice: 35000 }, keychains: [{ id: "a", price: 15000, enabled: true }, { id: "b", price: 30000, enabled: true }], studioName: "IGNOS" };
  const local = structuredClone(base);
  local.session.extraPersonPrice = 12345; // kiosk edits
  local.keychains[1].price = 32000;
  local.keychains.push({ id: "c", price: 1000, enabled: true });
  local.studioName = "IGNOS Tabanan";
  const server = structuredClone(base);
  server.session.basePrice = 75000; // owner edits
  server.keychains[0].enabled = false;
  server.studioName = "IGNOS Bali";
  const merged = mergeSettings(base, local, server, false);
  assert.deepEqual(merged.session, { basePrice: 75000, extraPersonPrice: 12345 });
  assert.deepEqual(merged.keychains, [{ id: "a", price: 15000, enabled: false }, { id: "b", price: 32000, enabled: true }, { id: "c", price: 1000, enabled: true }]);
  assert.equal(merged.studioName, "IGNOS Bali"); // same field: server's change was later
  assert.equal(mergeSettings(base, local, server, true).studioName, "IGNOS Tabanan");

  // An item deleted on one side and untouched on the other stays deleted.
  const del = structuredClone(base);
  del.keychains = del.keychains.filter((k) => k.id !== "b");
  assert.deepEqual(mergeSettings(base, del, server, false).keychains.map((k) => k.id), ["a"]); // b untouched by the owner: deleted
  assert.deepEqual(mergeSettings(base, del, local, false).keychains.map((k) => k.id), ["a", "b", "c"]); // b changed elsewhere: kept
});

test("a kiosk that missed the owner's change and edited another price keeps both", async () => {
  const srv = fakeServer();
  const a = setup(srv);
  await a.sync.syncOnce(srv.api);
  // Owner sets the session price while kiosk A is offline...
  srv.docs.pricing = { version: 2, data: { session: { basePrice: 75000 } }, updatedAt: new Date(Date.now() - 60_000).toISOString(), updatedBy: "Owner: X" };
  // ...and kiosk A changes another field.
  a.files.pricing.session.extraPersonPrice = 12345;
  a.mtimes.pricing = Date.now();
  await a.sync.syncOnce(srv.api);
  assert.deepEqual(a.files.pricing.session, { basePrice: 75000, extraPersonPrice: 12345 });
  assert.deepEqual(srv.docs.pricing.data.session, { basePrice: 75000, extraPersonPrice: 12345 });
  assert.equal(srv.docs.pricing.version, 3);
});

test("the panel hears which computer asks and which versions it has in use", async () => {
  const srv = fakeServer();
  const a = setup();
  await a.sync.syncOnce(srv.api);
  assert.deepEqual(srv.who, { host: os.hostname(), name: "Booth 1", versions: {} }); // nothing yet
  await a.sync.syncOnce(srv.api);
  assert.deepEqual(srv.who.versions, { pricing: 1, branding: 1 });

  // Over the wire: only with the settings, and safe for any name.
  const sent = [];
  const api = createConfigApi({ url: "https://panel.test", token: "t" }, { fetchImpl: async (url, init) => { sent.push(new Headers(init.headers)); return Response.json({ docs: {} }); } });
  await api.get({ host: "PC-1", name: "Büth 📷 1", versions: { pricing: 3 } });
  await api.get({ host: "PC-1", name: `${"n".repeat(39)}📷`, versions: {} }); // cut in the middle of an emoji
  await api.put("pricing", {});
  assert.deepEqual(JSON.parse(decodeURIComponent(sent[0].get("X-Pocip-Booth"))), { host: "PC-1", name: "Büth 📷 1", versions: { pricing: 3 } });
  assert.equal(sent[1].get("X-Pocip-Token"), "t");
  assert.equal(sent[2].get("X-Pocip-Booth"), null);
});
