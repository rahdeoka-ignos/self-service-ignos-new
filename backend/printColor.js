// Photos go onto the print sheet through a browser canvas (src/utils/print4r.ts and friends).
// Chromium converts most ICC-tagged RGB photos to sRGB itself, but not all of them:
//   - CMYK JPEGs come out with lifted blacks and tinted greys;
//   - cameras set to "Adobe RGB" (Canon, Sony, …) embed no ICC profile, only an EXIF marker
//     (ColorSpace = Uncalibrated + Interop index "R03"), so the browser reads Adobe RGB numbers
//     as sRGB and the print comes out flat and pale.
// Saving the photo again through WhatsApp or a PDF fixed it because that turns it into plain sRGB.
// This module does the same before a photo reaches the canvas: every photo that is not already
// plain 8-bit sRGB is converted to it here (lcms, via sharp), and the canvas only sees sRGB.
import sharp from "sharp";

const s15 = (v) => Math.round(v * 65536);

function rgbMatrixProfile({ name, red, green, blue, gamma }) {
  const text = (sig, s) => {
    const ascii = Buffer.from(`${s}\0`, "ascii");
    if (sig === "desc") {
      const b = Buffer.alloc(12 + ascii.length + 8 + 3 + 67);
      b.write("desc", 0, "ascii"); b.writeUInt32BE(ascii.length, 8); ascii.copy(b, 12);
      return b;
    }
    const b = Buffer.alloc(8 + ascii.length);
    b.write("text", 0, "ascii"); ascii.copy(b, 8);
    return b;
  };
  const xyz = ([x, y, z]) => {
    const b = Buffer.alloc(20);
    b.write("XYZ ", 0, "ascii"); b.writeInt32BE(s15(x), 8); b.writeInt32BE(s15(y), 12); b.writeInt32BE(s15(z), 16);
    return b;
  };
  const curve = (g) => {
    const b = Buffer.alloc(14);
    b.write("curv", 0, "ascii"); b.writeUInt32BE(1, 8); b.writeUInt16BE(Math.round(g * 256), 12);
    return b;
  };
  const tags = [
    ["desc", text("desc", name)], ["cprt", text("text", "Public domain")], ["wtpt", xyz([0.9642, 1, 0.8249])],
    ["rXYZ", xyz(red)], ["gXYZ", xyz(green)], ["bXYZ", xyz(blue)],
    ["rTRC", curve(gamma)], ["gTRC", curve(gamma)], ["bTRC", curve(gamma)],
  ];
  const pad4 = (n) => (n + 3) & ~3;
  let offset = 128 + 4 + tags.length * 12;
  const placed = tags.map(([sig, data]) => {
    offset = pad4(offset);
    const at = offset;
    offset += data.length;
    return { sig, data, at };
  });
  const b = Buffer.alloc(pad4(offset));
  b.writeUInt32BE(b.length, 0);
  b.writeUInt32BE(0x02100000, 8);
  b.write("mntr", 12, "ascii"); b.write("RGB ", 16, "ascii"); b.write("XYZ ", 20, "ascii");
  b.write("acsp", 36, "ascii");
  b.writeInt32BE(s15(0.9642), 68); b.writeInt32BE(s15(1), 72); b.writeInt32BE(s15(0.8249), 76);
  b.writeUInt32BE(tags.length, 128);
  placed.forEach(({ sig, data, at }, i) => {
    b.write(sig, 132 + i * 12, "ascii"); b.writeUInt32BE(at, 136 + i * 12); b.writeUInt32BE(data.length, 140 + i * 12);
    data.copy(b, at);
  });
  return b;
}

/** Adobe RGB (1998)-compatible matrix profile (D50-adapted primaries, gamma 563/256). */
export const ADOBE_RGB_ICC = rgbMatrixProfile({
  name: "Adobe RGB (1998) compatible",
  red: [0.60974, 0.31111, 0.01947], green: [0.20528, 0.62567, 0.06087], blue: [0.14919, 0.06322, 0.74457],
  gamma: 563 / 256,
});

/** Name of an ICC profile ("sRGB IEC61966-2.1", "Display P3", …), or "" when unreadable. */
export function iccDescription(icc) {
  try {
    if (!Buffer.isBuffer(icc) || icc.length < 132) return "";
    const count = icc.readUInt32BE(128);
    for (let i = 0; i < count && 144 + i * 12 <= icc.length; i++) {
      if (icc.toString("ascii", 132 + i * 12, 136 + i * 12) !== "desc") continue;
      const at = icc.readUInt32BE(136 + i * 12);
      const type = icc.toString("ascii", at, at + 4);
      if (type === "desc") {
        const len = icc.readUInt32BE(at + 8);
        return icc.toString("latin1", at + 12, at + 12 + len).replace(/\0.*$/s, "").trim();
      }
      if (type === "mluc") { // ICC v4: first record, UTF-16BE
        const len = icc.readUInt32BE(at + 20), off = icc.readUInt32BE(at + 24);
        const raw = icc.subarray(at + off, at + off + len);
        let s = "";
        for (let k = 0; k + 1 < raw.length; k += 2) s += String.fromCharCode(raw.readUInt16BE(k));
        return s.replace(/\0.*$/s, "").trim();
      }
      return "";
    }
  } catch { /* broken profile: treated as unknown */ }
  return "";
}

/**
 * ColorSpace (0xA001) and InteroperabilityIndex (0x0001 in the Interop IFD) from sharp's
 * metadata().exif buffer. Missing values are null.
 */
export function exifColorInfo(exif) {
  const info = { colorSpace: null, interopIndex: null };
  try {
    if (!Buffer.isBuffer(exif)) return info;
    const base = exif.toString("latin1", 0, 6) === "Exif\0\0" ? 6 : 0; // sharp keeps the APP1 header
    const order = exif.toString("latin1", base, base + 2);
    if (order !== "II" && order !== "MM") return info;
    const le = order === "II";
    const u16 = (o) => (le ? exif.readUInt16LE(base + o) : exif.readUInt16BE(base + o));
    const u32 = (o) => (le ? exif.readUInt32LE(base + o) : exif.readUInt32BE(base + o));
    const entries = (ifd) => {
      if (!ifd || base + ifd + 2 > exif.length) return [];
      const n = u16(ifd);
      const out = [];
      for (let i = 0; i < n && base + ifd + 2 + i * 12 + 12 <= exif.length; i++) {
        const e = ifd + 2 + i * 12;
        out.push({ tag: u16(e), type: u16(e + 2), count: u32(e + 4), valueAt: e + 8 });
      }
      return out;
    };
    const ifd0 = entries(u32(4));
    const exifIfd = ifd0.find((e) => e.tag === 0x8769);
    for (const e of entries(exifIfd ? u32(exifIfd.valueAt) : 0)) {
      if (e.tag === 0xa001) info.colorSpace = u16(e.valueAt);
      if (e.tag === 0xa005) {
        const interop = entries(u32(e.valueAt)).find((x) => x.tag === 0x0001);
        if (interop) {
          const at = interop.count > 4 ? u32(interop.valueAt) : interop.valueAt;
          info.interopIndex = exif.toString("ascii", base + at, base + at + Math.min(interop.count, 4)).replace(/\0.*$/s, "");
        }
      }
    }
  } catch { /* unreadable EXIF: nothing to go on */ }
  return info;
}

/**
 * What a photo needs before it can go onto the print canvas, from sharp metadata.
 * { convert: false } for plain sRGB; otherwise { convert: true, reason, assumeAdobeRgb }.
 */
export function printColorPlan(meta) {
  if (!meta) return { convert: false, reason: null };
  if (meta.space === "cmyk") return { convert: true, reason: "CMYK" };
  if (meta.icc) {
    const name = iccDescription(meta.icc);
    if (/\bsRGB\b/i.test(name) && meta.depth === "uchar") return { convert: false, reason: null };
    return { convert: true, reason: `profil ICC "${name || "tanpa nama"}"` };
  }
  const { colorSpace, interopIndex } = exifColorInfo(meta.exif);
  if (colorSpace === 0xffff && /^R03$/i.test(interopIndex || "") && meta.format === "jpeg") {
    return { convert: true, reason: "Adobe RGB (penanda EXIF kamera, tanpa ICC)", assumeAdobeRgb: true };
  }
  if (meta.depth && meta.depth !== "uchar") return { convert: true, reason: `kedalaman ${meta.depth}` };
  return { convert: false, reason: null };
}

/** The JPEG with an ICC profile segment (APP2) added after its leading APP0/APP1 segments. */
export function jpegWithIcc(jpeg, icc) {
  if (jpeg[0] !== 0xff || jpeg[1] !== 0xd8) throw new Error("Bukan file JPEG.");
  let at = 2;
  while (at + 4 <= jpeg.length && jpeg[at] === 0xff && (jpeg[at + 1] === 0xe0 || jpeg[at + 1] === 0xe1)) {
    at += 2 + jpeg.readUInt16BE(at + 2);
  }
  const head = Buffer.from("ICC_PROFILE\0", "ascii");
  const seg = Buffer.alloc(4 + head.length + 2);
  seg[0] = 0xff; seg[1] = 0xe2;
  seg.writeUInt16BE(2 + head.length + 2 + icc.length, 2);
  head.copy(seg, 4);
  seg[4 + head.length] = 1; seg[5 + head.length] = 1;
  return Buffer.concat([jpeg.subarray(0, at), seg, icc, jpeg.subarray(at)]);
}

/**
 * A print-ready copy of the photo at `input` (path or Buffer): 8-bit sRGB, upright, no metadata.
 * Returns null when the photo already is plain sRGB (send the original as it is).
 */
export async function printReadyPhoto(input, { readFile } = {}) {
  const meta = await sharp(input).metadata();
  const plan = printColorPlan(meta);
  if (!plan.convert) return null;
  let source = input;
  if (plan.assumeAdobeRgb) {
    const bytes = Buffer.isBuffer(input) ? input : await (readFile || (await import("node:fs/promises")).readFile)(input);
    source = jpegWithIcc(bytes, ADOBE_RGB_ICC);
  }
  // sharp converts an embedded profile (or its built-in CMYK profile) to sRGB on output.
  let img = sharp(source, { failOn: "none" }).rotate().toColourspace("srgb");
  img = meta.hasAlpha ? img.png() : img.jpeg({ quality: 95, chromaSubsampling: "4:4:4" });
  const buffer = await img.toBuffer();
  return { buffer, contentType: meta.hasAlpha ? "image/png" : "image/jpeg", reason: plan.reason };
}
