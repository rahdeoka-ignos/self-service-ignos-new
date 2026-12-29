// App icons for the installers, made from the Pocip logo (icons/pocip-logo.png, square, blue on cream).
//   node scripts/make-app-icons.mjs
// macOS: 1024 px, rounded square inside the standard transparent margin (like other Mac apps).
// Windows: 512 px rounded tile without margin; electron-builder turns it into the .ico.
import sharp from "sharp";
import path from "node:path";
import { fileURLToPath } from "node:url";

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "icons");
const source = path.join(dir, "pocip-logo.png");

async function tile(size, radius) {
  const mask = Buffer.from(`<svg width="${size}" height="${size}"><rect width="${size}" height="${size}" rx="${radius}" ry="${radius}" fill="#fff"/></svg>`);
  return sharp(source).resize(size, size).composite([{ input: mask, blend: "dest-in" }]).png().toBuffer();
}

// Apple's grid: an 824 px tile with ~185 px corners on a 1024 px canvas.
await sharp({ create: { width: 1024, height: 1024, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
  .composite([{ input: await tile(824, 185), left: 100, top: 100 }])
  .png().toFile(path.join(dir, "icon-mac.png"));
await sharp(await tile(512, 96)).toFile(path.join(dir, "icon-win.png"));
console.log("icons/icon-mac.png dan icons/icon-win.png dibuat.");
