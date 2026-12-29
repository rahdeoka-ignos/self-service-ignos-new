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
const ring = (x, y, r) => `<circle cx="${x}" cy="${y}" r="${r}" fill="none" stroke="#8b9097" stroke-width="${r * 0.16}"/><circle cx="${x}" cy="${y}" r="${r * 1.02}" fill="none" stroke="#c9cdd2" stroke-width="${r * 0.05}"/>`;
const chain = (x, y, len, s = 1) => Array.from({ length: len }, (_, i) => `<ellipse cx="${x}" cy="${y + i * 20 * s}" rx="${(i % 2 ? 4 : 8) * s}" ry="${13 * s}" fill="none" stroke="#8b9097" stroke-width="${4 * s}"/>`).join("");
/** Key ring at the top of a box `w` wide, the pendant below it. */
const hanging = (w, inner, s = 1) => ring(w / 2, 60 * s, 52 * s) + chain(w / 2, 122 * s, 3, s) + `<g transform="translate(0 ${180 * s})">${inner}</g>`;
const METAL = "#5b6068";
const key = {
  plastik: (w, h, sc) => shadow(rect(0, 0, w, h, "#e9eef2", w * 0.08, 'stroke="#c4ccd3" stroke-width="4"')) + photo(w * 0.09, w * 0.09, w * 0.82, h - w * 0.18, sc, 1),
  metal: (w, sc) => shadow(rect(0, 0, w, w, METAL, w * 0.1)) + rect(w * 0.07, w * 0.07, w * 0.86, w * 0.86, "#c9cdd2", w * 0.05) + photo(w * 0.1, w * 0.1, w * 0.8, w * 0.8, sc, 2),
  oval: (w, h, sc) => shadow(rect(0, 0, w, h, METAL, w / 2)) + rect(w * 0.06, w * 0.06, w * 0.88, h - w * 0.12, "#c9cdd2", w * 0.44) + photo(w * 0.1, w * 0.1, w * 0.8, h - w * 0.2, sc, 1, `<rect x="${w * 0.1}" y="${w * 0.1}" width="${w * 0.8}" height="${h - w * 0.2}" rx="${w * 0.4}"/>`),
  love: (s, sc) => shadow(`<path d="${HEART(0, 0, s)}" fill="${METAL}"/>`) + `<path d="${HEART(s * 0.05, s * 0.05, s * 0.9)}" fill="#c9cdd2"/>` + photo(s * 0.09, s * 0.06, s * 0.82, s * 0.86, sc, 2, `<path d="${HEART(s * 0.09, s * 0.085, s * 0.82)}"/>`),
};
const CARD = { biru: "#2447c9", merah: "#b3202c" };
const lines = (x, y, w, gap, n, color, t = 6) => Array.from({ length: n }, (_, i) => rect(x, y + i * gap, w * (i % 2 ? 0.78 : 1), t, color, t / 2)).join("");
const idCard = {
  foto: (w, h, sc, n) => shadow(rect(0, 0, w, h, "#e9eef2", 18, 'stroke="#c4ccd3" stroke-width="4"')) + rect(w / 2 - 34, 14, 68, 12, "#b9c2ca", 6) + photo(20, 40, w - 40, h - 60, sc, n, `<rect x="20" y="40" width="${w - 40}" height="${h - 60}" rx="8"/>`),
  data: (w, h, color, sc) => shadow(rect(0, 0, w, h, "#e9eef2", 18, 'stroke="#c4ccd3" stroke-width="4"')) + rect(w / 2 - 34, 14, 68, 12, "#b9c2ca", 6) + rect(20, 40, w - 40, h - 60, "#fff", 8)
    + `<path d="M20 48 a8 8 0 0 1 8 -8 h${w - 56} a8 8 0 0 1 8 8 v${h * 0.13} h${-(w - 40)} z" fill="${color}"/>` + photo(42, h * 0.36, w * 0.27, h * 0.48, sc, 1, `<rect x="42" y="${h * 0.36}" width="${w * 0.27}" height="${h * 0.48}" rx="12"/>`) + lines(w * 0.27 + 78, h * 0.42, w * 0.73 - 130, h * 0.105, 4, color, 7),
};
const strapped = (w, inner) => `<path d="M${w / 2} 0 v64" stroke="#8b9097" stroke-width="9"/>` + ring(w / 2, 20, 30) + `<g transform="translate(0 56)">${inner}</g>`;
const flower = (x, y, r, color) => Array.from({ length: 6 }, (_, i) => `<circle cx="${x + Math.cos((i * Math.PI) / 3) * r}" cy="${y + Math.sin((i * Math.PI) / 3) * r}" r="${r * 0.62}" fill="${color}"/>`).join("") + `<circle cx="${x}" cy="${y}" r="${r * 0.5}" fill="#f4c95d"/>`;
const car = `<path d="M20 74 q4 -30 40 -32 l28 -30 q6 -8 18 -8 h64 q14 0 24 12 l22 26 q44 4 46 32 v14 h-242 z" fill="#d5503f"/><path d="M98 18 h34 v24 h-56 z M142 18 h26 q8 0 14 8 l14 16 h-54 z" fill="#d7e8f1"/><circle cx="74" cy="88" r="24" fill="#2b2f36"/><circle cx="74" cy="88" r="11" fill="#c9cdd2"/><circle cx="206" cy="88" r="24" fill="#2b2f36"/><circle cx="206" cy="88" r="11" fill="#c9cdd2"/>`;
const bear = `<g fill="#d9b48a"><circle cx="-46" cy="-62" r="24"/><circle cx="46" cy="-62" r="24"/><ellipse cx="0" cy="92" rx="76" ry="84"/><ellipse cx="-76" cy="70" rx="24" ry="46" transform="rotate(24 -76 70)"/><ellipse cx="76" cy="70" rx="24" ry="46" transform="rotate(-24 76 70)"/><circle cx="-50" cy="164" r="32"/><circle cx="50" cy="164" r="32"/></g><circle cx="0" cy="-16" r="70" fill="#e2c19b"/><ellipse cx="0" cy="8" rx="30" ry="24" fill="#f5e6d2"/><circle cx="-26" cy="-24" r="8" fill="#3b2a1e"/><circle cx="26" cy="-24" r="8" fill="#3b2a1e"/><ellipse cx="0" cy="0" rx="10" ry="7" fill="#3b2a1e"/><path d="M-36 52 l30 16 l-30 16 z M36 52 l-30 16 l30 16 z" fill="#c4574a"/><circle cx="0" cy="68" r="9" fill="#a8443a"/>`;

function puzzle(w, h, cols, rows) {
  const cw = w / cols, ch = h / rows, k = cw * 0.16;
  let d = "";
  for (let c = 1; c < cols; c++) for (let r = 0; r < rows; r++) { const x = c * cw, y = r * ch, s = (c + r) % 2 ? 1 : -1; d += `M${x} ${y} v${ch / 2 - k} c${s * k * 1.9} ${-k * 0.7} ${s * k * 1.9} ${k * 2.7} 0 ${k * 2} v${ch / 2 - k} `; }
  for (let r = 1; r < rows; r++) for (let c = 0; c < cols; c++) { const x = c * cw, y = r * ch, s = (c + r) % 2 ? 1 : -1; d += `M${x} ${y} h${cw / 2 - k} c${-k * 0.7} ${s * k * 1.9} ${k * 2.7} ${s * k * 1.9} ${k * 2} 0 h${cw / 2 - k} `; }
  return `<path d="${d}" fill="none" stroke="#fff" stroke-width="5"/>`;
}
function calendar(w, h, sc) {
  const cells = Array.from({ length: 35 }, (_, i) => rect(24 + (i % 7) * ((w - 48) / 7) + 4, h * 0.63 + Math.floor(i / 7) * (h * 0.066), (w - 48) / 7 - 8, h * 0.045, i % 7 === 0 ? "#e7a197" : "#e3e6ea", 3)).join("");
  return shadow(rect(0, 0, w, h, "#fff", 6)) + photo(20, 34, w - 40, h * 0.5, sc, 2) + cells + Array.from({ length: 9 }, (_, i) => rect(26 + i * ((w - 60) / 8), -12, 8, 34, "#8b9097", 4)).join("");
}

const PICTURES = {
  "cetak-4r": group(print(210, 315, 1, 1), { x: 110, y: 270, turn: -13 }) + group(print(210, 315, 0, 2), { x: 480, y: 262, turn: 12 }) + group(gridPrint(230, 345), { x: 285, y: 215 }),
  "cetak-a4": group(print(315, 445, 2, 3, 18), { x: 120, y: 205, turn: -8 }) + group(print(315, 445, 0, 2, 18), { x: 372, y: 178, turn: 7 }),
  "gantungan-kunci": group(hanging(150, key.oval(150, 210, 1), 0.72), { x: 140, y: 80 }) + group(hanging(190, key.love(190, 0), 0.72), { x: 460, y: 84 }) + group(hanging(170, key.metal(170, 2), 0.72), { x: 125, y: 430 }) + group(hanging(140, key.plastik(140, 200, 4), 0.72), { x: 490, y: 418 }),
  "id-card": group(strapped(400, idCard.data(400, 262, CARD.biru, 1)), { x: 80, y: 350, turn: -7 }) + group(strapped(236, idCard.foto(236, 352, 0, 2)), { x: 470, y: 130, turn: 8 }),
  "bingkai-4r": group(frame(230, 320, "#2f3238", 5, 1), { x: 100, y: 262, turn: -10 }) + group(frame(230, 320, "#c99a62", 2, 2), { x: 470, y: 262, turn: 10 }) + group(frame(250, 350, "#f7f7f5", 1, 2), { x: 275, y: 215 }),
  "bingkai-a4": group(frame(320, 440, "#2f3238", 3, 2), { x: 115, y: 200, turn: -7 }) + group(frame(320, 440, "#c99a62", 0, 3), { x: 375, y: 172, turn: 6 }),
  "flower-hotwheels": group(shadow(rect(0, 0, 380, 560, "#eef3f6", 34, 'stroke="#c4ccd3" stroke-width="6"')) + rect(150, -20, 80, 46, "#dfe6eb", 20) + rect(34, 44, 312, 250, "#fff", 12) + photo(50, 60, 280, 218, 4, 2) + flower(82, 344, 26, "#e58fa0") + flower(172, 328, 22, "#a98fd0") + flower(262, 350, 28, "#f0a868") + flower(326, 322, 16, "#e58fa0") + `<g fill="#7d9558"><ellipse cx="126" cy="366" rx="24" ry="9" transform="rotate(-24 126 366)"/><ellipse cx="216" cy="366" rx="24" ry="9" transform="rotate(20 216 366)"/></g>` + group(car, { x: 50, y: 410 }), { x: 210, y: 130 }),
  "bingkai-3d": group(shadow(rect(0, 0, 440, 560, "#f7f7f5", 6)) + rect(40, 40, 360, 480, "#2f3a4a") + `<path d="M40 40 h360 v26 h-334 v454 h-26 z" fill="#1f2732"/>` + group(print(170, 220, 0, 2, 10), { x: 90, y: 110, turn: -9 }) + group(print(170, 220, 2, 1, 10), { x: 210, y: 220, turn: 8 }) + group(print(140, 110, 4, 3, 8), { x: 92, y: 372, turn: 5 }) + flower(338, 116, 24, "#e58fa0") + flower(320, 476, 18, "#f0a868") + `<path d="M${"300 160 l8 18 l20 2 l-15 13 l4 20 l-17 -10 l-17 10 l4 -20 l-15 -13 l20 -2"} z" fill="#f4c95d"/>`, { x: 180, y: 120 }),
  "boneka-tabung": group(`<ellipse cx="150" cy="556" rx="170" ry="22" fill="#00000018"/>` + rect(0, 30, 300, 520, "#f3f7f9", 26, 'stroke="#c4ccd3" stroke-width="5"') + group(bear, { x: 150, y: 208 }) + rect(34, 404, 232, 128, "#fff", 8) + photo(44, 414, 212, 108, 5, 3) + rect(-12, 0, 324, 58, "#5b6068", 14) + `<path d="M34 78 v300" stroke="#fff" stroke-width="14" stroke-linecap="round" opacity=".9"/>`, { x: 250, y: 120 }),
  "puzzle-foto": group(shadow(rect(-16, -16, 552, 412, "#fff", 10)) + photo(0, 0, 520, 380, 1, 3) + puzzle(520, 380, 5, 4), { x: 140, y: 190, turn: -4, cx: 260, cy: 190 }),
  "photo-calender": group(calendar(270, 400, 2), { x: 105, y: 225, turn: -9 }) + group(calendar(270, 400, 5), { x: 425, y: 225, turn: 9 }) + group(calendar(290, 430, 1), { x: 255, y: 185 }),
  "cermin-foto-3d": `<ellipse cx="400" cy="676" rx="190" ry="26" fill="#00000018"/>` + `<path d="M330 600 h140 l26 70 h-192 z" fill="#c99a62"/><rect x="378" y="540" width="44" height="70" fill="#b5854e"/>` + shadow(`<circle cx="400" cy="340" r="232" fill="#f7f7f5"/>`) + photo(190, 130, 420, 420, 1, 2, `<circle cx="400" cy="340" r="208"/>`) + `<path d="M262 300 a150 150 0 0 1 90 -108 M258 344 v-8" stroke="#fff" stroke-width="16" stroke-linecap="round" fill="none" opacity=".75"/>`,
  "kunci-kotak-plastik": group(hanging(260, key.plastik(260, 370, 4), 1.05), { x: 270, y: 90 }),
  "kunci-kotak-metal": group(hanging(340, key.metal(340, 2), 1.05), { x: 230, y: 110 }),
  "kunci-oval-metal": group(hanging(270, key.oval(270, 370, 1), 1.05), { x: 265, y: 90 }),
  "kunci-love-metal": group(hanging(370, key.love(370, 0), 1.05), { x: 215, y: 100 }),
  "kartu-portrait": group(strapped(350, idCard.foto(350, 520, 0, 2)), { x: 225, y: 90 }),
  "kartu-landscape": group(strapped(560, idCard.foto(560, 370, 1, 3)), { x: 120, y: 170 }),
  "kartu-biru": group(strapped(560, idCard.data(560, 370, CARD.biru, 1)), { x: 120, y: 170 }),
  "kartu-merah": group(strapped(560, idCard.data(560, 370, CARD.merah, 5)), { x: 120, y: 170 }),
};
const scene = (inner) => `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="800"><defs><linearGradient id="wall" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f1f2f4"/><stop offset="1" stop-color="#d9dce1"/></linearGradient><filter id="soft" x="-20%" y="-20%" width="140%" height="150%"><feDropShadow dx="0" dy="10" stdDeviation="11" flood-color="#1e2530" flood-opacity=".22"/></filter></defs><rect width="800" height="800" fill="url(#wall)"/>${inner}</svg>`;

// ── Card backgrounds to print on (1004 × 626, the places Printidcard.ts writes and draws at) ──
// The studio's own name is written on the coloured band by the kiosk.
const cardBackground = (color) => `<svg xmlns="http://www.w3.org/2000/svg" width="1004" height="626" font-family="Arial, Helvetica, sans-serif"><rect width="1004" height="626" fill="#fff"/><rect width="1004" height="112" fill="${color}"/><rect y="596" width="1004" height="30" fill="${color}"/>`
  + ["Name", "Date Of Birth", "Current Age", "Address", "Date"].map((label, i) => `<text x="400" y="${206 + i * 74}" font-size="25" font-weight="700" fill="${color}">${label}</text><rect x="400" y="${222 + i * 74}" width="502" height="3" fill="${color}"/>`).join("") + `</svg>`;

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
for (const [name, color] of Object.entries(CARD)) await writeJpg(cardBackground(color), path.join(ADDONS, `idcard/polos-${name}.jpg`), 1004);
console.log(`${TEMPLATE_LIST.length} template, ${Object.keys(PICTURES).length} gambar add-on, ${Object.keys(CARD).length} latar ID card.`);
