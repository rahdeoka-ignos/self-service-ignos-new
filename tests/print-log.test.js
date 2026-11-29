import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { createPrintLog, findPrintFiles, reprintCopies, PRINT_STATUSES } from '../backend/printLog.js';

const tmp = (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'print-log-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
};
const response = () => ({ statusCode: 200, status(n) { this.statusCode = n; return this; }, json(v) { this.body = v; return this; } });

test('print history records newest first, filters by status and keeps a bounded size', (t) => {
  const file = path.join(tmp(t), 'print-log.json');
  let clock = 0;
  const log = createPrintLog({ file, maxEntries: 3, now: () => new Date(Date.UTC(2026, 10, 28, 10, clock++)) });
  assert.deepEqual(log.list(), []); // no file yet
  const a = log.record({ filename: 'a.png', productType: '4r', copies: 1, status: 'submitted' });
  log.record({ filename: 'b.png', productType: '4r', copies: 2, status: 'failed', error: 'Printer offline' });
  log.record({ filename: 'c.pdf', productType: 'struk', status: 'skipped' });
  log.record({ filename: 'd.png', productType: 'a4', copies: 1, status: 'submitted' });
  assert.deepEqual(log.list().map((e) => e.filename), ['d.png', 'c.pdf', 'b.png']); // trimmed to 3, newest first
  assert.equal(log.get(a.id), null);
  assert.deepEqual(log.list({ status: 'failed' }).map((e) => [e.filename, e.error, e.copies]), [['b.png', 'Printer offline', 2]]);
  fs.writeFileSync(file, '{ broken');
  assert.deepEqual(log.list(), []);
  // a history that cannot be written never throws into the print request
  const broken = createPrintLog({ file: path.join(tmp(t), 'missing-dir', 'x', '\0bad.json') });
  assert.equal(broken.record({ filename: 'x.png', productType: '4r', status: 'submitted' }), null);
});

test('print files are found wherever the session has moved them', (t) => {
  const root = tmp(t);
  const photosDir = path.join(root, 'photos');
  const queueDir = path.join(root, 'queue');
  const archiveDir = path.join(root, 'archive');
  const put = (dir, name) => { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, name), name); };
  put(photosDir, 'fresh.png');
  put(path.join(queueDir, 'KIOSK-1'), 'queued.png');
  put(path.join(archiveDir, '2026-11-20', 'KIOSK-0'), 'old.png');
  put(path.join(archiveDir, '2026-11-20', 'KIOSK-0'), 'dup.png');
  put(path.join(archiveDir, '2026-11-27', 'KIOSK-9'), 'dup.png');
  const files = findPrintFiles({ photosDir, queueDir, archiveDir });
  assert.equal(files.get('fresh.png'), path.join(photosDir, 'fresh.png'));
  assert.equal(files.get('queued.png'), path.join(queueDir, 'KIOSK-1', 'queued.png'));
  assert.equal(files.get('old.png'), path.join(archiveDir, '2026-11-20', 'KIOSK-0', 'old.png'));
  assert.equal(files.get('dup.png'), path.join(archiveDir, '2026-11-27', 'KIOSK-9', 'dup.png')); // newest day wins
  assert.equal(files.has('gone.png'), false);
  assert.equal(findPrintFiles({ photosDir: path.join(root, 'nope'), queueDir: path.join(root, 'nope'), archiveDir: path.join(root, 'nope') }).size, 0);
});

test('reprint copies are validated', () => {
  assert.equal(reprintCopies(undefined, 2), 2);
  assert.equal(reprintCopies('3'), 3);
  assert.throws(() => reprintCopies(0), /1–20/);
  assert.throws(() => reprintCopies(21), /1–20/);
  assert.throws(() => reprintCopies(1.5), /1–20/);
});

// Runs the real /api/print-log routes from server.js against temp folders.
function loadRoutes(t, { autoPrintFile }) {
  const root = tmp(t);
  const dirs = { PHOTOS_DIR: path.join(root, 'photos'), UPLOAD_QUEUE_DIR: path.join(root, 'queue'), ARCHIVE_DIR: path.join(root, 'archive') };
  Object.values(dirs).forEach((d) => fs.mkdirSync(d, { recursive: true }));
  const printLog = createPrintLog({ file: path.join(root, 'print-log.json') });
  const routes = {};
  const ctx = {
    ...dirs, printLog, findPrintFiles, reprintCopies, PRINT_STATUSES, autoPrintFile, printerStatusCacheTime: 1,
    recordPrint: (entry) => printLog.record({ ...entry, branch: 'Tabanan' }),
    app: { get: (p, fn) => { routes[`GET ${p}`] = fn; }, post: (p, fn) => { routes[`POST ${p}`] = fn; } },
  };
  const source = fs.readFileSync(new URL('../server.js', import.meta.url), 'utf8');
  vm.runInNewContext(source.slice(source.indexOf('const printFileDirs'), source.indexOf('app.get("/api/print-hub/status"')), ctx);
  return { routes, printLog, dirs, ctx };
}

test('reprint finds the archived file, sends it with the chosen copies, and records the result', async (t) => {
  const sent = [];
  const { routes, printLog, dirs } = loadRoutes(t, { autoPrintFile: async (file, product, copies) => { sent.push([path.basename(file), product, copies]); return 'submitted'; } });
  const failed = printLog.record({ filename: 'print-4r-1.png', productType: '4r', copies: 1, status: 'failed', error: 'Printer offline' });
  // the session has since been uploaded, so the file now lives in the archive
  fs.mkdirSync(path.join(dirs.ARCHIVE_DIR, '2026-11-28', 'KIOSK-1'), { recursive: true });
  fs.writeFileSync(path.join(dirs.ARCHIVE_DIR, '2026-11-28', 'KIOSK-1', 'print-4r-1.png'), 'x');

  const list = response();
  routes['GET /api/print-log']({ query: { status: 'failed' } }, list);
  assert.equal(list.body.entries[0].fileAvailable, true);
  assert.equal(list.body.counts.failed, 1);

  const res = response();
  await routes['POST /api/print-log/:id/reprint']({ params: { id: failed.id }, body: { copies: 2 } }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.printStatus, 'submitted');
  assert.deepEqual(sent, [['print-4r-1.png', '4r', 2]]);
  const [latest] = printLog.list();
  assert.equal(latest.reprintOf, failed.id);
  assert.equal(latest.copies, 2);
  assert.equal(latest.branch, 'Tabanan');
});

test('reprint reports a deleted file and a failing printer without crashing', async (t) => {
  const { routes, printLog, dirs } = loadRoutes(t, { autoPrintFile: async () => { throw new Error('Kertas habis'); } });
  const gone = printLog.record({ filename: 'gone.png', productType: '4r', copies: 1, status: 'failed' });
  const missing = response();
  await routes['POST /api/print-log/:id/reprint']({ params: { id: gone.id }, body: {} }, missing);
  assert.equal(missing.statusCode, 410);
  assert.match(missing.body.error, /sudah dihapus/);

  fs.writeFileSync(path.join(dirs.PHOTOS_DIR, 'here.png'), 'x');
  const here = printLog.record({ filename: 'here.png', productType: '4r', copies: 1, status: 'failed' });
  const res = response();
  await routes['POST /api/print-log/:id/reprint']({ params: { id: here.id }, body: { copies: 1 } }, res);
  assert.equal(res.statusCode, 502);
  assert.equal(res.body.error, 'Kertas habis');
  assert.equal(printLog.list()[0].status, 'failed');

  const unknown = response();
  await routes['POST /api/print-log/:id/reprint']({ params: { id: 'nope' }, body: {} }, unknown);
  assert.equal(unknown.statusCode, 404);
  const badCopies = response();
  await routes['POST /api/print-log/:id/reprint']({ params: { id: here.id }, body: { copies: 50 } }, badCopies);
  assert.equal(badCopies.statusCode, 400);
});
