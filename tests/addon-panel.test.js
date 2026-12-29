import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createAddonPanel, parseAddonPanel } from "../backend/addonPanel.js";
import { createConfigApi, createConfigSync } from "../backend/configSync.js";

const quiet = { log() {}, warn() {} };
const uuid = (n) => `00000000-0000-4000-8000-00000000000${n}`;
const entry = (n, slot, ext, body) => ({ slot, id: uuid(n), name: `${uuid(n)}.${ext}`, size: body.length, sha256: crypto.createHash("sha256").update(body).digest("hex") });

function setup(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "pocip-addon-panel-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return { root, panel: createAddonPanel({ file: path.join(root, "data", "addon-panel.json"), dir: path.join(root, "media"), log: quiet }) };
}

test("odd entries from the server are left out; an older server says nothing", () => {
  const good = entry(1, "cetak4r.mp4", "jpg", Buffer.from("x"));
  assert.equal(parseAddonPanel(undefined), null);
  assert.deepEqual(parseAddonPanel([good, { ...good }, { ...good, slot: "../server.js" }, { ...good, slot: "b.mp4", name: "../x.jpg" }, { ...good, slot: "c.mp4", id: "../../x" },
    { ...good, slot: "d.mp4", size: 1e9 }, { ...good, slot: "e.mp4", name: "x.exe" }, null]), [good]);
});

test("a picture from the panel replaces a video once it is downloaded, and goes away again", async (t) => {
  const { root, panel } = setup(t);
  const [a, b] = [Buffer.from("gambar baru"), Buffer.from("video lain")];
  const bodies = { [uuid(1)]: a, [uuid(2)]: b };
  const asked = [];
  const download = async (id) => { asked.push(id); return bodies[id]; };
  const first = entry(1, "cetak4r.mp4", "jpg", a);

  assert.equal(await panel.sync([first], async () => { throw new Error("HTTP 500"); }), false);
  assert.deepEqual(panel.urls(), {}); // not here yet: the built-in one stays
  assert.equal(panel.list()["cetak4r.mp4"].url, null);

  assert.equal(await panel.sync([first], download), true);
  const url = panel.urls()["cetak4r.mp4"];
  assert.match(url, /^\/addons\/panel\/[\w-]+\.jpg$/);
  assert.deepEqual(fs.readFileSync(path.join(root, "media", path.basename(url))), a);
  assert.equal(await panel.sync([first], download), false);
  assert.deepEqual(asked, [uuid(1)]); // once

  assert.equal(await panel.sync([entry(2, "cetak4r.mp4", "mp4", b)], download), true);
  assert.notEqual(panel.urls()["cetak4r.mp4"], url);
  assert.equal(fs.readdirSync(path.join(root, "media")).length, 1); // the old one is gone

  assert.equal(await panel.sync(undefined, download), false); // an older server changes nothing
  assert.equal(Object.keys(panel.urls()).length, 1);
  assert.equal(await panel.sync([], download), true);
  assert.deepEqual([panel.urls(), fs.readdirSync(path.join(root, "media"))], [{}, []]);
});

test("a file that does not match its hash is never shown", async (t) => {
  const { panel } = setup(t);
  await panel.sync([entry(1, "a.mp4", "mp4", Buffer.from("asli"))], async () => Buffer.from("beda"));
  assert.deepEqual(panel.urls(), {});
});

test("the settings sync passes the list on, and downloads with the branch token", async (t) => {
  const { root } = setup(t);
  const calls = [];
  const api = createConfigApi({ url: "https://panel.test", token: "rahasia" }, { fetchImpl: async (url, init) => {
    calls.push([url, init.headers["X-Pocip-Token"]]);
    return url.endsWith("/config") ? Response.json({ docs: {}, assets: [], addonMedia: [{ slot: "a.mp4" }] }) : new Response("isi");
  } });
  let got;
  const sync = createConfigSync({ stateFile: path.join(root, "sync.json"), docs: {}, assets: {}, onAddonMedia: (list, a) => { got = [list, a]; }, log: quiet });
  await sync.syncOnce(api);
  assert.deepEqual(got[0], [{ slot: "a.mp4" }]);
  assert.equal((await got[1].getAddonMedia(uuid(1))).toString(), "isi");
  assert.deepEqual(calls[1], [`https://panel.test/api/v1/addon-media/${uuid(1)}`, "rahasia"]);
});
