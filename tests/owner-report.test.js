import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import {
  parseConnectCode, buildOwnerNotifyConfig, readOwnerNotifyConfig, writeOwnerNotifyConfig, publicOwnerNotifyConfig,
  buildOwnerReport, sendOwnerReport, pingOwnerServer, startOwnerReporter, NOTIFY_CODE_PREFIX,
} from '../backend/ownerReport.js';

const TOKEN = 'ign_' + 'a'.repeat(40);
const code = (u, t = TOKEN) => NOTIFY_CODE_PREFIX + Buffer.from(JSON.stringify({ u, t })).toString('base64');

test('connect code from the notification server: https only, token checked', () => {
  assert.deepEqual(parseConnectCode(code('https://notif.ignosstudio.com/')), { url: 'https://notif.ignosstudio.com', token: TOKEN });
  assert.equal(parseConnectCode(code('http://127.0.0.1:8000')).url, 'http://127.0.0.1:8000'); // local testing
  assert.throws(() => parseConnectCode(code('http://notif.ignosstudio.com')), /https/);
  assert.throws(() => parseConnectCode(code('https://notif.ignosstudio.com', 'short')), /Token/);
  assert.throws(() => parseConnectCode('POCIP-HUB:abc'), /POCIP-NOTIFY/);
  assert.throws(() => parseConnectCode(NOTIFY_CODE_PREFIX + '%%%'), /rusak/);
});

test('settings: a code is needed once, the switch keeps it, the admin never sees the token', () => {
  const empty = { enabled: false, url: null, token: null };
  assert.throws(() => buildOwnerNotifyConfig({ enabled: true }, empty), /kode sambung/);
  const saved = buildOwnerNotifyConfig({ code: code('https://notif.ignosstudio.com') }, empty);
  assert.equal(saved.enabled, true);
  const off = buildOwnerNotifyConfig({ enabled: false }, saved);
  assert.deepEqual([off.enabled, off.token], [false, TOKEN]);
  assert.deepEqual(publicOwnerNotifyConfig(saved), { enabled: true, url: 'https://notif.ignosstudio.com', tokenHint: '…aaaa' });

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'owner-notify-'));
  const file = path.join(dir, 'owner-notify.json');
  assert.equal(readOwnerNotifyConfig(file).enabled, false); // missing file
  writeOwnerNotifyConfig(file, saved);
  assert.equal(readOwnerNotifyConfig(file).token, TOKEN);
  fs.writeFileSync(file, '{broken');
  assert.equal(readOwnerNotifyConfig(file).enabled, false);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('the report carries booth status and printer problems, without customer data', () => {
  const report = buildOwnerReport({
    source: { hostname: 'macbook', role: 'hub', platform: 'darwin' },
    booths: [
      { hostname: 'macbook', name: 'Pusat Print', role: 'hub', online: true, sessionsToday: 0, camera: { supported: false } },
      { hostname: 'mini-1', name: 'Booth 1', role: 'kiosk', online: false, lastSeenAgoSec: 300, appVersion: '1.0.34', sessionsToday: 4, revenueToday: 260000, ip: '192.168.1.11', lastPrint: { at: 'x' } },
    ],
    printerStatus: {
      alert: { type: 'paper_out', title: 'Kertas Printer 4R Habis', customerMessage: 'Mohon tunggu', adminMessage: 'Kertas pada printer "EPSON" habis!' },
      supplies: { warnings: [{ kind: 'ink', level: 'low', label: 'Cyan', printerName: 'EPSON', percent: 12, message: 'Tinta Cyan tinggal 12%.' }] },
    },
    now: new Date('2026-11-30T02:00:00Z'),
  });
  assert.equal(report.source.role, 'hub');
  assert.deepEqual(report.booths.map((b) => [b.name, b.online]), [['Pusat Print', true], ['Booth 1', false]]);
  assert.equal('ip' in report.booths[1], false);
  assert.deepEqual(report.booths.map((b) => b.appVersion), [null, '1.0.34']);
  assert.deepEqual(report.printer.alert, { type: 'paper_out', title: 'Kertas Printer 4R Habis', message: 'Kertas pada printer "EPSON" habis!' });
  assert.equal(report.printer.warnings[0].message, 'Tinta Cyan tinggal 12%.');
  assert.equal(JSON.stringify(report).includes('Mohon tunggu'), false);
});

test('reports reach the server with the branch token; errors are readable', async (t) => {
  const received = [];
  const app = express();
  app.use(express.json());
  const auth = (req, res, next) => (req.get('X-Pocip-Token') === TOKEN ? next() : res.status(401).json({ success: false, error: 'Token cabang salah atau sudah diganti.' }));
  app.post('/api/v1/report', auth, (req, res) => { received.push(req.body); res.json({ success: true, branch: 'Tabanan', openAlerts: 0 }); });
  app.get('/api/v1/ping', auth, (req, res) => res.json({ success: true, branch: 'Tabanan' }));
  const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  t.after(() => server.close());
  const config = { enabled: true, url: `http://127.0.0.1:${server.address().port}`, token: TOKEN };

  assert.equal((await pingOwnerServer({ config })).branch, 'Tabanan');
  const result = await sendOwnerReport({ config, report: { version: 1, booths: [] } });
  assert.equal(result.branch, 'Tabanan');
  assert.equal(received.length, 1);
  await assert.rejects(sendOwnerReport({ config: { ...config, token: 'ign_' + 'b'.repeat(40) }, report: {} }), /Buat kode sambung baru/);
  await assert.rejects(sendOwnerReport({ config: { ...config, url: 'http://127.0.0.1:1' }, report: {} }), /tidak bisa dihubungi/);
});

test('reporter runs only when enabled and not on a plain kiosk, logging an outage once', async () => {
  const logs = [];
  const log = { log: (m) => logs.push(['log', m]), warn: (m) => logs.push(['warn', m]) };
  let config = { enabled: true, url: 'https://x', token: TOKEN };
  let role = 'hub';
  let fail = true;
  const sent = [];
  const reporter = startOwnerReporter({
    getConfig: () => config, getRole: () => role, log, setRepeat: () => 1,
    buildReport: async () => ({ n: sent.length }),
    send: async (_c, report) => { if (fail) throw new Error('offline'); sent.push(report); return { branch: 'Tabanan' }; },
  });
  await new Promise((r) => setImmediate(r));
  await reporter.tick(); // same error: logged once
  assert.equal(reporter.state.ok, false);
  fail = false;
  await reporter.tick();
  assert.deepEqual([reporter.state.ok, reporter.state.branch], [true, 'Tabanan']);
  role = 'kiosk';
  await reporter.tick();
  role = 'off';
  config = { ...config, enabled: false };
  await reporter.tick();
  assert.equal(sent.length, 1);
  assert.deepEqual(logs.map(([level]) => level), ['warn', 'log']);
});
