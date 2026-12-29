// Draws what a new studio starts with: neutral print templates (public/starter/templates) and add-on
// pictures (public/addons/awal-*.jpg) without anyone's brand or photo. The files are committed; run
// `node scripts/make-starter-art.mjs` again only after changing a drawing. Used by backend/starter.js.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TEMPLATES = path.join(ROOT, "public/starter/templates");
const ADDONS = path.join(ROOT, "public/addons");
let uid = 0;

// ── Pieces ───────────────────────────────────────────────────────────────────
const SCENES = [
  { a: "#f6d7c4", b: "#eeb49a", who: ["#8a4b3a", "#c46f55"] },
  { a: "#cfe0ea", b: "#9fbfd2", who: ["#2f5266", "#5d8aa3"] },
  { a: "#dfe7cf", b: "#b6c99a", who: ["#4d6333", "#7d9558"] },
  { a: "#e6d9ee", b: "#c3a9d6", who: ["#5b3f75", "#8e6aac"] },
  { a: "#fbe7b8", b: "#f0c871", who: ["#7a5517", "#b98a33"] },
  { a: "#f3d1d6", b: "#dd9ea8", who: ["#7c3743", "#b45f6e"] },
];
const rect = (x, y, w, h, fill, r = 0, extra = "") => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="${fill}" ${extra}/>`;
const group = (inner, { x = 0, y = 0, turn = 0, cx = 0, cy = 0 } = {}) => `<g transform="translate(${x} ${y}) rotate(${turn} ${cx} ${cy})">${inner}</g>`;
const shadow = (inner) => `<g filter="url(#soft)">${inner}</g>`;

/** Shapes standing in for people, cut to `shape` (an SVG element): `n` of them on a coloured wall. */
function photo(x, y, w, h, scene = 0, n = 2, shape = null) {
  const s = SCENES[scene % SCENES.length];
  const id = `p${++uid}`;
  const unit = Math.min(w / (n === 1 ? 1.9 : n * 1.12), h * 0.62);
  const people = Array.from({ length: n }, (_, i) => {
    const px = x + (w * (i + 1)) / (n + 1) + (n === 2 ? (i ? -1 : 1) * w * 0.045 : 0);
    const top = y + h - unit * (1.42 + (i % 2) * 0.14);
    const color = s.who[i % 2];
    return `<circle cx="${px}" cy="${top + unit * 0.3}" r="${unit * 0.27}" fill="${color}"/>`
      + `<path d="M${px - unit * 0.52} ${y + h + 4} v${-(y + h - top - unit * 1.02)} a${unit * 0.52} ${unit * 0.4} 0 0 1 ${unit * 1.04} 0 v${y + h - top - unit * 1.02} z" fill="${color}"/>`;
  }).join("");
  return `<clipPath id="${id}">${shape || `<rect x="${x}" y="${y}" width="${w}" height="${h}"/>`}</clipPath><linearGradient id="${id}g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${s.a}"/><stop offset="1" stop-color="${s.b}"/></linearGradient>`
    + `<g clip-path="url(#${id})"><rect x="${x}" y="${y}" width="${w}" height="${h}" fill="url(#${id}g)"/>${people}</g>`;
}

// ── Add-on pictures (800 × 800) ──────────────────────────────────────────────
const print = (w, h, scene, n, m = 14) => shadow(rect(0, 0, w, h, "#fff", 3)) + photo(m, m, w - 2 * m, h - 2 * m, scene, n);
const gridPrint = (w, h) => shadow(rect(0, 0, w, h, "#fff", 3)) + [0, 1, 2, 3].map((i) => photo(14 + (i % 2) * ((w - 34) / 2 + 6), 14 + Math.floor(i / 2) * ((h - 70) / 2 + 6), (w - 34) / 2, (h - 70) / 2, i, 1 + (i % 2))).join("");
const frame = (w, h, color, scene, n) => shadow(rect(0, 0, w, h, color, 4)) + rect(20, 20, w - 40, h - 40, "#fff") + photo(38, 38, w - 76, h - 76, scene, n);
const HEART = (x, y, s) => `M${x} ${y + s * 0.3} C${x} ${y - s * 0.05} ${x + s * 0.42} ${y - s * 0.06} ${x + s * 0.5} ${y + s * 0.2} C${x + s * 0.58} ${y - s * 0.06} ${x + s} ${y - s * 0.05} ${x + s} ${y + s * 0.3} C${x + s} ${y + s * 0.6} ${x + s * 0.68} ${y + s * 0.8} ${x + s * 0.5} ${y + s * 0.98} C${x + s * 0.32} ${y + s * 0.8} ${x} ${y + s * 0.6} ${x} ${y + s * 0.3} Z`;


const PICTURES = {
  "cetak-4r": group(print(210, 315, 1, 1), { x: 110, y: 270, turn: -13 }) + group(print(210, 315, 0, 2), { x: 480, y: 262, turn: 12 }) + group(gridPrint(230, 345), { x: 285, y: 215 }),
  "cetak-a4": group(print(315, 445, 2, 3, 18), { x: 120, y: 205, turn: -8 }) + group(print(315, 445, 0, 2, 18), { x: 372, y: 178, turn: 7 }),
  "bingkai-4r": group(frame(230, 320, "#2f3238", 5, 1), { x: 100, y: 262, turn: -10 }) + group(frame(230, 320, "#c99a62", 2, 2), { x: 470, y: 262, turn: 10 }) + group(frame(250, 350, "#f7f7f5", 1, 2), { x: 275, y: 215 }),
  "bingkai-a4": group(frame(320, 440, "#2f3238", 3, 2), { x: 115, y: 200, turn: -7 }) + group(frame(320, 440, "#c99a62", 0, 3), { x: 375, y: 172, turn: 6 }),
};
const scene = (inner) => `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="800"><defs><linearGradient id="wall" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f1f2f4"/><stop offset="1" stop-color="#d9dce1"/></linearGradient><filter id="soft" x="-20%" y="-20%" width="140%" height="150%"><feDropShadow dx="0" dy="10" stdDeviation="11" flood-color="#1e2530" flood-opacity=".22"/></filter></defs><rect width="800" height="800" fill="url(#wall)"/>${inner}</svg>`;

// ── Print templates (2400 × 3600 = 4R) ───────────────────────────────────────
const slot = (x, y, width, height, borderRadius = 0) => ({ x, y, width, height, rotation: 0, borderRadius });
const grid = (cols, rows, { x, y, w, h, gap }, r = 0) => Array.from({ length: cols * rows }, (_, i) => slot(x + (i % cols) * (w + gap), y + Math.floor(i / cols) * (h + gap), w, h, r));
const strips = grid(2, 4, { x: 90, y: 130, w: 1020, h: 760, gap: 60 }).map((s) => (s.x > 200 ? { ...s, x: 1290 } : s));
const TEMPLATE_LIST = [
  { id: 1, category: "basic", name: "polos-1-foto", paper: "#ffffff", slots: [slot(150, 150, 2100, 3000)] },
  { id: 2, category: "basic", name: "polos-2-foto", paper: "#ffffff", slots: grid(1, 2, { x: 150, y: 150, w: 2100, h: 1460, gap: 80 }) },
  { id: 3, category: "basic", name: "polos-4-foto", paper: "#ffffff", slots: grid(2, 2, { x: 150, y: 150, w: 1010, h: 1460, gap: 80 }) },
  { id: 4, category: "basic", name: "polos-6-foto", paper: "#ffffff", slots: grid(2, 3, { x: 150, y: 150, w: 1010, h: 950, gap: 80 }) },
  { id: 5, category: "basic", name: "strip-8-foto", paper: "#ffffff", slots: strips, art: `<path d="M1200 0 V3600" stroke="#c9cdd2" stroke-width="4" stroke-dasharray="26 22"/>` },
  { id: 6, category: "warna", name: "hitam-4-foto", paper: "#1d1f23", slots: grid(2, 2, { x: 150, y: 150, w: 1010, h: 1460, gap: 80 }) },
  { id: 7, category: "warna", name: "krem-3-foto", paper: "#f3eadb", slots: grid(1, 3, { x: 200, y: 200, w: 2000, h: 960, gap: 90 }, 60), art: `<rect x="70" y="70" width="2260" height="3460" rx="70" fill="none" stroke="#c9a77a" stroke-width="10"/>` },
  { id: 8, category: "warna", name: "biru-4-foto", paper: "#dfeaf3", slots: grid(2, 2, { x: 210, y: 430, w: 950, h: 1330, gap: 80 }, 90), art: `<defs><pattern id="c" width="240" height="240" patternUnits="userSpaceOnUse"><rect width="120" height="120" fill="#a9c6dc"/><rect x="120" y="120" width="120" height="120" fill="#a9c6dc"/></pattern></defs><rect width="2400" height="240" fill="url(#c)"/><rect y="3360" width="2400" height="240" fill="url(#c)"/>` },
  { id: 9, category: "warna", name: "merah-muda-6-foto", paper: "#f8dfe2", slots: grid(2, 3, { x: 180, y: 200, w: 980, h: 920, gap: 80 }, 70), art: [[1200, 1160], [1200, 2160], [330, 3400], [1200, 3400], [2070, 3400]].map(([x, y]) => `<path d="${HEART(x - 70, y - 70, 140)}" fill="#d98593"/>`).join("") },
];
const page = (t, photos = "") => `<svg xmlns="http://www.w3.org/2000/svg" width="2400" height="3600"><rect width="2400" height="3600" fill="${t.paper}"/>${t.art || ""}${photos}</svg>`;

const writeJpg = (svg, file, size) => sharp(Buffer.from(svg)).resize(size).jpeg({ quality: 84, mozjpeg: true }).toFile(file);
const writePng = (svg, file, width) => sharp(Buffer.from(svg)).resize(width).png({ palette: true, colours: 256 }).toFile(file);

fs.rmSync(TEMPLATES, { recursive: true, force: true });
for (const t of TEMPLATE_LIST) {
  const dir = path.join(TEMPLATES, t.name);
  fs.mkdirSync(dir, { recursive: true });
  await writePng(page(t), path.join(dir, "background.png"), 2400);
  const photos = t.slots.map((s, i) => photo(s.x, s.y, s.width, s.height, i, t.slots.length === 1 ? 2 : 1 + (i % 3), `<rect x="${s.x}" y="${s.y}" width="${s.width}" height="${s.height}" rx="${s.borderRadius}"/>`)).join("");
  await writePng(page(t, photos), path.join(dir, "preview.png"), 800);
}
const entry = (t) => ({
  id: t.id, name: t.name, preview: `/templates/${t.name}/background.png`, overlay: null, layout: "custom",
  previewTemplate: `/templates/${t.name}/preview.png`, slots: t.slots.map((s, i) => ({ slotNumber: i + 1, ...s })),
});
const CATEGORIES = [{ id: "basic", name: "Polos", image: "/templates/polos-4-foto/preview.png" }, { id: "warna", name: "Warna", image: "/templates/krem-3-foto/preview.png" }];
fs.writeFileSync(path.join(TEMPLATES, "templates.json"), JSON.stringify({
  version: 1, categories: CATEGORIES,
  templates: Object.fromEntries(CATEGORIES.map((c) => [c.id, TEMPLATE_LIST.filter((t) => t.category === c.id).map(entry)])),
}, null, 2) + "\n");

for (const [name, inner] of Object.entries(PICTURES)) await writeJpg(scene(inner), path.join(ADDONS, `awal-${name}.jpg`), 800);
console.log(`${TEMPLATE_LIST.length} template, ${Object.keys(PICTURES).length} gambar add-on.`);
