// Pas Foto on 4R paper, with the rules of the booking web (app/Services/PasfotoSheet.php there):
// several photos on one sheet, cut with 1 mm between them, sizes may share a sheet, and the paper
// needed is the sum of (photos ÷ photos per sheet), rounded up. Sizes are "width x height" in cm,
// with a decimal comma: "3x4", "3,5x4,5". Keep both sides the same: the price depends on it.

export const PASFOTO_SIZES = ["2x3", "3x4", "4x6"];
export const MAX_PHOTOS = 100; // per size and print, as in the booking web
/** 4R = 4 x 6 inch, in mm. */
export const SHEET_W = 101.6;
export const SHEET_H = 152.4;
const GAP = 1;
const EPS = 1e-9;

export const sizeLabel = (size) => `${size.replace("x", " × ")} cm`;

/** [width, height] in mm. */
export const sizeMm = (size) => size.split("x").map((side) => Number(side.replace(",", ".")) * 10);

const fit = (space, side) => Math.max(0, Math.floor((space + GAP) / (side + GAP) + EPS));

function rows(width, height, across, down) {
  let best = 0;
  for (let upright = fit(down, height); upright >= 0; upright--) {
    const left = down - upright * (height + GAP);
    best = Math.max(best, upright * fit(across, width) + fit(left, width) * fit(across, height));
  }
  return best;
}

/** Most photos of this size that fit on one sheet (0 = too big for 4R). */
export function perSheet(size) {
  const [w, h] = sizeMm(size);
  if (!(Math.min(w, h) >= 10)) return 0;
  return Math.max(rows(w, h, SHEET_W, SHEET_H), rows(w, h, SHEET_H, SHEET_W));
}

/** The number set in the Katalog for this package, otherwise what fits. */
export const photosPerSheet = (size, capacities) => Number(capacities?.[size]) || perSheet(size);

const wanted = (quantities) => Object.entries(quantities).filter(([, n]) => n > 0);

/** Sheets to charge for { "3x4": 10, … }. */
export function sheetsNeeded(quantities, capacities) {
  return Math.max(0, Math.ceil(wanted(quantities).reduce((sum, [size, n]) => sum + n / photosPerSheet(size, capacities), 0) - EPS));
}

/** Photos per size that together fill the sheets of the package, the suggestion of the booking web. */
export function suggestedQuantities(sizes, sheets, capacities) {
  return Object.fromEntries(sizes.map((size) => [size,
    Math.min(MAX_PHOTOS, Math.max(1, Math.floor((photosPerSheet(size, capacities) * Math.max(1, sheets)) / sizes.length)))]));
}

/** One sheet, as full as possible: strips across the paper, each with photos of about the same height. */
function fillSheet(remaining, capacities) {
  const total = [...remaining.values()].reduce((a, b) => a + b, 0);
  const share = (size) => 1 / photosPerSheet(size, capacities);
  let best = { used: 0, placed: [], left: remaining };
  let steps = 0;
  for (const [across, down, turned] of [[SHEET_W, SHEET_H, false], [SHEET_H, SHEET_W, true]]) {
    // Each size upright and turned, biggest first.
    const types = [...remaining.keys()].flatMap((size) => {
      const [w, h] = sizeMm(size);
      return w === h ? [{ size, a: w, d: h }] : [{ size, a: w, d: h }, { size, a: h, d: w }];
    }).sort((x, y) => y.a * y.d - x.a * x.d || y.d - x.d);
    const strip = (from, top, left, used, placed) => {
      if (used > best.used + EPS) best = { used, placed, left };
      if (placed.length === total) return true;
      for (let i = from; i < types.length; i++) {
        if (++steps > 60000) return true;
        const depth = types[i].d;
        if (top + depth > down + EPS || !left.get(types[i].size)) continue;
        const rest = new Map(left);
        const row = [];
        let x = 0, use = used;
        // The strip's own size first, then anything not taller in the space that is left.
        for (const t of [types[i], ...types.filter((o) => o !== types[i] && o.d <= depth)]) {
          const n = Math.min(rest.get(t.size), fit(across - x, t.a), Math.floor((1 - use) / share(t.size) + EPS));
          for (let k = 0; k < n; k++) {
            row.push(turned ? { size: t.size, x: top, y: x, w: t.d, h: t.a } : { size: t.size, x, y: top, w: t.a, h: t.d });
            x += t.a + GAP;
          }
          rest.set(t.size, rest.get(t.size) - n);
          use += n * share(t.size);
        }
        if (row.length && strip(i, top + depth + GAP, rest, use, [...placed, ...row])) return true;
      }
      return false;
    };
    if (strip(0, 0, new Map(remaining), 0, [])) break;
  }
  return best;
}

/**
 * Where every photo goes: a list of sheets, each a list of { size, x, y, w, h, turned } in mm, centred
 * on the paper. Mixed sizes do not always fit as tightly as the rule assumes: there may then be one
 * sheet more than sheetsNeeded(), which is not charged.
 */
export function layoutSheets(quantities, capacities) {
  let left = new Map(wanted(quantities).filter(([size]) => perSheet(size) > 0));
  const sheets = [];
  while ([...left.values()].some((n) => n > 0)) {
    const { placed, left: rest } = fillSheet(new Map([...left].filter(([, n]) => n > 0)), capacities);
    if (!placed.length) break;
    left = rest;
    const dx = (SHEET_W - Math.max(...placed.map((p) => p.x + p.w))) / 2;
    const dy = (SHEET_H - Math.max(...placed.map((p) => p.y + p.h))) / 2;
    sheets.push(placed.map((p) => ({ ...p, x: p.x + dx, y: p.y + dy, turned: Math.abs(p.w - sizeMm(p.size)[0]) > EPS })));
  }
  return sheets;
}
