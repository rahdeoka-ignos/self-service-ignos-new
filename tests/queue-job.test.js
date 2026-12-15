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
