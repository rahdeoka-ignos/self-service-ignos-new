import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createPaperStock, paperWarnings, parseIppMarkers, inkWarnings, readInkMarkers } from '../backend/supplies.js';

const tmpFile = (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'supplies-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return path.join(dir, 'paper-stock.json');
};

// Shape of `ipptool -v ipp://localhost/printers/EPSON_L8050_Series get-printer-attributes.test` on macOS.
const IPPTOOL = `
"/usr/share/cups/ipptool/get-printer-attributes.test":
    Get-Printer-Attributes                                               [PASS]
        printer-name (nameWithoutLanguage) = EPSON_L8050_Series
        marker-colors (1setOf nameWithoutLanguage) = #000000,#00FFFF,#FF00FF,#FFFF00,#80FFFF,#FF80FF
        marker-levels (1setOf integer) = 64,38,9,71,-3,1
        marker-low-levels (1setOf integer) = 10,10,10,10,10,10
        marker-names (1setOf nameWithoutLanguage) = Black,Cyan,Magenta,Yellow,Light Cyan,Light Magenta
        marker-types (1setOf keyword) = ink-cartridge,ink-cartridge,ink-cartridge,ink-cartridge,ink-cartridge,ink-cartridge
        printer-state-reasons (1setOf keyword) = marker-supply-low-warning
`;

test('paper stock is set at refill, counts down per print and never goes below zero', (t) => {
  const file = tmpFile(t);
  const stock = createPaperStock({ file, now: () => new Date('2026-11-29T10:00:00Z') });
  assert.equal(stock.consume('4r', 1), null); // not tracked yet: ignored
  stock.set('4r', { sheets: 20, lowAt: 15 });
  stock.consume('4r', 2);
  assert.equal(stock.all()['4r'].sheets, 18);
  assert.equal(stock.all()['4r'].refilledSheets, 20);
  stock.consume('4r', 50);
  assert.equal(stock.all()['4r'].sheets, 0);
  assert.throws(() => stock.set('4r', { sheets: -1, lowAt: 5 }), /0–5000/);
  assert.throws(() => stock.set('4r', { sheets: 10, lowAt: 'x' }), /peringatan/);
  stock.remove('4r');
  assert.deepEqual(stock.all(), {});
  fs.writeFileSync(file, '{ broken');
  assert.deepEqual(stock.all(), {});
  assert.equal(stock.consume('4r', 1), null);
});

test('paper warnings appear at the low mark and say when stock is estimated empty', () => {
  const profiles = [
    { id: '4r', label: 'Foto 4R', printerName: 'EPSON_L8050_Series' },
    { id: 'a4', label: 'Foto A4', printerName: 'EPSON_L3250_Series' },
    { id: 'idcard', label: 'ID Card', printerName: 'EPSON_L8050_Series' },
  ];
  const warnings = paperWarnings({ '4r': { sheets: 12, lowAt: 15 }, a4: { sheets: 0, lowAt: 5 }, idcard: { sheets: 40, lowAt: 10 } }, profiles);
  assert.deepEqual(warnings.map((w) => [w.profileId, w.level, w.sheets]), [['4r', 'low', 12], ['a4', 'empty', 0]]);
  assert.match(warnings[0].message, /tinggal ±12 lembar/);
});

test('ink levels are read from CUPS markers; unknown levels are not guessed', () => {
  const markers = parseIppMarkers(IPPTOOL);
  assert.deepEqual(markers.map((m) => [m.name, m.level, m.color]), [
    ['Black', 64, '#000000'], ['Cyan', 38, '#00FFFF'], ['Magenta', 9, '#FF00FF'],
    ['Yellow', 71, '#FFFF00'], ['Light Cyan', null, '#80FFFF'], ['Light Magenta', 1, '#FF80FF'],
  ]);
  assert.equal(markers[4].someRemaining, true);
  const warnings = inkWarnings('EPSON_L8050_Series', markers);
  assert.deepEqual(warnings.map((w) => [w.label, w.level, w.percent]), [['Magenta', 'low', 9], ['Light Magenta', 'empty', 1]]);
  assert.deepEqual(parseIppMarkers('printer-name (nameWithoutLanguage) = X'), []); // printer reports nothing
});

test('reading ink never fails the status: missing ipptool or no markers give null', async () => {
  const ok = await readInkMarkers('EPSON_L8050_Series', { run: (_cmd, args, _opts, cb) => { assert.match(args.at(-2), /printers\/EPSON_L8050_Series$/); cb(null, IPPTOOL); } });
  assert.equal(ok.length, 6);
  assert.equal(await readInkMarkers('X', { run: (_c, _a, _o, cb) => cb(Object.assign(new Error('spawn ipptool ENOENT'), { code: 'ENOENT' }), '') }), null);
  assert.equal(await readInkMarkers('X', { run: (_c, _a, _o, cb) => cb(null, 'printer-name (nameWithoutLanguage) = X') }), null);
});

test('sheets of a cancelled print go back, unless the paper was counted again since', (t) => {
  let at = '2026-11-29T10:00:00Z';
  const stock = createPaperStock({ file: tmpFile(t), now: () => new Date(at) });
  assert.equal(stock.giveBack('4r', 1, at), null); // not tracked
  stock.set('4r', { sheets: 20, lowAt: 5 });
  stock.consume('4r', 3);
  stock.giveBack('4r', 2, '2026-11-29T10:05:00Z');
  assert.equal(stock.all()['4r'].sheets, 19);
  stock.giveBack('4r', 5, '2026-11-29T10:05:00Z');
  assert.equal(stock.all()['4r'].sheets, 20); // never more than was loaded
  stock.consume('4r', 4);
  at = '2026-11-29T11:00:00Z';
  stock.set('4r', { sheets: 16, lowAt: 5 });
  assert.equal(stock.giveBack('4r', 4, '2026-11-29T10:30:00Z'), null);
  assert.equal(stock.giveBack('4r', 1, 'kapan'), null);
  assert.equal(stock.all()['4r'].sheets, 16);
});
