import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import { createExtrasCache, createDriveExtras, EXTRAS_MAX_AGE_MS } from "../backend/driveExtras.js";
import { normalizeDriveSettings, parseDriveCloud } from "../backend/driveCloud.js";
import { createConfigApi } from "../backend/configSync.js";

const quiet = { log() {}, warn() {} };
const bytes = (text) => Buffer.from(text);
const fileFor = (n, content, extra = {}) => ({
  id: `00000000-0000-4000-8000-00000000000${n}`, name: `File ${n}.jpg`, access: "folder",
  size: bytes(content).length, sha256: crypto.createHash("sha256").update(content).digest("hex"), ...extra,
});
function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "drive-extras-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test("the panel's extra files are checked; a panel without the feature gives none", () => {
  assert.deepEqual(parseDriveCloud({}).files, []);
  const good = fileFor(1, "izin", { name: "IZIN POSTING 🥰.jpg", access: "comment" });
  assert.deepEqual(parseDriveCloud({ files: [
    good, { ...good, id: "../../etc" }, { ...good, sha256: "x" }, { ...good, name: "virus.exe" }, { ...good, size: 0 }, null,
  ] }).files, [good]);
  assert.equal(parseDriveCloud({ files: [{ ...good, name: "a/..\\b.pdf", access: "writer" }] }).files[0].name, "a .. b.pdf");
  assert.equal(parseDriveCloud({ files: [{ ...good, access: "writer" }] }).files[0].access, "folder");
  assert.equal(normalizeDriveSettings({ link: "comment" }).link, "comment");
});

test("files are downloaded once, checked, replaced and cleaned up", async (t) => {
  const dir = path.join(tempDir(t), "drive-files");
  const cache = createExtrasCache({ dir, log: quiet });
  const a = fileFor(1, "izin"), b = fileFor(2, "harga");
  const asked = [];
  const content = { [a.id]: "izin", [b.id]: "rusak" };
  const download = async (id) => { asked.push(id); return bytes(content[id]); };
  await cache.sync([a, b], download);
  assert.equal(fs.readFileSync(cache.path(a), "utf8"), "izin");
  assert.equal(cache.path(b), null); // contents do not match: not kept
  content[b.id] = "harga";
  await cache.sync([a, b], download);
  assert.deepEqual(asked, [a.id, b.id, b.id]);
  assert.equal(fs.readdirSync(dir).length, 2);

  const a2 = { ...fileFor(1, "izin baru"), id: a.id };
  content[a.id] = "izin baru";
  await cache.sync([a2], download);
  assert.equal(fs.readFileSync(cache.path(a2), "utf8"), "izin baru");
  assert.equal(fs.readdirSync(dir).length, 1); // old copy and the deleted file are gone
  await cache.sync([], download);
  assert.equal(fs.readdirSync(dir).length, 0);
});

/** driveExtras with a fake Drive. */
function rig(t, files, { fail = () => null } = {}) {
  const jobsFile = path.join(tempDir(t), "jobs.json");
  const state = { files, uploads: [], comments: [], clock: 1_000_000 };
  const make = () => createDriveExtras({
    jobsFile, log: quiet, now: () => state.clock, getFiles: () => state.files,
    getPath: (f) => (state.missing === f.id ? null : `/local/${f.id}`),
    upload: async (folderId, f, localPath, { again }) => {
      const err = fail("upload", f);
      if (err) throw err;
      state.uploads.push([folderId, f.name, localPath, again]);
      return `drive-${f.id.slice(-1)}`;
    },
    allowComments: async (id) => { const err = fail("comment"); if (err) throw err; state.comments.push(id); },
  });
  return { state, make, extras: make() };
}

test("every new session folder gets a copy; only the chosen file opens for comments", async (t) => {
  const { state, extras } = rig(t, [fileFor(1, "izin", { access: "comment" }), fileFor(2, "harga")]);
  await extras.add("folder-A", "anyone");
  assert.deepEqual(state.uploads.map((u) => u.slice(0, 2)), [["folder-A", "File 1.jpg"], ["folder-A", "File 2.jpg"]]);
  assert.deepEqual(state.comments, ["drive-1"]);
  assert.deepEqual(extras.pending(), []);

  state.comments.length = 0;
  await extras.add("folder-B", "comment"); // the folder already allows it
  await extras.add("folder-C", "private"); // must not open the file to anyone
  assert.deepEqual(state.comments, []);
  assert.equal(state.uploads.length, 6);
});

test("a failed file is retried without sending it twice, also after a restart", async (t) => {
  let broken = "upload";
  const { state, make, extras } = rig(t, [fileFor(1, "izin", { access: "comment" })], { fail: (step) => (step === broken ? new Error("offline") : null) });
  await extras.add("folder-A", "anyone");
  assert.equal(extras.pending()[0].lastError, "offline");
  broken = "comment"; // uploaded this time, but not opened for comments
  await make().process();
  assert.equal(state.uploads.length, 1);
  assert.equal(state.uploads[0][3], true); // told to look for a copy from the first try
  assert.equal(extras.pending()[0].driveFileId, "drive-1");
  broken = null;
  await make().process();
  assert.equal(state.uploads.length, 1);
  assert.deepEqual(state.comments, ["drive-1"]);
  assert.deepEqual(extras.pending(), []);
});

test("a file not downloaded yet waits; a removed file, deleted folder or day-old job is dropped", async (t) => {
  const one = fileFor(1, "izin");
  let error = null;
  const { state, extras } = rig(t, [one], { fail: () => error });
  state.missing = one.id;
  await extras.add("folder-A", "anyone");
  assert.equal(extras.pending().length, 1);
  state.clock += EXTRAS_MAX_AGE_MS + 1;
  await extras.process();
  assert.deepEqual(extras.pending(), []);

  await extras.add("folder-B", "anyone");
  state.files = []; // owner deleted it in the panel
  await extras.process();
  assert.deepEqual(extras.pending(), []);

  state.files = [one];
  state.missing = null;
  error = Object.assign(new Error("File not found"), { code: 404 });
  await extras.add("folder-gone", "anyone");
  assert.deepEqual(extras.pending(), []);
  assert.equal(state.uploads.length, 0);
});

test("a session added while files are being sent is not lost", async (t) => {
  const { state, extras } = rig(t, [fileFor(1, "izin")]);
  await Promise.all([extras.add("folder-A", "anyone"), extras.add("folder-B", "anyone")]);
  assert.deepEqual(state.uploads.map((u) => u[0]).sort(), ["folder-A", "folder-B"]);
  assert.deepEqual(extras.pending(), []);
});

test("the file is asked from the panel with the branch token", async () => {
  const calls = [];
  const api = createConfigApi({ url: "https://panel.test", token: "branch-token" }, {
    fetchImpl: async (url, o) => { calls.push([o.method, url, o.headers["X-Pocip-Token"]]); return { ok: true, arrayBuffer: async () => bytes("izin") }; },
  });
  assert.equal((await api.getDriveFile("abc")).toString(), "izin");
  assert.deepEqual(calls, [["GET", "https://panel.test/api/v1/drive/files/abc", "branch-token"]]);
});

// The real functions from gdrive.js against a fake Drive.
test("extra files are tagged, found again after an unclear failure, and opened for comments", async () => {
  const source = fs.readFileSync(new URL("../gdrive.js", import.meta.url), "utf8");
  const made = [], perms = [];
  let existing = [];
  const drive = {
    files: {
      list: async ({ q }) => ({ data: { files: q.includes("key='pocipFile'") && q.includes("'folder-A' in parents") ? existing : [] } }),
      create: async ({ requestBody }) => { made.push(requestBody); return { data: { id: "new-file" } }; },
    },
    permissions: { create: async (args) => { perms.push(args); return {}; } },
  };
  const ctx = { getDriveClient: async () => drive, fs: { createReadStream: () => "stream" } };
  const start = source.indexOf("export async function uploadExtraFile"), end = source.indexOf("/**", source.indexOf("export async function allowFileComments"));
  assert.ok(start > 0 && end > start);
  vm.runInNewContext(`${source.slice(start, end).replaceAll("export ", "")}\nthis.up = uploadExtraFile; this.allow = allowFileComments;`, ctx);
  const file = fileFor(1, "izin", { name: "IZIN.jpg" });
  assert.equal(await ctx.up("folder-A", file, "/x"), "new-file");
  assert.equal(made[0].name, "IZIN.jpg");
  assert.equal(made[0].appProperties.pocipFile, file.id);
  existing = [{ id: "already-there" }];
  assert.equal(await ctx.up("folder-A", file, "/x", { again: true }), "already-there");
  assert.equal(made.length, 1);
  await ctx.allow("new-file");
  assert.equal(perms[0].fileId, "new-file");
  assert.equal(perms[0].requestBody.role, "commenter");
  assert.equal(perms[0].requestBody.type, "anyone");
});

test("no studio's own consent letter is built into the app", () => {
  for (const f of ["gdrive.js", "electron-builder.yml"]) {
    assert.equal(fs.readFileSync(new URL(`../${f}`, import.meta.url), "utf8").includes("izin_posting"), false);
  }
});
