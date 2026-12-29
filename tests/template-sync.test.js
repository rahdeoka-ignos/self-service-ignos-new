import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import { createConfigSync } from "../backend/configSync.js";
import { cleanDoc, createTemplateFiles, createTemplateSync, joinTemplates, MAX_PREVIEW_BYTES } from "../backend/templateSync.js";

const quiet = { log() {}, warn() {} };
const sha = (buf) => crypto.createHash("sha256").update(buf).digest("hex");
const PLAIN = { basic: [["polos", 1], ["warna", 2]] };

/** A panel in memory. */
function makePanel() {
  const srv = { doc: null, files: new Map(), puts: 0, downloads: 0 };
  srv.meta = () => (srv.doc ? { version: srv.doc.version } : null);
  srv.api = {
    getTemplates: async () => structuredClone({ ...srv.doc, files: [...srv.files.keys()] }),
    putTemplateFile: async (id, buf) => { assert.equal(sha(buf), id); srv.files.set(id, buf); },
    getTemplateFile: async (id) => { srv.downloads++; if (!srv.files.has(id)) throw new Error("HTTP 404"); return srv.files.get(id); },
    put: async (key, { data, baseVersion }) => {
      assert.equal(key, "templates");
      if ((srv.doc?.version || 0) !== baseVersion) return { status: 409 };
      for (const i of data.items) for (const r of ["background", "overlay", "preview"]) if (i[r]) assert.ok(srv.files.has(i[r]), `${i.name}/${r}`);
      srv.puts++;
      srv.doc = { version: baseVersion + 1, data: structuredClone(data), updatedAt: new Date().toISOString() };
      return { status: 200, version: baseVersion + 1 };
    },
  };
  return srv;
}

function writeFolder(dir, templates) {
  fs.mkdirSync(dir, { recursive: true });
  const all = {};
  for (const [category, list] of Object.entries(templates)) {
    all[category] = list.map(([name, id, body = `isi ${name}`]) => {
      fs.mkdirSync(path.join(dir, name), { recursive: true });
      fs.writeFileSync(path.join(dir, name, "background.png"), body);
      fs.writeFileSync(path.join(dir, name, "preview.png"), `preview ${name}`);
      return { id, name, preview: `/templates/${name}/background.png`, overlay: null, layout: "4", previewTemplate: `/templates/${name}/preview.png`, slots: null };
    });
  }
  fs.writeFileSync(path.join(dir, "templates.json"), JSON.stringify({ version: 1, categories: Object.keys(templates).map((id) => ({ id, name: id, image: "" })), templates: all }));
}

/** A booth with its own folders; `starter` marks a computer that began with the neutral templates. */
function booth(t, panel, templates, { starter = false } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "pocip-template-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const dir = path.join(root, "templates");
  writeFolder(dir, templates);
  writeFolder(path.join(root, "awal"), PLAIN);
  const plain = createTemplateFiles({ dir: path.join(root, "awal"), work: path.join(root, "work", "awal"), log: quiet });
  const b = { dir, busy: false, changes: 0, clock: Date.now() + 3_600_000 };
  const files = createTemplateFiles({ dir, work: path.join(root, "work"), log: quiet });
  b.sync = createTemplateSync({ files, stateFile: path.join(root, "state.json"), starter: async () => (starter ? plain.read() : null), isBusy: () => b.busy, onChange: () => b.changes++, log: quiet, now: () => b.clock });
  b.round = () => b.sync.sync(panel.meta(), panel.api, "Booth");
  b.list = () => JSON.parse(fs.readFileSync(path.join(dir, "templates.json"), "utf8"));
  b.names = () => Object.values(b.list().templates).flat().map((x) => x.name);
  b.picture = (name, role = "background") => fs.readFileSync(path.join(dir, name, `${role}.png`), "utf8");
  b.edit = (fn) => { const l = b.list(); fn(l); fs.writeFileSync(path.join(dir, "templates.json"), JSON.stringify(l)); };
  return b;
}

test("a template made on one booth reaches the other with its pictures; a removed one goes away", async (t) => {
  const panel = makePanel();
  const a = booth(t, panel, { basic: [["lama", 10]] });
  const b = booth(t, panel, { basic: [["lama", 10]] });
  await a.round();
  await b.round();
  assert.deepEqual([panel.puts, panel.downloads, b.changes], [1, 0, 0]); // the same templates: nothing to fetch

  fs.mkdirSync(path.join(a.dir, "bunga"));
  fs.writeFileSync(path.join(a.dir, "bunga", "background.png"), "bunga!");
  fs.writeFileSync(path.join(a.dir, "bunga", "overlay.png"), "daun!");
  a.edit((l) => { l.categories.push({ id: "musim", name: "Musim", image: "" }); l.templates.musim = [{ id: 99, name: "bunga", overlay: "/templates/bunga/overlay.png", layout: "custom", slots: [{ slotNumber: 1, x: 1.5, y: 2, width: 3, height: 4, rotation: -11 }] }]; });
  await a.round();
  await b.round();
  assert.deepEqual(b.names(), ["lama", "bunga"]);
  assert.deepEqual([b.picture("bunga"), b.picture("bunga", "overlay"), b.changes], ["bunga!", "daun!", 1]);
  const made = b.list().templates.musim[0];
  assert.deepEqual([made.layout, made.slots[0].rotation, made.overlay, made.previewTemplate], ["custom", -11, "/templates/bunga/overlay.png", "/templates/bunga/preview.png"]);
  assert.deepEqual(b.sync.versions(), { templates: 2 });

  b.edit((l) => { l.templates.basic = []; });
  await b.round();
  await a.round();
  assert.deepEqual(a.names(), ["bunga"]);
  assert.equal(a.picture("lama"), "isi lama"); // off the list, the file stays

  const puts = panel.puts;
  await a.round();
  await b.round();
  assert.deepEqual([panel.puts, a.sync.status().lastError], [puts, null]); // at rest
});

test("a computer with its own templates adds them to the studio's; the same name with another look is kept beside it", async (t) => {
  const panel = makePanel();
  const a = booth(t, panel, { basic: [["polos", 1], ["bunga", 2]] });
  const b = booth(t, panel, { basic: [["polos", 1], ["Bunga", 7, "bunga lain"]], sendiri: [["hanya-b", 2]] });
  await a.round();
  await b.round();
  await a.round();
  const all = ["polos", "bunga", "Bunga (2)", "hanya-b"];
  assert.deepEqual([a.names(), b.names()], [all, all]);
  for (const x of [a, b]) assert.deepEqual([x.picture("bunga"), x.picture("Bunga (2)"), x.picture("hanya-b")], ["isi bunga", "bunga lain", "isi hanya-b"]);
  const ids = Object.values(a.list().templates).flat().map((x) => x.id);
  assert.equal(new Set(ids).size, 4);
  assert.deepEqual(a.list().categories.map((c) => c.id), ["basic", "sendiri"]);

  // The same join again (this computer lost its state) adds nothing.
  assert.equal(joinTemplates(cleanDoc(panel.doc.data), cleanDoc(panel.doc.data)).items.length, 4);
});

test("the neutral templates of a new computer never travel, the studio's own replace them", async (t) => {
  const panel = makePanel();
  const fresh = booth(t, panel, PLAIN, { starter: true });
  await fresh.round();
  assert.equal(panel.doc, null); // nothing of the studio's own yet

  const old = booth(t, panel, { basic: [["studio", 50]] });
  await old.round();
  await fresh.round();
  assert.deepEqual(fresh.names(), ["studio"]);

  const touched = booth(t, panel, { basic: [...PLAIN.basic, ["buatan-sendiri", 60]] }, { starter: true });
  await touched.round();
  assert.deepEqual(touched.names(), ["studio", "buatan-sendiri"]);
});

test("a new studio that adds a template shares the neutral ones with it", async (t) => {
  const panel = makePanel();
  const a = booth(t, panel, { basic: [...PLAIN.basic, ["baru", 70]] }, { starter: true });
  await a.round();
  const b = booth(t, panel, PLAIN, { starter: true });
  await b.round();
  assert.deepEqual(b.names(), ["polos", "warna", "baru"]);
});

test("nothing changes on a booth while a customer uses it", async (t) => {
  const panel = makePanel();
  const a = booth(t, panel, { basic: [["x", 1]] });
  const b = booth(t, panel, { basic: [["x", 1]] });
  await a.round();
  await b.round();
  fs.writeFileSync(path.join(a.dir, "x", "background.png"), "gambar baru");
  await a.round();
  b.busy = true;
  await b.round();
  assert.deepEqual([b.picture("x"), b.sync.status().waiting, b.sync.versions()], ["isi x", "booth", { templates: 1 }]);
  b.busy = false;
  await b.round();
  assert.deepEqual([b.picture("x"), b.sync.status().waiting, b.sync.versions()], ["gambar baru", null, { templates: 2 }]);
});

test("changes on two booths at once are both kept", async (t) => {
  const panel = makePanel();
  const a = booth(t, panel, { basic: [["x", 1], ["y", 2]] });
  const b = booth(t, panel, { basic: [["x", 1], ["y", 2]] });
  await a.round();
  await b.round();
  a.edit((l) => { l.templates.basic[0].layout = "6"; });
  b.edit((l) => { l.templates.basic[1].layout = "8"; });
  // Both make a template of the same name, too.
  for (const [k, id] of [[a, 100], [b, 200]]) {
    fs.mkdirSync(path.join(k.dir, "baru"));
    fs.writeFileSync(path.join(k.dir, "baru", "background.png"), `baru ${id}`);
    k.edit((l) => { l.templates.basic.push({ id, name: "baru", overlay: null, layout: "1", slots: null }); });
  }
  await a.round();
  await b.round();
  await a.round();
  for (const k of [a, b]) {
    assert.deepEqual(k.names(), ["x", "y", "baru", "baru (2)"]);
    assert.deepEqual(k.list().templates.basic.slice(0, 2).map((x) => x.layout), ["6", "8"]);
    assert.deepEqual([k.picture("baru"), k.picture("baru (2)")], ["baru 100", "baru 200"]);
  }
});

test("a large preview travels as a small copy, the original stays", async (t) => {
  const panel = makePanel();
  const a = booth(t, panel, { basic: [["foto", 1]] });
  const b = booth(t, panel, {});
  const big = await sharp(crypto.randomBytes(1500 * 2250 * 3), { raw: { width: 1500, height: 2250, channels: 3 } }).png().toBuffer();
  fs.writeFileSync(path.join(a.dir, "foto", "preview.png"), big);
  await a.round();
  await b.round();
  assert.equal(fs.statSync(path.join(a.dir, "foto", "preview.png")).size, big.length);
  const small = fs.readFileSync(path.join(b.dir, "foto", "preview.png"));
  assert.ok(small.length <= MAX_PREVIEW_BYTES, String(small.length));
  assert.equal((await sharp(small).metadata()).format, "png");
  await a.round();
  await b.round();
  assert.equal(panel.puts, 1);
});

test("a failed download leaves the booth as it was and is tried again; a half-made template waits", async (t) => {
  const panel = makePanel();
  const a = booth(t, panel, { basic: [["x", 1], ["y", 2]] });
  await a.round();
  const b = booth(t, panel, { basic: [["z", 3]] });
  const gone = panel.files.get(sha(Buffer.from("isi y")));
  panel.files.set(sha(Buffer.from("isi y")), Buffer.from("rusak"));
  await b.round();
  assert.deepEqual(b.names(), ["z"]);
  assert.match(b.sync.status().lastError, /tidak cocok/);
  panel.files.set(sha(Buffer.from("isi y")), gone);
  await b.round();
  assert.deepEqual([b.names(), b.sync.status().lastError], [["x", "y", "z"], null]);

  const puts = panel.puts;
  b.clock = Date.now();
  b.edit((l) => { l.templates.basic.push({ id: 9, name: "belum-ada-gambar", overlay: null, layout: "1", slots: null }); });
  await b.round();
  assert.equal(panel.puts, puts);
});

test("odd entries never reach the disk", () => {
  const doc = cleanDoc({ categories: [{ id: "a", name: null }, null], items: [
    { id: 1, name: "../server", category: "a", layout: "1" }, { id: 2, name: "baik", category: "a", layout: "1", background: "../../x", slots: "x" }, { id: "3", name: "c", category: "a" }] });
  assert.deepEqual(doc.items.map((i) => [i.name, i.background, i.slots]), [["baik", null, null]]);
  assert.deepEqual(cleanDoc(undefined), { categories: [], items: [] });
});

test("the settings sync passes the version on and says which one is in use; an older panel changes nothing", async (t) => {
  const got = [];
  const templates = { versions: () => ({ templates: 4 }), sync: async (...args) => { got.push(args[0]); } };
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "pocip-template-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const sync = createConfigSync({ stateFile: path.join(root, "s.json"), docs: {}, assets: {}, templates, log: quiet });
  let who;
  await sync.syncOnce({ get: async (w) => { who = w; return { docs: {}, templates: { version: 5 } }; } });
  await sync.syncOnce({ get: async () => ({ docs: {} }) });
  assert.deepEqual([who.versions, got], [{ templates: 4 }, [{ version: 5 }, undefined]]);

  const a = booth(t, makePanel(), { basic: [["x", 1]] });
  await a.sync.sync(undefined, null);
  assert.deepEqual([a.sync.status().supported, a.sync.status().lastError], [false, null]);
});
