import test from "node:test";
import assert from "node:assert/strict";
import { SHEET_H, SHEET_W, layoutSheets, perSheet, sheetsNeeded, sizeMm, suggestedQuantities } from "../src/utils/pasfotoSheet.js";

const count = (sheets) => sheets.flat().reduce((n, p) => ({ ...n, [p.size]: (n[p.size] || 0) + 1 }), {});
function check(quantities, capacities) {
  const sheets = layoutSheets(quantities, capacities);
  assert.deepEqual(count(sheets), Object.fromEntries(Object.entries(quantities).filter(([, n]) => n)), "every photo is printed");
  for (const sheet of sheets) sheet.forEach((p, i) => {
    assert.ok(p.x > -0.001 && p.y > -0.001 && p.x + p.w < SHEET_W + 0.001 && p.y + p.h < SHEET_H + 0.001, "inside the paper");
    assert.deepEqual([p.w, p.h].sort((a, b) => a - b), sizeMm(p.size).sort((a, b) => a - b), "real size");
    for (const o of sheet.slice(i + 1)) {
      assert.ok(p.x + p.w < o.x - 0.99 || o.x + o.w < p.x - 0.99 || p.y + p.h < o.y - 0.99 || o.y + o.h < p.y - 0.99, "1 mm to cut between photos");
    }
  });
  return sheets;
}

test("photos per 4R sheet are the ones of the booking web", () => {
  // PasfotoSheet::perSheet() of the booking web, 2026-12-27.
  const web = { "2x3": 21, "3x4": 10, "4x6": 5, "3,5x4,5": 8, "5x7": 4, "10x15": 1, "1x1": 117 };
  for (const [size, n] of Object.entries(web)) assert.equal(perSheet(size), n, size);
  assert.deepEqual([perSheet("0,5x3"), perSheet("11x16")], [0, 0]);
});

test("a full sheet of one size really fits on one sheet", () => {
  for (const size of ["2x3", "3x4", "4x6", "3,5x4,5", "5x7", "10x15", "1x1"]) {
    const n = Math.min(100, perSheet(size));
    assert.equal(check({ [size]: n }).length, 1, size);
    assert.equal(sheetsNeeded({ [size]: perSheet(size) }), 1, size);
    assert.equal(sheetsNeeded({ [size]: perSheet(size) + 1 }), 2, size);
  }
});

test("the Katalog's own number per sheet wins", () => {
  const four = { "2x3": 4, "3x4": 4, "4x6": 4 };
  assert.equal(sheetsNeeded({ "3x4": 4 }, four), 1);
  assert.equal(sheetsNeeded({ "3x4": 5 }, four), 2);
  assert.deepEqual(check({ "3x4": 8 }, four).map((s) => s.length), [4, 4]);
  assert.deepEqual(suggestedQuantities(["3x4"], 1, four), { "3x4": 4 });
  assert.deepEqual(suggestedQuantities(["2x3", "3x4"], 1), { "2x3": 10, "3x4": 5 });
});

test("mixed sizes share a sheet, at most one sheet above the charged ones", () => {
  assert.equal(sheetsNeeded({ "2x3": 10, "3x4": 5 }), 1);
  assert.equal(sheetsNeeded({}), 0);
  let more = 0, all = 0;
  for (const a of [0, 4, 10, 21]) for (const b of [0, 2, 5, 10]) for (const c of [0, 1, 2, 5]) for (const d of [0, 4]) {
    const q = { "2x3": a, "3x4": b, "4x6": c, "3,5x4,5": d };
    if (!(a + b + c + d)) continue;
    const extra = check(q).length - sheetsNeeded(q);
    assert.ok(extra <= 1, `${JSON.stringify(q)} needs ${extra} sheets more`);
    all++; if (extra > 0) more++;
  }
  console.log(`# campuran yang butuh 1 lembar lebih: ${more} dari ${all}`);
});
