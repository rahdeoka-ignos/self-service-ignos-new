import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { createPrintLog, findPrintFiles, reprintCopies, printFileOf, THIS_COMPUTER, PRINT_STATUSES } from '../backend/printLog.js';
import { printQueueState, cancelBlocker, cancelledRecord, CANCEL_WINDOW_MS } from '../backend/printCancel.js';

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
  const receiptsDir = path.join(root, 'receipts');
  put(receiptsDir, 'struk-INV-1.pdf');
  const files = findPrintFiles({ photosDir, queueDir, archiveDir, receiptsDir });
  assert.equal(files.get('struk-INV-1.pdf'), path.join(receiptsDir, 'struk-INV-1.pdf'));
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
function loadRoutes(t, { autoPrintFile, ...overrides }) {
  const root = tmp(t);
  const dirs = { PHOTOS_DIR: path.join(root, 'photos'), UPLOAD_QUEUE_DIR: path.join(root, 'queue'), ARCHIVE_DIR: path.join(root, 'archive'), RECEIPTS_DIR: path.join(root, 'receipts') };
  Object.values(dirs).forEach((d) => fs.mkdirSync(d, { recursive: true }));
  const printLog = createPrintLog({ file: path.join(root, 'print-log.json') });
  const routes = {};
  const ctx = {
    ...dirs, printLog, findPrintFiles, reprintCopies, printFileOf, THIS_COMPUTER, PRINT_STATUSES, autoPrintFile, printerStatusCacheTime: 1,
    recordPrint: (entry) => printLog.record({ ...entry, branch: 'Tabanan' }),
    recordPrintWithJob: (entry, job) => printLog.record({ ...entry, job, branch: 'Tabanan' }),
    printQueueState, cancelBlocker, cancelledRecord, CANCEL_WINDOW_MS, setTimeout, clearTimeout, console,
    PRINT_HUB_JSON: 'unused', readHubConfig: () => ({ role: 'off' }), deleteAfterUploadActive: () => false,
    getDetailedPrinterStatus: async () => ({ success: true, printers: [] }),
    fetchHubStatus: async () => { throw new Error('no hub'); },
    cancelLocalJobs: async () => { throw new Error('unused'); },
    cancelHubJobs: async () => { throw new Error('unused'); },
    ...overrides,
    app: { get: (p, fn) => { routes[`GET ${p}`] = fn; }, post: (p, fn) => { routes[`POST ${p}`] = fn; } },
  };
  const source = fs.readFileSync(new URL('../server.js', import.meta.url), 'utf8');
  vm.runInNewContext(source.slice(source.indexOf('const printFileDirs'), source.indexOf('app.get("/api/print-hub/status"')), ctx);
  return { routes, printLog, dirs, ctx };
}

test('reprint finds the archived file, sends it with the chosen copies, and records the result', async (t) => {
  const sent = [];
  const { routes, printLog, dirs } = loadRoutes(t, { autoPrintFile: async (file, product, copies) => { sent.push([path.basename(file), product, copies]); return { printStatus: 'submitted', job: null }; } });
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
  const { routes, printLog, dirs, ctx } = loadRoutes(t, { autoPrintFile: async () => { throw new Error('Kertas habis'); } });
  const gone = printLog.record({ filename: 'gone.png', productType: '4r', copies: 1, status: 'failed' });
  const missing = response();
  await routes['POST /api/print-log/:id/reprint']({ params: { id: gone.id }, body: {} }, missing);
  assert.equal(missing.statusCode, 410);
  assert.match(missing.body.error, /sudah dihapus/);
  ctx.deleteAfterUploadActive = () => true; // booth that drops files after upload: point to the hub
  const atHub = response();
  await routes['POST /api/print-log/:id/reprint']({ params: { id: gone.id }, body: {} }, atHub);
  assert.match(atHub.body.error, /pusat print/);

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

test('print history entries can be updated, keeping their id and time', (t) => {
  const log = createPrintLog({ file: path.join(tmp(t), 'print-log.json') });
  const e = log.record({ filename: 'a.png', productType: '4r', copies: 1, status: 'submitted', job: { via: 'local', printerName: 'EPSON', jobIds: null } });
  assert.deepEqual(e.job, { via: 'local', printerName: 'EPSON', jobIds: null });
  const updated = log.update(e.id, { id: 'other', at: 'never', job: { ...e.job, jobIds: [5] } });
  assert.equal(updated.id, e.id);
  assert.equal(updated.at, e.at);
  assert.deepEqual(log.get(e.id).job.jobIds, [5]);
  assert.equal(log.update('nope', { status: 'cancelled' }), null);
  assert.ok(PRINT_STATUSES.includes('cancelled'));
});

// "Batalkan cetak": the real routes against a fake spooler.
function cancelSetup(t, { jobs = [], isPrinting = false, cancelReply, via = 'local', hubConfig = { role: 'off' } } = {}) {
  const calls = [];
  const printers = [{ name: 'EPSON L8050 Series', isPrinting, jobs }];
  const loaded = loadRoutes(t, {
    autoPrintFile: async () => { throw new Error('unused'); },
    getDetailedPrinterStatus: async () => ({ success: true, printers }),
    fetchHubStatus: async () => ({ success: true, printers }),
    readHubConfig: () => hubConfig,
    cancelLocalJobs: async (request) => { calls.push(['local', JSON.parse(JSON.stringify(request))]); return { status: 200, body: { success: true, ...cancelReply } }; },
    cancelHubJobs: async ({ hub, ...request }) => { calls.push(['hub', request, hub.name]); return { success: true, ...cancelReply }; },
  });
  const entry = loaded.printLog.record({
    filename: 'print-4r-1.png', productType: '4r', copies: 1, status: 'submitted',
    job: { via, printerName: 'EPSON L8050 Series', documentName: 'print-4r-1.png', jobIds: [5] },
  });
  const cancel = async (id = entry.id) => {
    const res = response();
    await loaded.routes['POST /api/print-log/:id/cancel']({ params: { id }, body: {} }, res);
    return res;
  };
  return { ...loaded, calls, entry, cancel };
}

test('a print still waiting in the queue is cancelled and recorded as Dibatalkan', async (t) => {
  const { routes, printLog, calls, entry, cancel } = cancelSetup(t, {
    jobs: [{ Id: 5, DocumentName: 'print-4r-1.png', JobStatus: 0, PagesPrinted: 0 }],
    cancelReply: { cancelled: 1, failed: 0, remaining: 0 },
  });
  const queue = response();
  await routes['GET /api/print-log/queue']({ query: {} }, queue);
  assert.deepEqual({ ...queue.body.states }, { [entry.id]: 'queued' }); // the page shows the button

  const res = await cancel();
  assert.equal(res.statusCode, 200);
  assert.deepEqual(calls, [['local', { printerName: 'EPSON L8050 Series', jobIds: [5] }]]);
  const saved = printLog.get(entry.id);
  assert.equal(saved.status, 'cancelled');
  assert.equal(saved.cancelledWhile, 'queued');
  assert.ok(Date.parse(saved.cancelledAt) >= Date.parse(saved.at));
  assert.equal(res.body.message, 'Dihapus dari antrean sebelum dicetak.');

  const again = await cancel();
  assert.equal(again.statusCode, 409);
  assert.match(again.body.error, /sudah dibatalkan/);
  assert.equal(calls.length, 1);

  const cancelledTab = response();
  routes['GET /api/print-log']({ query: { status: 'cancelled' } }, cancelledTab);
  assert.equal(cancelledTab.body.counts.cancelled, 1);
  assert.equal(cancelledTab.body.entries[0].cancelledWhile, 'queued');
  const after = response();
  await routes['GET /api/print-log/queue']({ query: {} }, after);
  assert.deepEqual({ ...after.body.states }, {}); // no longer followed
});

test('a print being printed is cancelled with an honest note about the sheet in the printer', async (t) => {
  const { printLog, entry, cancel } = cancelSetup(t, {
    jobs: [{ Id: 5, DocumentName: 'print-4r-1.png', JobStatus: 'Printing', PagesPrinted: 0 }],
    cancelReply: { cancelled: 0, failed: 0, remaining: 1 }, // Windows still shows it as "Deleting"
  });
  const res = await cancel();
  assert.equal(res.statusCode, 200);
  assert.equal(printLog.get(entry.id).cancelledWhile, 'printing');
  assert.match(res.body.message, /bisa tetap keluar.*Menghapus/);
});

test('a finished print cannot be cancelled and stays as it was', async (t) => {
  const { routes, printLog, calls, entry, cancel } = cancelSetup(t, { jobs: [] });
  const queue = response();
  await routes['GET /api/print-log/queue']({ query: {} }, queue);
  assert.equal(queue.body.states[entry.id], 'done');
  const res = await cancel();
  assert.equal(res.statusCode, 409);
  assert.match(res.body.error, /tidak bisa dibatalkan/);
  assert.equal(calls.length, 0);
  assert.equal(printLog.get(entry.id).status, 'submitted');
});

test('a print that finishes while staff confirm is not marked as cancelled', async (t) => {
  const { printLog, entry, cancel } = cancelSetup(t, {
    jobs: [{ Id: 5, DocumentName: 'print-4r-1.png', JobStatus: 0 }],
    cancelReply: { cancelled: 0, failed: 0, remaining: 0 },
  });
  const res = await cancel();
  assert.equal(res.statusCode, 409);
  assert.equal(printLog.get(entry.id).status, 'submitted');
});

test('failed, untracked or unreadable prints are refused without touching the printer', async (t) => {
  const { printLog, calls, cancel } = cancelSetup(t, { jobs: [{ Id: 5, DocumentName: 'print-4r-1.png' }] });
  const failed = printLog.record({ filename: 'x.png', productType: '4r', status: 'failed', error: 'Printer offline' });
  assert.equal((await cancel(failed.id)).statusCode, 409);
  const old = printLog.record({ filename: 'old.png', productType: '4r', status: 'submitted' }); // before this feature
  assert.match((await cancel(old.id)).body.error, /sebelum fitur pembatalan/);
  const lookingUp = printLog.record({ filename: 'print-4r-1.png', productType: '4r', status: 'submitted', job: { via: 'local', printerName: 'EPSON L8050 Series', jobIds: null } });
  assert.equal((await cancel(lookingUp.id)).statusCode, 503);
  assert.equal((await cancel('nope')).statusCode, 404);
  assert.equal(calls.length, 0);
});

test('a print sent to the print hub is cancelled on the hub', async (t) => {
  const hub = { role: 'kiosk', name: 'Booth 2', url: 'http://192.168.1.10:5000', token: 'x'.repeat(20) };
  const { printLog, calls, entry, cancel } = cancelSetup(t, {
    via: 'hub', hubConfig: hub,
    jobs: [{ Id: 5 }],
    cancelReply: { cancelled: 1, failed: 0, remaining: 0 },
  });
  const res = await cancel();
  assert.equal(res.statusCode, 200);
  assert.deepEqual(calls, [['hub', { printerName: 'EPSON L8050 Series', jobIds: [5] }, 'Booth 2']]);
  assert.equal(printLog.get(entry.id).status, 'cancelled');
});

test('the hub tells the kiosk which job it made, so the kiosk can cancel it later', () => {
  const source = fs.readFileSync(new URL('../server.js', import.meta.url), 'utf8');
  const route = source.slice(source.indexOf('app.post("/api/print-hub/jobs"'), source.indexOf('// ── Print hub setup'));
  assert.match(route, /res\.json\(\{ success: true, printStatus, job: job && \{ printerName: job\.printerName, jobIds: job\.jobIds/);
});

test('a recent print without a queue reference is reported as untracked, so the page can say why', async (t) => {
  const { routes, printLog, entry } = cancelSetup(t, { jobs: [] });
  const old = printLog.record({ filename: 'from-old-hub.png', productType: '4r', copies: 1, status: 'submitted' });
  const queue = response();
  await routes['GET /api/print-log/queue']({ query: {} }, queue);
  assert.equal(queue.body.states[old.id], 'untracked');
  assert.equal(queue.body.states[entry.id], 'done');
});

test('on the print hub, booth prints are listed per booth and reprinted from their backup copy', async (t) => {
  const sent = [];
  const { routes, printLog, dirs } = loadRoutes(t, { autoPrintFile: async (file, product, copies) => { sent.push([file, product, copies]); return { printStatus: 'submitted', job: null }; } });
  const backup = path.join(dirs.PHOTOS_DIR, '..', 'Hasil Booth', '14.05.09-4r-abc123.png');
  fs.mkdirSync(path.dirname(backup), { recursive: true });
  fs.writeFileSync(backup, 'x');
  printLog.record({ filename: 'print-own.png', productType: 'struk', status: 'skipped' });
  const fromBooth = printLog.record({ filename: path.basename(backup), file: backup, booth: 'Booth 1', productType: '4r', copies: 1, status: 'failed', error: 'Kertas habis' });

  const all = response();
  routes['GET /api/print-log']({ query: {} }, all);
  assert.deepEqual([...all.body.booths], ['Booth 1']);
  assert.equal(all.body.counts.all, 2);
  const [first] = all.body.entries;
  assert.equal(first.booth, 'Booth 1');
  assert.equal(first.fileAvailable, true);
  assert.equal(first.file, undefined, 'the computer path is not sent to the page');

  const one = response();
  routes['GET /api/print-log']({ query: { booth: 'Booth 1', status: 'failed' } }, one);
  assert.equal(one.body.entries.length, 1);
  assert.equal(one.body.counts.all, 1);
  const own = response();
  routes['GET /api/print-log']({ query: { booth: THIS_COMPUTER } }, own);
  assert.deepEqual([...own.body.entries.map((e) => e.filename)], ['print-own.png']);

  const res = response();
  await routes['POST /api/print-log/:id/reprint']({ params: { id: fromBooth.id }, body: { copies: 1 } }, res);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(sent, [[backup, '4r', 1]]);
  const [latest] = printLog.list();
  assert.equal(latest.booth, 'Booth 1');
  assert.equal(latest.file, backup);

  fs.rmSync(backup);
  const gone = response();
  await routes['POST /api/print-log/:id/reprint']({ params: { id: fromBooth.id }, body: {} }, gone);
  assert.equal(gone.statusCode, 410);
  assert.match(gone.body.error, /folder cadangan/);
});
