import { after, test } from "node:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import assert from "node:assert/strict";
import sharp from "sharp";
import { ADOBE_RGB_ICC, exifColorInfo, iccDescription, jpegWithIcc, printColorPlan, printReadyPhoto } from "../backend/printColor.js";
import { printPhotoUrl } from "../src/utils/printPhotoUrl.js";

// A colour chart in sRGB: skin tones, saturated colours, greys and a dark "spotlight backdrop".
const PATCHES = [
  [224, 172, 140], [198, 134, 103], [141, 85, 60], [220, 40, 40], [40, 170, 60],
  [40, 70, 200], [240, 200, 40], [150, 60, 170], [245, 245, 245], [128, 128, 128],
  [60, 60, 60], [20, 20, 20], [235, 225, 240], [30, 25, 35],
];
const P = 40;
const W = PATCHES.length * P;
function chart() {
  const raw = Buffer.alloc(W * P * 3);
  for (let x = 0; x < W; x++) for (let y = 0; y < P; y++) PATCHES[Math.floor(x / P)].forEach((v, k) => { raw[(y * W + x) * 3 + k] = v; });
  return sharp(raw, { raw: { width: W, height: P, channels: 3 } });
}
const JPEG = { quality: 100, chromaSubsampling: "4:4:4" };

/** EXIF as a Canon/Sony camera set to "Adobe RGB" writes it: ColorSpace Uncalibrated + Interop "R03". */
function adobeCameraExif() {
  const t = Buffer.alloc(86);
  t.write("II", 0, "latin1"); t.writeUInt16LE(42, 2); t.writeUInt32LE(8, 4);
  t.writeUInt16LE(1, 8); t.writeUInt16LE(0x8769, 10); t.writeUInt16LE(4, 12); t.writeUInt32LE(1, 14); t.writeUInt32LE(26, 18);
  t.writeUInt16LE(2, 26);
  t.writeUInt16LE(0xa001, 28); t.writeUInt16LE(3, 30); t.writeUInt32LE(1, 32); t.writeUInt16LE(0xffff, 36);
  t.writeUInt16LE(0xa005, 40); t.writeUInt16LE(4, 42); t.writeUInt32LE(1, 44); t.writeUInt32LE(56, 48);
  t.writeUInt16LE(2, 56);
  t.writeUInt16LE(0x0001, 58); t.writeUInt16LE(2, 60); t.writeUInt32LE(4, 62); t.write("R03\0", 66, "latin1");
  t.writeUInt16LE(0x0002, 70); t.writeUInt16LE(7, 72); t.writeUInt32LE(4, 74); t.write("0100", 78, "latin1");
  const head = Buffer.from("Exif\0\0", "latin1");
  const app1 = Buffer.alloc(4); app1[0] = 0xff; app1[1] = 0xe1; app1.writeUInt16BE(2 + head.length + t.length, 2);
  return Buffer.concat([app1, head, t]);
}

async function variants() {
  const adobeTagged = await chart().withIccProfile(iccFile()).jpeg(JPEG).toBuffer();
  const adobePixels = await sharp(adobeTagged).keepIccProfile().raw().toBuffer({ resolveWithObject: true });
  const adobeUntagged = await sharp(adobePixels.data, { raw: adobePixels.info }).jpeg(JPEG).toBuffer();
  const adobeCamera = Buffer.concat([adobeUntagged.subarray(0, 2), adobeCameraExif(), adobeUntagged.subarray(2)]);
  return {
    srgb: await chart().jpeg(JPEG).toBuffer(),
    srgbTagged: await chart().withIccProfile("srgb").jpeg(JPEG).toBuffer(),
    adobeTagged,
    displayP3: await chart().withIccProfile("p3").jpeg(JPEG).toBuffer(),
    cmyk: await chart().withIccProfile("cmyk").jpeg({ quality: 100 }).toBuffer(),
    adobeCamera,
  };
}

// sharp takes a custom output profile only as a file.
const iccDir = fs.mkdtempSync(path.join(os.tmpdir(), "pocip-icc-"));
after(() => fs.rmSync(iccDir, { recursive: true, force: true }));
function iccFile() {
  const file = path.join(iccDir, "adobe.icc");
  if (!fs.existsSync(file)) fs.writeFileSync(file, ADOBE_RGB_ICC);
  return file;
}

/** Patch colours as the print canvas gets them: 8-bit numbers with no profile applied. */
async function patchesAsCanvasReads(buffer) {
  const { data, info } = await sharp(buffer).keepIccProfile().raw().toBuffer({ resolveWithObject: true });
  return PATCHES.map((_, i) => {
    const o = (Math.floor(P / 2) * info.width + i * P + P / 2) * info.channels;
    return [data[o], data[o + 1], data[o + 2]];
  });
}
const maxDiff = (a, b) => Math.max(...a.flatMap((px, i) => px.map((v, k) => Math.abs(v - b[i][k]))));

test("reads profile names and the camera's Adobe RGB marker", async () => {
  const v = await variants();
  assert.match(iccDescription((await sharp(v.srgbTagged).metadata()).icc), /sRGB/);
  assert.match(iccDescription((await sharp(v.displayP3).metadata()).icc), /P3/);
  assert.match(iccDescription(ADOBE_RGB_ICC), /Adobe RGB/);
  assert.equal(iccDescription(Buffer.from("broken")), "");
  assert.deepEqual(exifColorInfo((await sharp(v.adobeCamera).metadata()).exif), { colorSpace: 0xffff, interopIndex: "R03" });
  assert.deepEqual(exifColorInfo(undefined), { colorSpace: null, interopIndex: null });
});

test("only photos that are not plain sRGB are converted", async () => {
  const v = await variants();
  const plan = async (b) => printColorPlan(await sharp(b).metadata());
  assert.equal((await plan(v.srgb)).convert, false);
  assert.equal((await plan(v.srgbTagged)).convert, false);
  assert.equal((await plan(v.adobeTagged)).convert, true);
  assert.equal((await plan(v.displayP3)).convert, true);
  assert.deepEqual(await plan(v.cmyk), { convert: true, reason: "CMYK" });
  assert.equal((await plan(v.adobeCamera)).assumeAdobeRgb, true);
  assert.equal(await printReadyPhoto(v.srgb), null, "plain sRGB is sent as it is");
});

test("every profile reaches the canvas as the sRGB colours of the photo", async () => {
  const v = await variants();
  for (const name of ["adobeTagged", "displayP3", "adobeCamera"]) {
    const ready = await printReadyPhoto(v[name]);
    assert.equal(ready.contentType, "image/jpeg");
    const meta = await sharp(ready.buffer).metadata();
    assert.equal(meta.icc, undefined, `${name}: no profile left for the browser to misread`);
    assert.equal(meta.space, "srgb");
    const got = await patchesAsCanvasReads(ready.buffer);
    assert.ok(maxDiff(got, PATCHES) <= 4, `${name}: off by ${maxDiff(got, PATCHES)}`);
  }
});

test("before the fix: a camera's Adobe RGB photo reaches the canvas pale", async () => {
  const v = await variants();
  const before = await patchesAsCanvasReads(v.adobeCamera); // what Chromium drew: numbers taken as sRGB
  const after = await patchesAsCanvasReads((await printReadyPhoto(v.adobeCamera)).buffer);
  assert.ok(maxDiff(before, PATCHES) >= 25, `expected a visible shift, got ${maxDiff(before, PATCHES)}`);
  assert.ok(before[3][0] <= 195, `red is dulled before the fix, got ${before[3]}`);
  assert.ok(maxDiff(after, PATCHES) <= 4);
});

test("CMYK photos are converted with their own profile, blacks stay black", async () => {
  const v = await variants();
  const ready = await printReadyPhoto(v.cmyk);
  const meta = await sharp(ready.buffer).metadata();
  assert.equal(meta.space, "srgb");
  assert.equal(meta.channels, 3);
  const got = await patchesAsCanvasReads(ready.buffer);
  const lcms = await patchesAsCanvasReads(await sharp(v.cmyk).toColourspace("srgb").png().toBuffer());
  assert.ok(maxDiff(got, lcms) <= 4);
  assert.ok(got[11].every((c) => c < 40), `near-black patch must stay dark, got ${got[11]}`);
  const grey = got[9];
  assert.ok(Math.max(...grey) - Math.min(...grey) <= 6, `mid grey must stay neutral, got ${grey}`);
});

test("rotation from EXIF is applied, since the converted copy carries no EXIF", async () => {
  const rotated = await chart().withMetadata({ orientation: 6 }).withIccProfile("p3").jpeg(JPEG).toBuffer();
  const ready = await printReadyPhoto(rotated);
  const meta = await sharp(ready.buffer).metadata();
  assert.deepEqual([meta.width, meta.height, meta.orientation], [P, W, undefined]);
});

test("photos with transparency stay PNG", async () => {
  const png = await chart().ensureAlpha(0.5).withIccProfile("p3").png().toBuffer();
  const ready = await printReadyPhoto(png);
  assert.equal(ready.contentType, "image/png");
  assert.equal((await sharp(ready.buffer).metadata()).hasAlpha, true);
});

test("the ICC segment lands after the JPEG's EXIF", async () => {
  const v = await variants();
  const out = jpegWithIcc(v.adobeCamera, ADOBE_RGB_ICC);
  assert.equal(out.readUInt16BE(2), 0xffe1, "EXIF stays the first segment");
  assert.match(iccDescription((await sharp(out).metadata()).icc), /Adobe RGB/);
  assert.throws(() => jpegWithIcc(Buffer.from("not a jpeg"), ADOBE_RGB_ICC), /JPEG/);
});

test("gallery photos load through /print-photos/, everything else as before", () => {
  assert.equal(printPhotoUrl("http://localhost:5000/photos/IMG_0001.JPG"), "http://localhost:5000/print-photos/IMG_0001.JPG");
  assert.equal(printPhotoUrl("/photos/a%20b.jpg"), "/print-photos/a%20b.jpg");
  assert.equal(printPhotoUrl("http://localhost:5000/templates/x/background.png"), "http://localhost:5000/templates/x/background.png");
  assert.equal(printPhotoUrl("blob:http://localhost:5173/abc"), "blob:http://localhost:5173/abc");
  assert.equal(printPhotoUrl(undefined), undefined);
});
