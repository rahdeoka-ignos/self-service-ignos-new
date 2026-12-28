import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { createAddonMedia, installerAppDir, addonMediaSlot, sniffMedia, mediaProblem, COPY_DONE_FILE, MAX_ADDON_MEDIA_BYTES } from "../backend/addonMedia.js";
import { staffMayCall } from "../backend/security.js";

const MP4 = Buffer.concat([Buffer.from([0, 0, 0, 0x20]), Buffer.from("ftypisom"), Buffer.alloc(200, 7)]);
const MOV = Buffer.concat([Buffer.from([0, 0, 0, 0x14]), Buffer.from("ftypqt  "), Buffer.alloc(50)]);
const PNG = Buffer.concat([Buffer.from([0x89]), Buffer.from("PNG\r\n\x1a\n"), Buffer.alloc(40, 1)]);

function setup(t) {
  const appDir = fs.mkdtempSync(path.join(os.tmpdir(), "pocip-addon-app-"));
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), "pocip-addon-data-"));
  t.after(() => { fs.rmSync(appDir, { recursive: true, force: true }); fs.rmSync(dataRoot, { recursive: true, force: true }); });
  fs.mkdirSync(path.join(appDir, "dist", "addons"), { recursive: true });
  fs.writeFileSync(path.join(appDir, "dist", "addons", "keychain-kotak-plastik.png"), PNG);
  return { appDir, dataRoot, media: createAddonMedia({ dataRoot, appDir }) };
}

test("only plain /addons/<file> pictures and videos are replaceable", () => {
  assert.equal(addonMediaSlot("/addons/cetak4r.mp4"), "cetak4r.mp4");
  assert.equal(addonMediaSlot("/addons/keychain-kotak-plastik.png"), "keychain-kotak-plastik.png");
  for (const bad of ["/addons/idcard/background-blue.jpg", "/addons/../server.js", "/addons/x.exe", "https://x/addons/a.mp4", "", undefined, "/addons/.hidden.mp4"]) {
    assert.equal(addonMediaSlot(bad), null, String(bad));
  }
});

test("file contents decide, not the name: an MP4 slot takes MP4 only, a picture slot any picture", () => {
  assert.equal(sniffMedia(MP4), "mp4");
  assert.equal(sniffMedia(MOV), "mov");
  assert.equal(sniffMedia(PNG), "png");
  assert.equal(mediaProblem("cetak4r.mp4", "mp4"), null);
  assert.match(mediaProblem("cetak4r.mp4", "png"), /MP4/);
  assert.match(mediaProblem("cetak4r.mp4", "mov"), /MOV/);
  assert.equal(mediaProblem("idcard-red.png", "jpeg"), null);
  assert.match(mediaProblem("idcard-red.png", "mp4"), /gambar/);
});

test("a new video goes into the data folder whole, shows as the studio's own, and reset removes it", async (t) => {
  const { dataRoot, media } = setup(t);
  assert.equal(media.list().files["cetak4r.mp4"], undefined);
  const saved = await media.save("cetak4r.mp4", Readable.from([MP4.subarray(0, 5), MP4.subarray(5)]), MP4.length);
  assert.equal(saved.custom.size, MP4.length);
  assert.equal(saved.builtIn, false);
  assert.deepEqual(fs.readFileSync(path.join(dataRoot, "public", "addons", "cetak4r.mp4")), MP4);
  assert.deepEqual(fs.readdirSync(path.join(dataRoot, "public", "addons")), ["cetak4r.mp4"], "no temp file left");
  assert.equal(media.list().files["cetak4r.mp4"].kind, "video");

  const back = media.reset("cetak4r.mp4");
  assert.equal(back.custom, null);
  assert.equal(fs.existsSync(path.join(dataRoot, "public", "addons", "cetak4r.mp4")), false);
});

test("a wrong file, a bad name or a too-big upload is refused and the old file stays", async (t) => {
  const { dataRoot, media } = setup(t);
  await media.save("cetak4r.mp4", Readable.from([MP4]), MP4.length);
  await assert.rejects(media.save("cetak4r.mp4", Readable.from([PNG]), PNG.length), (e) => e.status === 400 && /MP4/.test(e.message));
  await assert.rejects(media.save("cetak4r.mp4", Readable.from([MOV]), MOV.length), (e) => e.status === 400 && /MOV/.test(e.message));
  await assert.rejects(media.save("../server.js", Readable.from([MP4]), MP4.length), (e) => e.status === 400);
  await assert.rejects(media.save("cetak4r.mp4", Readable.from([MP4]), MAX_ADDON_MEDIA_BYTES + 1), (e) => e.status === 413);
  assert.deepEqual(fs.readFileSync(path.join(dataRoot, "public", "addons", "cetak4r.mp4")), MP4);
  assert.deepEqual(fs.readdirSync(path.join(dataRoot, "public", "addons")), ["cetak4r.mp4"]);
  // A picture replaces a built-in picture; reset brings the built-in back.
  const own = await media.save("keychain-kotak-plastik.png", Readable.from([PNG, Buffer.from("x")]), PNG.length + 1);
  assert.equal(own.builtIn, true);
  assert.ok(own.custom);
  assert.equal(media.reset("keychain-kotak-plastik.png").custom, null);
});

test("a git checkout without its own data folder cannot replace files (they are tracked code)", async (t) => {
  const appDir = fs.mkdtempSync(path.join(os.tmpdir(), "pocip-addon-same-"));
  t.after(() => fs.rmSync(appDir, { recursive: true, force: true }));
  const media = createAddonMedia({ dataRoot: appDir, appDir });
  assert.equal(media.list().editable, false);
  await assert.rejects(media.save("cetak4r.mp4", Readable.from([MP4]), MP4.length), (e) => e.status === 409);
  assert.throws(() => media.reset("cetak4r.mp4"), (e) => e.status === 409);
});

test("videos left in the old kiosk folder are copied once; pictures the build already has are not", async (t) => {
  const { appDir, dataRoot, media } = setup(t);
  const old = fs.mkdtempSync(path.join(os.tmpdir(), "pocip-addon-old-"));
  t.after(() => fs.rmSync(old, { recursive: true, force: true }));
  fs.mkdirSync(path.join(old, "public", "addons", "idcard"), { recursive: true });
  fs.writeFileSync(path.join(old, "public", "addons", "cetak4r.mp4"), MP4);
  fs.writeFileSync(path.join(old, "public", "addons", "keychain.mp4"), MP4);
  fs.writeFileSync(path.join(old, "public", "addons", "broken.mp4"), PNG); // not a video: skipped
  fs.writeFileSync(path.join(old, "public", "addons", "keychain-kotak-plastik.png"), PNG); // same as built in
  fs.writeFileSync(path.join(old, "public", "addons", "notes.txt"), "x");
  // The studio already chose its own keychain video: it is kept.
  fs.mkdirSync(path.join(dataRoot, "public", "addons"), { recursive: true });
  const own = Buffer.concat([MP4, Buffer.from("own")]);
  fs.writeFileSync(path.join(dataRoot, "public", "addons", "keychain.mp4"), own);
  fs.writeFileSync(path.join(dataRoot, "public", "addons", ".upload-abc123"), "half"); // interrupted upload

  // Not imported from anywhere: nothing to do, and it will look again later.
  assert.deepEqual(await media.copyFromOldFolder(), []);
  assert.equal(fs.existsSync(path.join(dataRoot, COPY_DONE_FILE)), false);
  assert.equal(fs.existsSync(path.join(dataRoot, "public", "addons", ".upload-abc123")), false);

  // Old folder not reachable right now: try again next start.
  fs.writeFileSync(path.join(dataRoot, ".pocip-data.json"), JSON.stringify({ importedFrom: path.join(old, "missing") }));
  assert.deepEqual(await media.copyFromOldFolder(), []);
  assert.equal(fs.existsSync(path.join(dataRoot, COPY_DONE_FILE)), false);

  fs.writeFileSync(path.join(dataRoot, ".pocip-data.json"), JSON.stringify({ importedFrom: old }));
  assert.deepEqual(await media.copyFromOldFolder(), ["cetak4r.mp4"]);
  assert.deepEqual(fs.readFileSync(path.join(dataRoot, "public", "addons", "keychain.mp4")), own);
  assert.deepEqual(fs.readdirSync(path.join(dataRoot, "public", "addons")).sort(), ["cetak4r.mp4", "keychain.mp4"]);
  assert.ok(fs.existsSync(path.join(dataRoot, COPY_DONE_FILE)));

  // Once only: a video the studio removed afterwards does not come back.
  media.reset("cetak4r.mp4");
  assert.deepEqual(await media.copyFromOldFolder(), []);
  assert.equal(fs.existsSync(path.join(dataRoot, "public", "addons", "cetak4r.mp4")), false);
  assert.ok(appDir);
});

test("after an update, videos the installer's own app folder still has come back, each once", async (t) => {
  const { dataRoot, media } = setup(t);
  const installer = fs.mkdtempSync(path.join(os.tmpdir(), "pocip-addon-installer-"));
  t.after(() => fs.rmSync(installer, { recursive: true, force: true }));
  fs.mkdirSync(path.join(installer, "dist", "addons"), { recursive: true });
  fs.writeFileSync(path.join(installer, "dist", "addons", "cetak4r.mp4"), MP4);
  fs.writeFileSync(path.join(installer, "dist", "addons", "keychain.mp4"), MP4);
  fs.writeFileSync(path.join(installer, "dist", "addons", "broken.mp4"), PNG); // not a video: skipped
  fs.writeFileSync(path.join(installer, "dist", "addons", "keychain-kotak-plastik.png"), Buffer.concat([PNG, Buffer.from("old")])); // the running app has its own
  fs.mkdirSync(path.join(dataRoot, "public", "addons"), { recursive: true });
  const own = Buffer.concat([MP4, Buffer.from("own")]);
  fs.writeFileSync(path.join(dataRoot, "public", "addons", "keychain.mp4"), own); // studio's own video stays

  assert.deepEqual(await media.copyFromInstaller(null), []);
  assert.deepEqual(await media.copyFromInstaller(installer), ["cetak4r.mp4"]);
  assert.deepEqual(fs.readFileSync(path.join(dataRoot, "public", "addons", "cetak4r.mp4")), MP4);
  assert.deepEqual(fs.readFileSync(path.join(dataRoot, "public", "addons", "keychain.mp4")), own);
  assert.deepEqual(fs.readdirSync(path.join(dataRoot, "public", "addons")).sort(), ["cetak4r.mp4", "keychain.mp4"]);
  assert.equal(media.list().files["cetak4r.mp4"].custom.size, MP4.length);

  // "Pakai bawaan" afterwards is not undone at the next start.
  media.reset("cetak4r.mp4");
  assert.deepEqual(await media.copyFromInstaller(installer), []);
  // Running straight from the installer's folder (no update yet): nothing to copy.
  const same = createAddonMedia({ dataRoot, appDir: installer });
  assert.deepEqual(await same.copyFromInstaller(installer), []);
});

test("the installer's app folder is found next to the Electron binary on Mac and Windows", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "pocip-addon-exe-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const mac = path.join(root, "Pocip Kiosk.app", "Contents");
  fs.mkdirSync(path.join(mac, "Resources", "app"), { recursive: true });
  fs.writeFileSync(path.join(mac, "Resources", "app", "package.json"), "{}");
  assert.equal(installerAppDir({ desktop: true, platform: "darwin", execPath: path.join(mac, "MacOS", "Pocip Kiosk") }), path.join(mac, "Resources", "app"));
  const win = path.join(root, "Pocip Kiosk");
  fs.mkdirSync(path.join(win, "resources", "app"), { recursive: true });
  fs.writeFileSync(path.join(win, "resources", "app", "package.json"), "{}");
  assert.equal(installerAppDir({ desktop: true, platform: "win32", execPath: path.join(win, "Pocip Kiosk.exe") }), path.join(win, "resources", "app"));
  assert.equal(installerAppDir({ desktop: false, platform: "win32", execPath: path.join(win, "Pocip Kiosk.exe") }), null);
  assert.equal(installerAppDir({ desktop: true, platform: "win32", execPath: path.join(root, "nowhere", "x.exe") }), null);
});

test("replacing add-on media is for the owner only, and the server serves the data folder before the build", () => {
  for (const route of ["GET /addon-media", "PUT /addon-media/cetak4r.mp4", "DELETE /addon-media/cetak4r.mp4"]) {
    assert.equal(staffMayCall(route), false, route);
  }
  const server = fs.readFileSync(new URL("../server.js", import.meta.url), "utf8");
  const own = server.indexOf('app.use("/addons", express.static(addonMedia.customDir))');
  const build = server.indexOf("app.use(express.static(DIST_DIR");
  assert.ok(own > 0 && build > own, "data folder /addons comes before the build");
  assert.match(server, /\(\?!api\\\/\|photos\\\/\|thumbs\\\/\|templates\\\/\|img\\\/branding\\\/\|addons\\\/\)/);
});

test("every default add-on has its own video or picture in the app, small enough for an update", () => {
  const source = fs.readFileSync(new URL("../src/types/pricing.ts", import.meta.url), "utf8");
  const names = [...source.matchAll(/image: "\/addons\/([^"]+)"/g)].map((m) => m[1]);
  assert.ok(names.length >= 20);
  for (const name of names) {
    const { size } = fs.statSync(new URL(`../public/addons/${name}`, import.meta.url));
    assert.ok(size > 0 && size < 5 * 1024 * 1024, `${name}: ${size}`);
  }
});
