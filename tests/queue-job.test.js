// "Unggah Antrean ke Drive": berjalan di latar belakang, dengan perkembangan dan alasan gagal.
import test from "node:test";
import assert from "node:assert/strict";
import { createQueueJob, uploadErrorReason } from "../backend/queueJob.js";

const gate = () => { let open; const wait = new Promise((r) => { open = r; }); return { wait, open }; };

test("the queue uploads one by one in the background and reports progress", async () => {
  const gates = { a: gate(), b: gate() }, order = [], uploaded = [];
  const job = createQueueJob({
    listFolders: () => ["a", "b"], onUploaded: (r) => uploaded.push(r.id),
    uploadSession: async (folder, onProgress) => {
      order.push(folder);
      onProgress(3, 10, "x.jpg", "done");
      await gates[folder].wait;
      return { id: folder };
    },
  });
  const { started, done } = job.start();
  assert.equal(started, true); // answered at once, nothing uploaded yet
  assert.deepEqual(job.status().current, { folder: "a", uploaded: 3, total: 10 });
  assert.equal(job.start().started, false); // a second click does not start it again
  assert.deepEqual(order, ["a"]);
  gates.a.open(); gates.b.open();
  await done;
  assert.deepEqual(order, ["a", "b"]);
  assert.deepEqual(uploaded, ["a", "b"]);
  const { running, done: finished, total, current, finishedAt } = job.status();
  assert.deepEqual({ running, finished, total, current }, { running: false, finished: 2, total: 2, current: null });
  assert.ok(finishedAt);
});

test("one failed session does not stop the others, and says why", async (t) => {
  t.mock.method(console, "error", () => {});
  const job = createQueueJob({
    listFolders: () => ["a", "b", "c"], isPreparing: (f) => f === "c",
    uploadSession: async (folder) => {
      if (folder === "a") throw Object.assign(new Error("2 file gagal diunggah."), { failures: [{ name: "x.jpg", error: "The user's Drive storage quota has been exceeded." }] });
      return {};
    },
  });
  await job.start().done;
  assert.deepEqual(job.status().results, [
    { folder: "a", success: false, error: "Penyimpanan Google Drive penuh." },
    { folder: "b", success: true },
    { folder: "c", success: false, error: "Sesi masih disiapkan oleh kiosk. Coba lagi setelah selesai." },
  ]);
  await job.start("b").done;
  assert.deepEqual(job.status().results, [{ folder: "b", success: true }]);
});

test("an empty queue starts nothing", () => {
  const job = createQueueJob({ listFolders: () => [], uploadSession: () => assert.fail("nothing to upload") });
  assert.equal(job.start().started, false);
  assert.equal(job.status().running, false);
});

test("reasons are readable and stay the same when read again", () => {
  for (const [raw, reason] of [
    ["invalid_grant", "Login Google Drive perlu diulang."],
    ["getaddrinfo ENOTFOUND www.googleapis.com", "Internet terputus saat mengunggah."],
    ["File not found: 1abc.", "Folder Google Drive untuk sesi ini sudah tidak ada."],
    ["File lokal tidak ditemukan", "Ada file foto yang sudah tidak ada di komputer ini."],
    ["User Rate Limit Exceeded", "Google Drive sedang sibuk. Coba lagi beberapa menit lagi."],
    ["", "Penyebabnya tidak diketahui."],
  ]) {
    assert.equal(uploadErrorReason(new Error(raw)), reason);
    assert.equal(uploadErrorReason(reason), reason);
  }
});

// ── Unggah otomatis ──
const MIN = 60_000;
function auto(t, over = {}) {
  t.mock.method(console, "error", () => {});
  const s = { time: 0, queue: ["a", "b"], tried: [], busy: false, ready: true, fail: {}, uploaded: [] };
  const job = createQueueJob({
    now: () => s.time, sleep: () => new Promise((r) => setImmediate(r)),
    listFolders: () => [...s.queue], customerBusy: () => s.busy, driveReady: () => s.ready,
    onUploaded: (r, info) => s.uploaded.push([r.id, info.auto]),
    uploadSession: async (folder, onProgress) => {
      s.tried.push(folder);
      if (s.fail[folder]) throw new Error(s.fail[folder]);
      await onProgress(1, 1, "x.jpg", "done");
      s.queue = s.queue.filter((f) => f !== folder);
      return { id: folder };
    }, ...over,
  });
  return { s, job };
}

test("sessions left behind are uploaded without anyone pressing the button", async (t) => {
  const { s, job } = auto(t);
  const { started, done } = job.tick();
  assert.equal(started, true);
  await done;
  assert.deepEqual(s.uploaded, [["a", true], ["b", true]]); // marked automatic: never becomes "sesi terakhir"
  assert.equal(job.tick().started, false);
});

test("offline or a full Drive pauses all automatic tries, and the button still works", async (t) => {
  const { s, job } = auto(t);
  s.fail = { a: "getaddrinfo ENOTFOUND www.googleapis.com" };
  await job.tick().done;
  assert.deepEqual(s.tried, ["a"]); // b would fail the same way
  assert.equal(job.status().autoPausedUntil, new Date(5 * MIN).toISOString());
  s.time = 4 * MIN;
  assert.equal(job.tick().started, false);
  s.time = 5 * MIN;
  s.fail = { a: "The user's Drive storage quota has been exceeded." };
  await job.tick().done;
  s.time = 60 * MIN;
  assert.equal(job.tick().started, false);
  s.fail = {};
  await job.start().done;
  assert.deepEqual(s.queue, []);
  assert.equal(job.status().autoPausedUntil, null);
});

test("signing in to Drive again ends the pause", async (t) => {
  const { s, job } = auto(t);
  s.fail = { a: "invalid_grant" };
  await job.tick().done;
  assert.equal(job.tick().started, false);
  s.fail = {};
  job.resume();
  await job.tick().done;
  assert.deepEqual(s.queue, []);
});

test("one broken session does not hold up the others and is not tried forever", async (t) => {
  const { s, job } = auto(t);
  s.fail = { a: "File lokal tidak ditemukan" };
  await job.tick().done;
  assert.deepEqual(s.queue, ["a"]);
  assert.equal(job.tick().started, false);
  for (let m = 1; m <= 24 * 60; m++) { s.time = m * MIN; await job.tick().done; }
  assert.equal(s.tried.filter((f) => f === "a").length, 5);
  assert.equal(job.start().started, true); // staff can always try again
});

test("automatic uploads wait for a customer, do nothing without Drive, and skip sessions that are not ready", async (t) => {
  const { s, job } = auto(t, { autoAllowed: (f) => f !== "b" });
  s.busy = true;
  assert.equal(job.tick().started, false);
  s.busy = false; s.ready = false;
  assert.equal(job.tick().started, false);
  s.ready = true;
  await job.tick().done;
  assert.deepEqual(s.tried, ["a"]);
});

test("a customer who finishes during an automatic upload goes first; the button takes it over", async (t) => {
  let files = 0;
  const { s, job } = auto(t, { uploadSession: async (folder, onProgress) => {
    for (let i = 1; i <= 3; i++) { files++; await onProgress(i, 3, "x.jpg", "done"); }
    s.queue = s.queue.filter((f) => f !== folder);
    return { id: folder };
  } });
  t.after(() => { s.busy = false; }); // a failed check must not leave the upload waiting
  const tickWhileFree = () => { s.busy = false; const r = job.tick(); s.busy = true; return r; };
  const { done } = tickWhileFree();
  for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
  assert.equal(files, 2); // the photo already under way finishes, the third waits
  assert.equal(job.start().started, true); // "Unggah Antrean": no longer waits
  assert.equal(job.status().total, 2);
  assert.equal(job.start().started, false);
  await done;
  assert.equal(files, 6);
  assert.deepEqual(s.uploaded, [["a", false], ["b", false]]);
  assert.equal(job.status().done, 2);
});
