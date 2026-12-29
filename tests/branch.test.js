import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import {
  normalizeBranch, normalizeBranchInput, legacyBranches, restoreMissingBranches, readBranches, writeBranches, createBranch, updateBranch, deleteBranch,
  readActiveBranchId, writeActiveBranch, resolveActiveBranch, applyBranchToBranding,
} from '../backend/branch.js';
import { createConfigSync } from '../backend/configSync.js';
import { createQueueUploader } from '../backend/uploadQueue.js';
import { sessionFolderPlan } from '../backend/driveCloud.js';

const BRANDING = {
  studioName: 'IGNOS STUDIO', address: 'Jl. Raya Abiansemal No. 12, Badung, Bali', phone: '081234567890', instagram: '@ignos.studio',
  receipt: { addressLine1: 'Jl. Raya Abiansemal No. 12', addressLine2: 'Badung, Bali', phoneContact: 'WA: 0812-3456-7890', socialNote: 'Tag IG kami: @ignos.studio', footerNote: 'Terima kasih' },
  whatsapp: { instagramTag: '@ignos.studio', introText: 'Berikut link softcopy' },
};
const tmp = (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'branch-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
};

test('branch names are trimmed, validated, and match the suggested spelling', () => {
  assert.equal(normalizeBranch('  tabanan '), 'Tabanan');
  assert.equal(normalizeBranch('ABIANSEMAL'), 'Abiansemal');
  assert.equal(normalizeBranch('Denpasar   Barat'), 'Denpasar Barat');
  assert.equal(normalizeBranch(''), null);
  assert.equal(normalizeBranch(undefined), null);
  assert.throws(() => normalizeBranch('Tabanan/../x'), /hanya boleh/);
  assert.throws(() => normalizeBranch('<script>'), /hanya boleh/);
  assert.throws(() => normalizeBranch('a'.repeat(41)), /40 karakter/);
});

test('branch form fields are validated and Instagram gets its @', () => {
  assert.deepEqual(
    normalizeBranchInput({ name: ' tabanan ', addressLine1: ' Jl. Raya  Tabanan 5 ', addressLine2: '', phone: '0812-3456 789', instagram: 'ignos.tabanan' }),
    { name: 'Tabanan', addressLine1: 'Jl. Raya Tabanan 5', addressLine2: '', phone: '0812-3456 789', instagram: '@ignos.tabanan' },
  );
  assert.throws(() => normalizeBranchInput({ name: '' }), /wajib/);
  assert.throws(() => normalizeBranchInput({ name: 'X', phone: '0812abc' }), /WA/);
  assert.throws(() => normalizeBranchInput({ name: 'X', instagram: '@bad name!' }), /Instagram/);
  assert.throws(() => normalizeBranchInput({ name: 'X', addressLine1: 'a'.repeat(81) }), /80/);
});

test('a new installation has no branches, and everything works without one', (t) => {
  const dir = tmp(t);
  const f = { branchesFile: path.join(dir, 'branches.json'), activeFile: path.join(dir, 'branch.json'), syncStateFile: path.join(dir, 'config-sync.json') };
  assert.equal(restoreMissingBranches({ ...f, branding: BRANDING }), null);
  assert.deepEqual(readBranches(f.branchesFile), { version: 1, branches: [] });
  assert.deepEqual(fs.readdirSync(dir), []); // nothing written until the admin saves
  const active = resolveActiveBranch(f.activeFile, f.branchesFile);
  assert.equal(active, null);
  const shown = applyBranchToBranding(BRANDING, active);
  assert.equal(shown.branch, null);
  assert.deepEqual(shown.receipt, BRANDING.receipt);
  assert.deepEqual(sessionFolderPlan({ settings: {}, branch: active?.name || null, studioName: 'Lumen', now: new Date(2026, 11, 5) }).parents.map((p) => p.name).slice(0, 1), ['desember']);
  assert.throws(() => writeActiveBranch(f.activeFile, 'tabanan', []), /tidak ditemukan/);

  // The first branch the studio adds.
  const { data, branch } = createBranch(readBranches(f.branchesFile), { name: 'Denpasar' });
  writeBranches(f.branchesFile, data);
  writeActiveBranch(f.activeFile, branch.id, data.branches);
  assert.equal(resolveActiveBranch(f.activeFile, f.branchesFile).name, 'Denpasar');
  assert.deepEqual(readBranches(f.branchesFile).branches.map((b) => b.id), ['denpasar']);
});

test('a computer from before 1.0.34 without branches.json keeps its branch', (t) => {
  for (const [saved, id] of [[{ branch: 'Tabanan' }, 'tabanan'], [{ branch: 'abiansemal' }, 'abiansemal'], [{ branchId: 'tabanan' }, 'tabanan']]) {
    const dir = tmp(t);
    const f = { branchesFile: path.join(dir, 'branches.json'), activeFile: path.join(dir, 'branch.json'), syncStateFile: path.join(dir, 'config-sync.json') };
    fs.writeFileSync(f.activeFile, JSON.stringify(saved));
    restoreMissingBranches({ ...f, branding: BRANDING });
    assert.deepEqual(readBranches(f.branchesFile), legacyBranches(BRANDING)); // the list it had
    assert.equal(resolveActiveBranch(f.activeFile, f.branchesFile).id, id);
    assert.equal(resolveActiveBranch(f.activeFile, f.branchesFile).name, id === 'tabanan' ? 'Tabanan' : 'Abiansemal');
    assert.deepEqual(JSON.parse(fs.readFileSync(f.activeFile, 'utf8')), saved); // its own choice untouched
    assert.equal(restoreMissingBranches({ ...f, branding: BRANDING }), null); // once
  }

  // No branch chosen: nothing to keep.
  const dir = tmp(t);
  const f = { branchesFile: path.join(dir, 'branches.json'), activeFile: path.join(dir, 'branch.json'), syncStateFile: path.join(dir, 'config-sync.json') };
  fs.writeFileSync(f.activeFile, JSON.stringify({ branchId: null }));
  assert.equal(restoreMissingBranches({ ...f, branding: BRANDING }), null);

  // An existing list is never touched, not even one the studio emptied.
  fs.writeFileSync(f.activeFile, JSON.stringify({ branch: 'Tabanan' }));
  writeBranches(f.branchesFile, { branches: [] });
  assert.equal(restoreMissingBranches({ ...f, branding: BRANDING }), null);
  assert.deepEqual(readBranches(f.branchesFile).branches, []);
});

test('a synced computer without branches.json never empties the list on the server', async (t) => {
  const dir = tmp(t);
  const f = { branchesFile: path.join(dir, 'branches.json'), activeFile: path.join(dir, 'branch.json'), syncStateFile: path.join(dir, 'config-sync.json') };
  const server = { docs: {}, puts: [] };
  const api = {
    get: async () => ({ docs: structuredClone(server.docs), assets: [] }),
    put: async (key, { data, baseVersion }) => {
      server.puts.push(data);
      server.docs[key] = { version: baseVersion + 1, data, updatedAt: '2026-12-20T00:00:00Z', updatedBy: 'Kiosk' };
      return { status: 200, version: baseVersion + 1 };
    },
  };
  const syncWith = (read) => createConfigSync({ stateFile: f.syncStateFile, log: { log() {} }, assets: {}, docs: { branches: {
    read, write: (data) => writeBranches(f.branchesFile, data), mtime: () => { try { return fs.statSync(f.branchesFile).mtimeMs; } catch { return 0; } },
  } } });
  await syncWith(() => legacyBranches(BRANDING)).syncOnce(api); // the old version sent its built-in list, without a file
  assert.equal(fs.existsSync(f.branchesFile), false);

  restoreMissingBranches({ ...f, branding: { ...BRANDING, phone: '0800' } }); // the update; what was synced counts
  const sync = syncWith(() => readBranches(f.branchesFile));
  await sync.syncOnce(api);
  assert.equal(server.puts.length, 1); // nothing sent
  assert.deepEqual(server.docs.branches.data, legacyBranches(BRANDING));

  // State of an even older version, without the synced data itself: a change in the panel still wins.
  const state = JSON.parse(fs.readFileSync(f.syncStateFile, 'utf8'));
  delete state.docs.branches.base;
  fs.writeFileSync(f.syncStateFile, JSON.stringify(state));
  fs.rmSync(f.branchesFile);
  server.docs.branches = { version: 2, data: { version: 1, branches: [{ id: 'tabanan', name: 'Tabanan' }] }, updatedAt: '2026-12-21T00:00:00Z', updatedBy: 'Owner: X' };
  restoreMissingBranches({ ...f, branding: { ...BRANDING, phone: '0800' } });
  await sync.syncOnce(api);
  assert.equal(server.puts.length, 1);
  assert.deepEqual(readBranches(f.branchesFile).branches.map((b) => b.id), ['tabanan']);
});

test('a new kiosk sends an empty list, and takes the studio list when there is one', async (t) => {
  const dir = tmp(t);
  const file = path.join(dir, 'branches.json');
  const server = { docs: {} };
  const api = {
    get: async () => ({ docs: structuredClone(server.docs), assets: [] }),
    put: async (key, { data, baseVersion }) => { server.docs[key] = { version: baseVersion + 1, data }; return { status: 200, version: baseVersion + 1 }; },
  };
  const make = (name) => createConfigSync({ stateFile: path.join(dir, name), log: { log() {} }, assets: {}, docs: { branches: { read: () => readBranches(file), write: (d) => writeBranches(file, d), mtime: () => 0 } } });
  const sync = make('a.json');
  await sync.syncOnce(api);
  assert.deepEqual(server.docs.branches.data, { version: 1, branches: [] }); // the panel needs the document to add branches
  server.docs.branches = { version: 2, data: { version: 1, branches: [{ id: 'denpasar', name: 'Denpasar' }] } };
  await sync.syncOnce(api);
  assert.equal(readBranches(file).branches[0].name, 'Denpasar');
  fs.rmSync(file);
  await make('b.json').syncOnce(api); // a second new computer
  assert.equal(readBranches(file).branches[0].name, 'Denpasar');
  assert.equal(server.docs.branches.version, 2);
});

test('create, rename and delete branches with guards', () => {
  let data = legacyBranches(BRANDING);
  const created = createBranch(data, { name: 'Denpasar', phone: '0811' });
  data = created.data;
  assert.equal(created.branch.id, 'denpasar');
  assert.throws(() => createBranch(data, { name: 'denpasar' }), /sudah ada/);
  const renamed = updateBranch(data, 'denpasar', { name: 'Denpasar Barat', phone: '0811' });
  assert.equal(renamed.branch.id, 'denpasar'); // id stays, so this computer keeps pointing at it
  assert.equal(renamed.branch.name, 'Denpasar Barat');
  assert.throws(() => updateBranch(renamed.data, 'denpasar', { name: 'Tabanan' }), /sudah ada/);
  assert.throws(() => updateBranch(data, 'nope', { name: 'X' }), /tidak ditemukan/);
  assert.throws(() => deleteBranch(renamed.data, 'tabanan', 'tabanan'), /sedang dipakai/);
  assert.deepEqual(deleteBranch(renamed.data, 'tabanan', 'abiansemal').branches.map((b) => b.id), ['abiansemal', 'denpasar']);
  // a second "Denpasar" after a rename gets a unique id
  assert.equal(createBranch(renamed.data, { name: 'Denpasar' }).branch.id, 'denpasar-2');
});

test('this computer remembers its branch by id, and reads the older name-only file', (t) => {
  const dir = tmp(t);
  const active = path.join(dir, 'branch.json');
  const branchesFile = path.join(dir, 'branches.json');
  const { branches } = legacyBranches(BRANDING);
  assert.equal(readActiveBranchId(active, branches), null);
  fs.writeFileSync(active, JSON.stringify({ branch: 'tabanan' })); // format saved by the previous version
  assert.equal(readActiveBranchId(active, branches), 'tabanan');
  assert.equal(writeActiveBranch(active, 'abiansemal', branches), 'abiansemal');
  assert.equal(readActiveBranchId(active, branches), 'abiansemal');
  assert.throws(() => writeActiveBranch(active, 'ghost', branches), /tidak ditemukan/);
  fs.writeFileSync(active, '{ broken');
  assert.equal(readActiveBranchId(active, branches), null);

  writeActiveBranch(active, 'tabanan', branches);
  writeBranches(branchesFile, updateBranch(legacyBranches(BRANDING), 'tabanan', { name: 'Tabanan', phone: '0899' }).data);
  assert.equal(resolveActiveBranch(active, branchesFile).phone, '0899');
});

test('active branch overrides address, phone and Instagram; empty fields keep the studio values', () => {
  const tabanan = { id: 'tabanan', name: 'Tabanan', addressLine1: 'Jl. Raya Tabanan 5', addressLine2: 'Tabanan, Bali', phone: '0899', instagram: '@ignos.tabanan' };
  const out = applyBranchToBranding(BRANDING, tabanan);
  assert.equal(out.address, 'Jl. Raya Tabanan 5, Tabanan, Bali');
  assert.equal(out.receipt.addressLine1, 'Jl. Raya Tabanan 5');
  assert.equal(out.receipt.phoneContact, 'WA: 0899');
  assert.equal(out.receipt.socialNote, 'Tag IG kami: @ignos.tabanan');
  assert.equal(out.whatsapp.instagramTag, '@ignos.tabanan');
  assert.equal(out.whatsapp.introText, 'Berikut link softcopy'); // message text stays studio-wide
  assert.deepEqual(out.branch, { id: 'tabanan', name: 'Tabanan' });
  assert.equal(BRANDING.receipt.addressLine1, 'Jl. Raya Abiansemal No. 12'); // global object untouched

  const partial = applyBranchToBranding(BRANDING, { id: 't', name: 'T', addressLine1: '', addressLine2: '', phone: '', instagram: '' });
  assert.equal(partial.address, BRANDING.address);
  assert.equal(partial.receipt.phoneContact, BRANDING.receipt.phoneContact);
  assert.equal(partial.instagram, BRANDING.instagram);
  assert.equal(applyBranchToBranding(BRANDING, null).branch, null);
});

// Runs the real createCustomerFolder from gdrive.js against an in-memory fake Drive.
function loadCreateCustomerFolder(settings = {}) {
  const source = fs.readFileSync(new URL('../gdrive.js', import.meta.url), 'utf8');
  const folders = [{ id: 'old-abiansemal', name: 'abiansemal', parent: 'ROOT' }];
  let seq = 0;
  const drive = {
    files: {
      list: async ({ q }) => {
        const parent = /'([^']+)' in parents/.exec(q)[1];
        return { data: { files: folders.filter((f) => f.parent === parent) } };
      },
      create: async ({ resource }) => {
        const folder = { id: `f${++seq}`, name: resource.name, parent: resource.parents[0], appProperties: resource.appProperties };
        folders.push(folder);
        return { data: { id: folder.id, name: folder.name } };
      },
      get: async ({ fileId }) => ({ data: { id: fileId, webViewLink: `https://drive/${fileId}` } }),
    },
    permissions: { create: async ({ fileId, resource }) => { shared.push(fileId); roles.push(resource.role); return {}; } },
  };
  const shared = [];
  const roles = [];
  const ctx = {
    getDriveClient: () => drive, PARENT_FOLDER_ID: 'ROOT', rootFolderId: async () => 'ROOT', fs: { existsSync: () => false }, path, __dirname: '/app',
    uploadFileToDrive: async () => {}, console, sessionFolderPlan, driveCloud: () => ({ settings }),
  };
  const start = source.indexOf('export async function getOrCreateSubfolder');
  const end = source.indexOf('export async function uploadFileToDrive');
  vm.runInNewContext(`${source.slice(start, end).replaceAll('export ', '')}\nthis.createCustomerFolder = createCustomerFolder;`, ctx);
  const chain = (id) => {
    const names = [];
    for (let f = folders.find((x) => x.id === id); f; f = folders.find((x) => x.id === f.parent)) names.unshift(f.name);
    return names;
  };
  return { createCustomerFolder: ctx.createCustomerFolder, folders, chain, shared, roles };
}

test('owner Drive choices: folder layout, name prefix, private link, auto-delete tag', async () => {
  const at = new Date(2026, 11, 5, 16, 7);
  const byDate = loadCreateCustomerFolder({ layout: 'date', folderPrefix: 'Ignos Bali', link: 'private' });
  const a = await byDate.createCustomerFolder('budi', { branch: 'Tabanan', studioName: 'Lumen', now: at });
  assert.deepEqual(byDate.chain(a.folderId), ['2026-12-05', 'IGNOS BALI - 16.07 (budi)']);
  assert.equal(byDate.shared.includes(a.folderId), false); // not opened to anyone with the link
  assert.equal(byDate.folders.find((f) => f.id === a.folderId).appProperties.pocipSession, '1');

  const flat = loadCreateCustomerFolder({ layout: 'flat' });
  const b = await flat.createCustomerFolder('', { branch: 'Tabanan', studioName: 'Lumen', now: at });
  assert.deepEqual(flat.chain(b.folderId), ['2026-12-05 16.07 - LUMEN']);
  assert.equal(flat.shared.includes(b.folderId), true);
  assert.deepEqual(flat.roles, ['reader']);

  const comment = loadCreateCustomerFolder({ layout: 'flat', link: 'comment' });
  assert.equal((await comment.createCustomerFolder('x', { now: at })).link, 'comment');
  assert.deepEqual(comment.roles, ['commenter']);

  const noBranch = loadCreateCustomerFolder({ layout: 'month_date' });
  const c = await noBranch.createCustomerFolder('x', { branch: 'Tabanan', studioName: 'Lumen', now: at });
  assert.deepEqual(noBranch.chain(c.folderId).slice(0, 2), ['desember', '5 - DES']);
});

test('Drive session folder goes under the branch folder; existing branch folder is reused', async () => {
  const { createCustomerFolder, folders, chain } = loadCreateCustomerFolder();
  const now = new Date();
  const month = ['januari', 'februari', 'maret', 'april', 'mei', 'juni', 'juli', 'agustus', 'september', 'oktober', 'november', 'desember'][now.getMonth()];

  const tabanan = await createCustomerFolder('budi', { branch: 'Tabanan', studioName: 'Lumen Photo' });
  const [branchName, monthName, dateName, sessionName] = chain(tabanan.folderId);
  assert.equal(branchName, 'Tabanan');
  assert.equal(monthName, month);
  assert.match(dateName, /^\d{1,2} - [A-Z]{3}$/);
  assert.match(sessionName, /^LUMEN PHOTO - \d{2}\.\d{2} \(budi\)$/); // the studio's own name (white-label)
  assert.equal(folders.find((f) => f.name === 'Tabanan').parent, 'ROOT');

  // "abiansemal" already exists in Drive (different case): reused, not duplicated
  const abiansemal = await createCustomerFolder('', { branch: 'Abiansemal' });
  assert.equal(chain(abiansemal.folderId)[0], 'abiansemal');
  assert.equal(folders.filter((f) => f.name.toLowerCase() === 'abiansemal').length, 1);

  // no branch set: old layout, month directly under the root
  const legacy = await createCustomerFolder('rina');
  assert.equal(chain(legacy.folderId)[0], month);
  assert.equal(folders.find((f) => f.id === legacy.folderId).name.endsWith('(rina)'), true);
});

test('queued retry creates the Drive folder for the branch recorded on the session', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'branch-queue-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const queueDir = path.join(root, 'queue');
  const archiveDir = path.join(root, 'archive');
  fs.mkdirSync(path.join(queueDir, 'KIOSK-1'), { recursive: true });
  fs.mkdirSync(archiveDir);
  fs.writeFileSync(path.join(queueDir, 'KIOSK-1', 'a.jpg'), 'x');
  fs.writeFileSync(path.join(queueDir, 'KIOSK-1', 'session_info.json'), JSON.stringify({
    id: 'KIOSK-1', customerName: 'budi', branch: 'Tabanan', date: '2026-11-28', files: ['a.jpg'], status: 'queued',
  }));
  const calls = [];
  const upload = createQueueUploader({
    queueDir, archiveDir, updateSession() {},
    createFolder: async (...args) => { calls.push(args); return { folderId: 'd', folderName: 'IGNOS STUDIO', webViewLink: 'l' }; },
    uploadFiles: async (files, _id, progress) => { for (const f of files) await progress(0, 0, path.basename(f), 'done'); },
  });
  await upload('KIOSK-1');
  assert.deepEqual(calls, [['budi', { branch: 'Tabanan' }]]);
});

test('review link: a web link (https added when missing), per branch over the studio link', async () => {
  const { normalizeReviewUrl } = await import('../backend/branch.js');
  assert.equal(normalizeReviewUrl(''), '');
  assert.equal(normalizeReviewUrl('  https://maps.app.goo.gl/AbC123 '), 'https://maps.app.goo.gl/AbC123');
  assert.equal(normalizeReviewUrl('google.com/maps/place/Studio+X'), 'https://google.com/maps/place/Studio+X');
  assert.throws(() => normalizeReviewUrl('javascript:alert(1)'), /alamat web/);
  assert.throws(() => normalizeReviewUrl('bukan link'), /tidak valid|alamat web/);
  assert.throws(() => normalizeReviewUrl(`https://x.com/${'a'.repeat(700)}`), /terlalu panjang/);

  // An older admin page sends no reviewUrl: the saved link stays.
  const data = { version: 1, branches: [{ id: 'tabanan', name: 'Tabanan', addressLine1: '', addressLine2: '', phone: '', instagram: '', reviewUrl: 'https://maps.app.goo.gl/T' }] };
  assert.equal(updateBranch(data, 'tabanan', { name: 'Tabanan' }).branch.reviewUrl, 'https://maps.app.goo.gl/T');
  assert.equal(updateBranch(data, 'tabanan', { name: 'Tabanan', reviewUrl: '' }).branch.reviewUrl, '');

  const studio = { ...BRANDING, reviewUrl: 'https://maps.app.goo.gl/STUDIO' };
  assert.equal(applyBranchToBranding(studio, data.branches[0]).reviewUrl, 'https://maps.app.goo.gl/T');
  assert.equal(applyBranchToBranding(studio, { ...data.branches[0], reviewUrl: '' }).reviewUrl, 'https://maps.app.goo.gl/STUDIO');
});
