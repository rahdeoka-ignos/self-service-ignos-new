import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { summarizeBoothSessions, normalizeReport, createBoothRegistry, startHeartbeat } from '../backend/boothStatus.js';
import { parseHubConfig, sendHeartbeat, fetchHubBooths, tokenMatches, HUB_TOKEN_HEADER } from '../backend/printHub.js';

const TOKEN = 'studio-secret-token-123';

test("today's sessions, revenue and pending Drive uploads are summarised per booth", () => {
  const sessions = [
    { date: '2026-11-29', timestamp: '2026-11-29T07:10:00Z', totalPrice: 100000, driveStatus: 'uploaded' },
    { date: '2026-11-29', timestamp: '2026-11-29T05:00:00Z', totalPrice: 65000, driveStatus: 'upload_failed' },
    { date: '2026-11-28', timestamp: '2026-11-28T09:00:00Z', totalPrice: 999, driveStatus: 'offline_pending' },
  ];
  assert.deepEqual(summarizeBoothSessions(sessions, '2026-11-29'), {
    sessionsToday: 2, revenueToday: 165000, lastSessionAt: '2026-11-29T07:10:00Z', drivePending: 2, driveFailed: 1,
  });
  assert.deepEqual(summarizeBoothSessions([], '2026-11-29'), { sessionsToday: 0, revenueToday: 0, lastSessionAt: null, drivePending: 0, driveFailed: 0 });
});

test('reports from the network are reduced to known fields with safe types', () => {
  const r = normalizeReport({
    hostname: 'mac-mini-1', name: 'Booth 1'.repeat(20), role: 'admin', camera: { supported: 'yes', connected: true },
    disk: { freeBytes: '123', usedPercent: 'abc' }, sessionsToday: 3, injected: '<script>', lastPrint: { at: '2026-11-29T07:00:00Z', status: 'failed', extra: 1 },
  });
  assert.equal(r.name.length, 40);
  assert.equal(r.role, 'kiosk'); // unknown role falls back
  assert.equal(r.camera.supported, false); // only a real boolean counts
  assert.equal(r.disk.freeBytes, 123);
  assert.equal(r.disk.usedPercent, null);
  assert.equal('injected' in r, false);
  assert.deepEqual(r.lastPrint, { at: '2026-11-29T07:00:00Z', status: 'failed', productType: null });
});

test('hub marks a booth offline after missed reports and lists online booths first', () => {
  let t = 1_000_000;
  const registry = createBoothRegistry({ now: () => t, offlineAfterMs: 95_000 });
  registry.report({ hostname: 'mac-mini-2', name: 'Booth 2' }, '192.168.1.12');
  registry.report({ hostname: 'mac-mini-1', name: 'Booth 1' }, '192.168.1.11');
  t += 60_000;
  registry.report({ hostname: 'mac-mini-1', name: 'Booth 1' }); // Booth 1 keeps reporting
  t += 40_000; // Booth 2 silent for 100 s
  const list = registry.list();
  assert.deepEqual(list.map((b) => [b.name, b.online, b.lastSeenAgoSec]), [['Booth 1', true, 40], ['Booth 2', false, 100]]);
  assert.equal(list[1].ip, '192.168.1.12');
  // same hostname reporting again replaces, never duplicates
  registry.report({ hostname: 'mac-mini-2', name: 'Booth 2' });
  assert.equal(registry.list().length, 2);
  assert.equal(registry.list().every((b) => b.online), true);
});

test('heartbeat only runs in kiosk mode and logs a hub outage once, then the recovery', async () => {
  const logs = [];
  const log = { log: (m) => logs.push(['log', m]), warn: (m) => logs.push(['warn', m]) };
  let hub = { role: 'kiosk', name: 'Booth 1' };
  let fail = true;
  const sent = [];
  let tick;
  startHeartbeat({
    getHub: () => hub, buildReport: () => ({ hostname: 'h' }), log,
    send: async (_hub, report) => { if (fail) throw new Error('ECONNREFUSED'); sent.push(report); },
    setRepeat: (fn) => { tick = fn; return 1; },
  });
  await new Promise((r) => setImmediate(r));
  await tick(); // same error again: not logged twice
  fail = false;
  await tick();
  hub = { role: 'off' };
  await tick(); // standalone: nothing sent
  assert.equal(sent.length, 1);
  assert.deepEqual(logs.map(([level]) => level), ['warn', 'log']);
});

test('a kiosk report reaches the hub over HTTP and comes back in the booth list', async (t) => {
  const registry = createBoothRegistry();
  const app = express();
  app.use(express.json());
  const guard = (req, res, next) => (tokenMatches(req.headers[HUB_TOKEN_HEADER], TOKEN) ? next() : res.status(401).json({ success: false, error: 'Token pusat print salah.' }));
  app.post('/api/print-hub/heartbeat', guard, (req, res) => { registry.report(req.body, req.ip); res.json({ success: true }); });
  app.get('/api/print-hub/booths', guard, (req, res) => res.json({ success: true, booths: registry.list() }));
  const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  t.after(() => server.close());

  const hub = parseHubConfig({ role: 'kiosk', token: TOKEN, url: `http://127.0.0.1:${server.address().port}`, name: 'Booth 3' });
  await sendHeartbeat({ hub, report: { hostname: 'mac-mini-3', name: 'ignored', sessionsToday: 4, revenueToday: 260000, camera: { supported: false } } });
  const { booths } = await fetchHubBooths({ hub });
  assert.equal(booths.length, 1);
  assert.equal(booths[0].name, 'Booth 3'); // the kiosk's configured name wins
  assert.equal(booths[0].sessionsToday, 4);
  assert.equal(booths[0].online, true);
  await assert.rejects(sendHeartbeat({ hub: { ...hub, token: 'x'.repeat(20) }, report: { hostname: 'h' } }), /Token/);
});
