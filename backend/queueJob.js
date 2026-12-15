// "Unggah Antrean ke Drive" (Admin → Pesan Softcopy): sesi yang masih di antrean diunggah satu per
// satu di latar belakang. Halaman admin langsung mendapat jawaban dan membaca perkembangannya dari
// status(), karena beberapa sesi dengan ratusan foto bisa makan waktu lama.

/** Alasan gagal dalam bahasa yang bisa ditindaklanjuti staf, dari error Google atau jaringan. */
export function uploadErrorReason(error) {
  const raw = String(error?.failures?.[0]?.error || (typeof error === "string" ? error : error?.message) || "").trim();
  if (/storage ?quota|quota.*exceeded.*storage/i.test(raw)) return "Penyimpanan Google Drive penuh.";
  if (/invalid_grant|invalid_client|unauthorized|invalid credentials|token.*(expired|revoked)/i.test(raw)) return "Login Google Drive perlu diulang.";
  if (/ENOTFOUND|EAI_AGAIN|ECONNRESET|ECONNREFUSED|ETIMEDOUT|ENETUNREACH|EPIPE|socket hang up|network|timeout/i.test(raw)) return "Internet terputus saat mengunggah.";
  if (/rate ?limit|too many requests/i.test(raw)) return "Google Drive sedang sibuk. Coba lagi beberapa menit lagi.";
  if (/^File not found/i.test(raw)) return "Folder Google Drive untuk sesi ini sudah tidak ada.";
  if (/File lokal tidak ditemukan/i.test(raw)) return "Ada file foto yang sudah tidak ada di komputer ini.";
  return raw || "Penyebabnya tidak diketahui.";
}

/**
 * @param {object} o
 * @param {() => string[]} o.listFolders folder di antrean
 * @param {(folder: string, onProgress: Function) => Promise<object>} o.uploadSession
 * @param {(folder: string) => boolean} [o.isPreparing] sesi yang masih disimpan oleh kiosk
 * @param {(result: object) => void} [o.onUploaded]
 */
export function createQueueJob({ listFolders, uploadSession, isPreparing = () => false, onUploaded = () => {}, now = () => new Date() }) {
  let job = { running: false, total: 0, done: 0, current: null, results: [], startedAt: null, finishedAt: null };

  async function run(folders) {
    for (const folder of folders) {
      job.current = { folder, uploaded: 0, total: 0 };
      try {
        if (isPreparing(folder)) throw new Error("Sesi masih disiapkan oleh kiosk. Coba lagi setelah selesai.");
        const result = await uploadSession(folder, (uploaded, total) => { job.current = { folder, uploaded, total }; });
        job.results.push({ folder, success: true });
        onUploaded(result);
      } catch (err) {
        const reason = uploadErrorReason(err);
        console.error(`[GDrive] Antrean ${folder} belum terunggah: ${reason} (${err?.message})`);
        job.results.push({ folder, success: false, error: reason });
      }
      job.done++;
    }
    job.current = null;
    job.running = false;
    job.finishedAt = now().toISOString();
  }

  return {
    status: () => job,
    /** Mulai mengunggah semua antrean, atau satu folder. Yang sedang berjalan tidak dimulai dua kali. */
    start(folderName) {
      if (job.running) return { started: false, done: Promise.resolve() };
      const folders = folderName ? [folderName] : listFolders();
      job = { running: folders.length > 0, total: folders.length, done: 0, current: null, results: [], startedAt: now().toISOString(), finishedAt: null };
      return { started: folders.length > 0, done: folders.length ? run(folders) : Promise.resolve() };
    },
  };
}
