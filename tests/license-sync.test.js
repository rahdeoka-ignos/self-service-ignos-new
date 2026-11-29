import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import express from 'express';
import { verifyLicenseKey, chooseNewerLicense, installedLicenseExp } from '../backend/license.js';
import { pairWithLicense, buildOwnerReport } from '../backend/ownerReport.js';

const SECRET = 'pocip-test-secret';
const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.parse('2026-11-30T02:00:00Z');

// Same algorithm as tools/ignos-license-generator.html and the notification server.
function makeKey(payload, secret = SECRET) {
  const b64 = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `POCIP-V1.${b64}.${crypto.createHmac('sha256', secret).update(b64).digest('hex')}`;
}
const key = (expInDays, extra = {}) => makeKey({ client: 'Lumen Studio', plan: 'Paket Bulanan (30 Hari)', created: NOW, exp: NOW + expInDays * DAY, days: 30, ...extra });

test('license keys from the generator and the server verify; tampering does not', () => {
  const k = key(30);
  assert.equal(verifyLicenseKey(k, SECRET).payload.client, 'Lumen Studio');
  assert.equal(verifyLicenseKey(k, 'other-secret').valid, false);
  const [p, b64] = k.split('.');
  assert.equal(verifyLicenseKey(`${p}.${b64}.${'0'.repeat(64)}`, SECRET).valid, false);
  assert.equal(verifyLicenseKey(`${p}.${b64}.short`, SECRET).valid, false);
  assert.match(verifyLicenseKey('POCIP-V2.a.b', SECRET).error, /POCIP-V1/);
  assert.equal(installedLicenseExp({ licenseKey: k }, SECRET), NOW + 30 * DAY);
  assert.equal(installedLicenseExp(null, SECRET), null);
});

test('a renewal is installed only when valid, not expired and ending later', () => {
  const current = { licenseKey: key(10), lastVerifiedAt: NOW + 5000 };
  const renewal = key(40);
  const installed = chooseNewerLicense({ current, offeredKey: renewal, secret: SECRET, now: NOW, source: 'server notifikasi' });
  assert.equal(installed.licenseKey, renewal);
  assert.equal(installed.expiresAt, new Date(NOW + 40 * DAY).toISOString());
  assert.equal(installed.lastVerifiedAt, NOW + 5000); // clock-rollback guard kept
  assert.match(installed.notes, /server notifikasi/);

  assert.equal(chooseNewerLicense({ current, offeredKey: key(10), secret: SECRET, now: NOW }), null); // same end
  assert.equal(chooseNewerLicense({ current, offeredKey: key(5), secret: SECRET, now: NOW }), null); // older
  assert.equal(chooseNewerLicense({ current, offeredKey: key(-1), secret: SECRET, now: NOW }), null); // expired
  assert.equal(chooseNewerLicense({ current, offeredKey: makeKey({ client: 'x', exp: NOW + 99 * DAY }, 'forged'), secret: SECRET, now: NOW }), null);
  // a computer without a license (or a broken one) accepts any valid key
  assert.ok(chooseNewerLicense({ current: null, offeredKey: renewal, secret: SECRET, now: NOW }));
  assert.ok(chooseNewerLicense({ current: { licenseKey: 'rusak' }, offeredKey: renewal, secret: SECRET, now: NOW }));
});

test('the owner report carries only the license expiry, never the key', () => {
  const report = buildOwnerReport({ source: { hostname: 'h', role: 'off', platform: 'win32' }, booths: [], printerStatus: null, licenseExp: NOW + DAY });
  assert.deepEqual(report.license, { exp: NOW + DAY });
  assert.equal(JSON.stringify(report).includes('POCIP-V1'), false);
});

test('pairing sends the license and branch, and returns the branch token', async (t) => {
  const seen = [];
  const app = express();
  app.use(express.json());
  app.post('/api/v1/pair', (req, res) => {
    seen.push(req.body);
    if (req.body.licenseKey !== 'POCIP-V1.good.sig') return res.status(404).json({ success: false, error: 'Lisensi ini belum terdaftar di server notifikasi. Hubungi admin Pocip.' });
    res.json({ success: true, studio: 'Lumen Studio', branch: req.body.branch, created: true, url: `http://127.0.0.1:${server.address().port}`, token: 'ign_' + 'z'.repeat(40) });
  });
  const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  t.after(() => server.close());
  const url = `http://127.0.0.1:${server.address().port}`;

  const paired = await pairWithLicense({ url, licenseKey: 'POCIP-V1.good.sig', branch: ' Denpasar ' });
  assert.deepEqual([paired.studio, paired.branch, paired.created, paired.token.length], ['Lumen Studio', 'Denpasar', true, 44]);
  assert.equal(seen[0].branch, 'Denpasar');
  await assert.rejects(pairWithLicense({ url, licenseKey: 'POCIP-V1.other.sig', branch: 'X' }), /belum terdaftar/);
  await assert.rejects(pairWithLicense({ url, licenseKey: null, branch: 'X' }), /belum punya lisensi/);
  await assert.rejects(pairWithLicense({ url, licenseKey: 'k', branch: '  ' }), /nama cabang/);
  await assert.rejects(pairWithLicense({ url: 'http://notif.ignosstudio.com', licenseKey: 'k', branch: 'X' }), /https/);
});

test('a lifetime key (exp in year 9999) installs over a monthly one and is never replaced by a shorter one', () => {
  const LIFETIME_EXP = Date.parse('9999-01-01T00:00:00+08:00');
  const lifetime = makeKey({ client: 'Lumen Studio', plan: 'Lifetime (Selamanya)', created: NOW, exp: LIFETIME_EXP, lifetime: true });
  assert.equal(verifyLicenseKey(lifetime, SECRET).payload.lifetime, true);
  const installed = chooseNewerLicense({ current: { licenseKey: key(30) }, offeredKey: lifetime, secret: SECRET, now: NOW });
  assert.equal(installed.licenseKey, lifetime);
  assert.equal(chooseNewerLicense({ current: installed, offeredKey: key(365), secret: SECRET, now: NOW }), null);
});
