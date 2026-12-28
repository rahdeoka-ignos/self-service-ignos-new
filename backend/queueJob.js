// Sesi yang masih di antrean diunggah satu per satu di latar belakang, dengan dua cara:
//   - manual:   "Unggah Antrean ke Drive" (Admin → Pesan Softcopy), semua sesi, langsung.
//   - otomatis: tick() tiap menit mencoba lagi sesi yang tertinggal. Mengalah pada sesi customer
//     yang sedang disimpan atau diunggah, dan jedanya makin panjang kalau terus gagal.
// Halaman admin membaca perkembangannya dari status(), karena beberapa sesi dengan ratusan foto
// bisa makan waktu lama.

const MINUTE = 60_000;
export const AUTO_EVERY_MS = MINUTE;
// Gangguan yang mengenai semua sesi: unggah otomatis berhenti dulu selama ini.
const PAUSE = { offline: 5 * MINUTE, busy: 15 * MINUTE, login: 60 * MINUTE, quota: 60 * MINUTE };
// Gangguan satu sesi saja (misalnya file fotonya hilang): 15 menit, 30, 60, ... lalu berhenti.
const SESSION_RETRY_MS = 15 * MINUTE;
export const AUTO_TRIES_PER_SESSION = 5;

/** { kind, reason }: alasan gagal yang bisa ditindaklanjuti staf, dari error Google atau jaringan. */
function explain(error) {
  const raw = String(error?.failures?.[0]?.error || (typeof error === "string" ? error : error?.message) || "").trim();
  const is = (pattern, reason) => pattern.test(raw) || raw === reason;
  const known = [
    ["quota", /storage ?quota|quota.*exceeded.*storage/i, "Penyimpanan Google Drive penuh."],
    ["login", /invalid_grant|invalid_client|unauthorized|invalid credentials|token.*(expired|revoked)/i, "Login Google Drive perlu diulang."],
    ["offline", /ENOTFOUND|EAI_AGAIN|ECONNRESET|ECONNREFUSED|ETIMEDOUT|ENETUNREACH|EPIPE|socket hang up|network|timeout/i, "Internet terputus saat mengunggah."],
    ["busy", /rate ?limit|too many requests/i, "Google Drive sedang sibuk. Coba lagi beberapa menit lagi."],
    ["session", /insufficient permissions for the specified parent/i, "Folder sesi ini ada di akun Google Drive yang lama."],
    ["session", /^File not found/i, "Folder Google Drive untuk sesi ini sudah tidak ada."],
    ["session", /File lokal tidak ditemukan/i, "Ada file foto yang sudah tidak ada di komputer ini."],
  ].find(([, pattern, reason]) => is(pattern, reason));
  return known ? { kind: known[0], reason: known[2] } : { kind: "session", reason: raw || "Penyebabnya tidak diketahui." };
}

export const uploadErrorReason = (error) => explain(error).reason;

/**
 * @param {object} o
 * @param {() => string[]} o.listFolders folder di antrean
 * @param {(folder: string, onProgress: Function) => Promise<object>} o.uploadSession
 * @param {(folder: string) => boolean} [o.isPreparing] sesi yang masih disimpan oleh kiosk
 * @param {() => boolean} [o.customerBusy] ada sesi customer yang sedang disimpan atau diunggah
 * @param {(folder: string) => boolean} [o.autoAllowed] sesi yang boleh dicoba otomatis
 * @param {() => boolean} [o.driveReady] Google Drive sudah disambungkan
 * @param {(result: object, info: { auto: boolean }) => void} [o.onUploaded]
 */
export function createQueueJob({
  listFolders, uploadSession, isPreparing = () => false, customerBusy = () => false, autoAllowed = () => true,
  driveReady = () => true, onUploaded = () => {}, now = () => Date.now(), sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
}) {
  const empty = { running: false, auto: false, total: 0, done: 0, current: null, results: [], startedAt: null, finishedAt: null };
  let job = { ...empty };
  let folders = [];
  let finished = Promise.resolve();
  let pausedUntil = 0;
  let pausedKind = null;
  let driveFull = false;
  const tries = new Map(); // folder → { count, nextAt }

  const iso = (ms) => new Date(ms).toISOString();

  function noteFailure(folder, kind) {
    if (PAUSE[kind]) { pausedUntil = now() + PAUSE[kind]; pausedKind = kind; return; }
    const count = (tries.get(folder)?.count || 0) + 1;
    tries.set(folder, { count, nextAt: now() + SESSION_RETRY_MS * 2 ** (count - 1) });
  }

  async function run() {
    while (folders.length) {
      // Otomatis: customer yang baru selesai foto didahulukan; sisanya menunggu giliran berikutnya.
      if (job.auto && customerBusy()) break;
      const folder = folders.shift();
      job.current = { folder, uploaded: 0, total: 0 };
      try {
        if (isPreparing(folder)) throw new Error("Sesi masih disiapkan oleh kiosk. Coba lagi setelah selesai.");
        const result = await uploadSession(folder, async (uploaded, total) => {
          job.current = { folder, uploaded, total };
          while (job.auto && customerBusy()) await sleep(2000);
        });
        job.results.push({ folder, success: true });
        tries.delete(folder);
        pausedUntil = 0;
        onUploaded(result, { auto: job.auto });
      } catch (err) {
        const { kind, reason } = explain(err);
        console.error(`[GDrive] Antrean ${folder} belum terunggah: ${reason} (${err?.message})`);
        job.results.push({ folder, success: false, error: reason });
        noteFailure(folder, kind);
        if (job.auto && PAUSE[kind]) { job.done++; break; } // sesi lain akan gagal dengan alasan yang sama
      }
      job.done++;
    }
    folders = [];
    Object.assign(job, { current: null, running: false, finishedAt: iso(now()) });
  }

  function resume() { pausedUntil = 0; tries.clear(); }

  function begin(list, auto) {
    folders = [...list];
    job = { ...empty, running: true, auto, total: folders.length, results: [], startedAt: iso(now()) };
    finished = run();
    return { started: true, done: finished };
  }

  return {
    status: () => ({ ...job, autoPausedUntil: pausedUntil > now() ? iso(pausedUntil) : null, autoPausedKind: pausedUntil > now() ? pausedKind : null }),
    /** Mulai mengunggah semua antrean, atau satu folder. Yang sedang berjalan tidak dimulai dua kali. */
    start(folderName) {
      const wanted = folderName ? [folderName] : listFolders();
      if (job.running) {
        if (!job.auto) return { started: false, done: finished };
        // Staf menekan tombol saat unggah otomatis berjalan: lanjutkan tanpa mengalah, dengan semua sesi.
        const extra = wanted.filter((f) => f !== job.current?.folder && !folders.includes(f));
        job.results = job.results.filter((r) => !extra.includes(r.folder));
        folders.push(...extra);
        Object.assign(job, { auto: false, done: job.results.length, total: job.results.length + folders.length + (job.current ? 1 : 0) });
        return { started: true, done: finished };
      }
      if (!wanted.length) {
        job = { ...empty };
        return { started: false, done: finished };
      }
      return begin(wanted, false);
    },
    /** Google Drive baru disambungkan lagi: jangan menunggu jeda dari kegagalan sebelumnya. */
    resume,
    /** Sisa ruang Drive menurut Google ("ok" | "low" | "full"): begitu yang penuh longgar lagi, tidak perlu menunggu jeda satu jam. */
    driveSpace(level) {
      if (!level) return;
      if (driveFull && level !== "full" && pausedKind === "quota") resume();
      driveFull = level === "full";
    },
    /** Dipanggil berkala: coba lagi sesi yang tertinggal kalau sudah waktunya. */
    tick() {
      if (job.running || pausedUntil > now() || customerBusy() || !driveReady()) return { started: false, done: finished };
      const due = listFolders().filter((folder) => {
        const { count = 0, nextAt = 0 } = tries.get(folder) || {};
        return count < AUTO_TRIES_PER_SESSION && nextAt <= now() && !isPreparing(folder) && autoAllowed(folder);
      });
      return due.length ? begin(due, true) : { started: false, done: finished };
    },
  };
}
