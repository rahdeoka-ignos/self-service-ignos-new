// "Kirim ke booth": the cashier computer (the print hub) imports a customer's photos (camera, card
// reader, or files edited in Lightroom) and sends them over the LAN to one booth, whose gallery
// they replace there. Staff no longer walk to the booth.
//
// Hub → booth, with the same shared token the booths use for printing:
//   POST /api/print-hub/photos/begin                  { count, totalBytes, clearExisting, force, from, customerName }
//   PUT  /api/print-hub/photos/<batch>/<index>        one photo, raw body, header x-photo-name
//   POST /api/print-hub/photos/<batch>/commit         booth checks every photo and swaps its gallery
//   POST /api/print-hub/photos/<batch>/abort          (best effort, after a failure)
// One photo per request keeps memory flat and lets the cashier see "12/40 terkirim".
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { HUB_TOKEN_HEADER } from "./printHub.js";
import { cleanCustomerName } from "./sessionCustomer.js";
import { cleanBooking } from "./webBooking.js";

export const MAX_PHOTOS = 500;
export const MAX_PHOTO_BYTES = 100 * 1024 * 1024;
const BATCH_TTL_MS = 15 * 60_000;
const PHOTO_EXT = /\.(jpe?g|png|webp)$/i;
/** A customer screen away from Home this recently counts as "in use". */
export const SCREEN_FRESH_MS = 2 * 60_000;

/** First version whose booths take photos from the hub. */
export const PHOTO_SEND_MIN_VERSION = "1.0.14";

/** true when version a ≥ b ("1.0.14" style; missing parts count as 0). */
export function versionAtLeast(a, b) {
  const pa = String(a || "").split(/[.+-]/).map((x) => Number.parseInt(x, 10) || 0);
  const pb = String(b || "").split(/[.+-]/).map((x) => Number.parseInt(x, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length, 3); i++) {
    if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0);
  }
  return true;
}

/**
 * Whether a booth (registry entry) can take photos from the hub. Booths from 1.0.15 report their
 * version; a 1.0.14 booth does not, but it is the first to report its server `port`.
 */
export function boothCanReceive(booth) {
  if (booth?.appVersion) return versionAtLeast(booth.appVersion, PHOTO_SEND_MIN_VERSION);
  return Number(booth?.port) > 0;
}

const fail = (status, message, extra = {}) => Object.assign(new Error(message), { status, ...extra });

/** "http://<booth ip>:<port>" from a booth registry entry; null when the hub never saw its address. */
export function boothUrl(booth) {
  let ip = String(booth?.ip || "").trim();
  if (!ip) return null;
  if (ip.startsWith("::ffff:")) ip = ip.slice(7);
  if (ip === "::1") ip = "127.0.0.1";
  const port = Number(booth?.port) > 0 && Number(booth.port) < 65536 ? Number(booth.port) : 5000;
  if (ip.includes(":")) ip = `[${ip.replace(/^\[|\]$/g, "")}]`;
  return `http://${ip}:${port}`;
}

/** Human label of a customer screen path, for "Booth 2 sedang dipakai (Pilih template)". */
export function screenLabel(pathname) {
  const p = String(pathname || "");
  if (p === "/" || p === "") return "Beranda";
  const known = [
    [/^\/people-count/, "Jumlah orang"], [/^\/templates/, "Pilih template"], [/^\/arrange-photos/, "Susun foto"],
    [/^\/add-ons|^\/keychain|^\/id-card|^\/idcard|^\/bingkai|^\/flower|^\/cetak|^\/cermin|^\/boneka|^\/puzzle|^\/photo-calender/, "Add-on"],
    [/^\/bonus/, "Bonus"], [/^\/story-question/, "Pertanyaan story"], [/^\/softcopy-send/, "Kirim softcopy"],
    [/^\/complete/, "Selesai"], [/^\/loyalty/, "Loyalti"], [/^\/pasfoto/, "Pas foto"],
  ];
  return known.find(([re]) => re.test(p))?.[1] || "Sesi pelanggan";
}

/**
 * Booth side: what the customer screen last reported. `busy` when it is in a session (not Home)
 * and reported recently; an old report means the screen is closed or stuck, so it does not block.
 */
export function createScreenPresence({ now = () => Date.now(), freshMs = SCREEN_FRESH_MS } = {}) {
  let last = null;
  return {
    report(pathname) {
      const p = String(pathname || "/").slice(0, 120);
      if (!p.startsWith("/") || p.startsWith("/admin")) return;
      last = { path: p, at: now() };
    },
    state() {
      if (!last) return { busy: false, screen: null, agoSec: null };
      const ago = now() - last.at;
      const busy = last.path !== "/" && ago < freshMs;
      return { busy, screen: screenLabel(last.path), path: last.path, agoSec: Math.round(ago / 1000) };
    },
  };
}

/**
 * Booth side: photos arriving from the hub, one batch at a time, in `dir/<batchId>/`. `commit`
 * hands the complete list to the caller, which checks and publishes them like a manual upload.
 */
export function createPhotoInbox({ dir, now = () => Date.now(), ttlMs = BATCH_TTL_MS }) {
  const batches = new Map();
  const drop = (id) => {
    const b = batches.get(id);
    batches.delete(id);
    if (b) fs.rmSync(b.dir, { recursive: true, force: true });
  };
  const sweep = () => { for (const [id, b] of batches) if (now() - b.touchedAt > ttlMs) drop(id); };
  // Leftovers of a restart mid-transfer are never committed.
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
  const get = (id) => {
    sweep();
    const b = batches.get(String(id));
    if (!b) throw fail(404, "Kiriman foto sudah kedaluwarsa. Kirim ulang dari kasir.");
    b.touchedAt = now();
    return b;
  };
  return {
    get pending() { sweep(); return batches.size; },
    begin({ count, totalBytes, clearExisting = true, from = "", customerName = "", booking = null } = {}) {
      sweep();
      const n = Number(count);
      if (!Number.isInteger(n) || n < 1 || n > MAX_PHOTOS) throw fail(400, `Jumlah foto harus 1–${MAX_PHOTOS}.`);
      // One transfer at a time: a second cashier send would otherwise mix two customers' photos.
      if (batches.size) throw fail(409, "Booth ini sedang menerima kiriman foto lain. Tunggu sebentar.", { receiving: true });
      const id = crypto.randomUUID();
      const batchDir = path.join(dir, id);
      fs.mkdirSync(batchDir, { recursive: true });
      batches.set(id, { id, dir: batchDir, count: n, totalBytes: Number(totalBytes) || null, clearExisting: clearExisting !== false,
        from: String(from || "").slice(0, 60), customerName: cleanCustomerName(customerName), booking: cleanBooking(booking), files: new Map(), touchedAt: now() });
      return { batchId: id };
    },
    async put(id, index, name, stream, length) {
      const b = get(id);
      const i = Number(index);
      if (!Number.isInteger(i) || i < 0 || i >= b.count) throw fail(400, "Nomor foto tidak sesuai kiriman.");
      const clean = path.basename(String(name || ""));
      if (!PHOTO_EXT.test(clean)) throw fail(400, `Format foto tidak didukung: ${clean || "tanpa nama"}.`);
      if (Number(length) > MAX_PHOTO_BYTES) throw fail(413, "Foto terlalu besar (maks 100 MB).");
      const target = path.join(b.dir, `${String(i).padStart(4, "0")}${path.extname(clean).toLowerCase()}`);
      const tmp = `${target}.part`;
      let size = 0;
      await new Promise((resolve, reject) => {
        const out = fs.createWriteStream(tmp);
        let done = false;
        const stop = (err) => { if (done) return; done = true; out.destroy(); reject(err); };
        stream.on("data", (chunk) => {
          size += chunk.length;
          if (size > MAX_PHOTO_BYTES) { stream.unpipe?.(out); stop(fail(413, "Foto terlalu besar (maks 100 MB).")); }
        });
        stream.on("error", () => stop(fail(400, "Kiriman foto terputus.")));
        stream.on("aborted", () => stop(fail(400, "Kiriman foto terputus.")));
        out.on("error", stop);
        out.on("finish", () => { if (!done) { done = true; resolve(); } });
        stream.pipe(out);
      }).catch((err) => { fs.rmSync(tmp, { force: true }); throw err; });
      if (!size || (Number(length) > 0 && size !== Number(length))) {
        fs.rmSync(tmp, { force: true });
        throw fail(400, `Foto ${clean} belum lengkap terkirim.`);
      }
      fs.renameSync(tmp, target);
      b.files.set(i, { path: target, originalname: clean, size });
      return { received: b.files.size, count: b.count };
    },
    /** The batch's photos in order; the caller publishes them and then calls `finish`. */
    commit(id) {
      const b = get(id);
      if (b.files.size !== b.count) throw fail(400, `Baru ${b.files.size} dari ${b.count} foto yang sampai. Kirim ulang.`);
      const files = [...b.files.entries()].sort((x, y) => x[0] - y[0]).map(([, f]) => f);
      return { files, clearExisting: b.clearExisting, from: b.from, customerName: b.customerName, booking: b.booking, finish: () => drop(b.id) };
    },
    abort(id) { drop(String(id)); },
  };
}

/**
 * Hub side: send photos to a booth. `files` = [{ path, name }]. Resolves to the booth's answer
 * ({ count, message }). A booth with a customer in a session answers 409 { busy, screen }: the
 * error carries them, so the cashier can choose to send anyway (`force`).
 */
export async function sendPhotosToBooth({ url, token, files, clearExisting = true, force = false, from = "", customerName = "", booking = null, onProgress = () => {},
  fetchImpl = fetch, timeoutMs = 120_000 }) {
  if (!url) throw fail(400, "Alamat booth belum diketahui. Tunggu booth melapor ke pusat (±30 detik) lalu coba lagi.");
  if (!files?.length) throw fail(400, "Tidak ada foto untuk dikirim.");
  const call = async (route, init = {}) => {
    let res;
    try {
      res = await fetchImpl(`${url}/api/print-hub/photos/${route}`, {
        ...init,
        headers: { ...(init.headers || {}), [HUB_TOKEN_HEADER]: token },
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err) {
      throw fail(502, `Booth (${url}) tidak bisa dihubungi: ${err.cause?.code || err.name || err.message}. Pastikan booth menyala dan satu jaringan.`);
    }
    const body = await res.json().catch(() => ({}));
    if (!res.ok || body.success === false) {
      if (res.status === 404 && !body.error) throw fail(502, "Booth belum mendukung kiriman foto. Perbarui aplikasi booth ke versi terbaru.");
      // An old booth guards the route with its admin PIN ("Sesi admin berakhir…"), not the hub token.
      if (res.status === 401 && !/token/i.test(body.error || "")) {
        throw fail(502, `Booth belum memakai versi terbaru Pocip (perlu ${PHOTO_SEND_MIN_VERSION} atau lebih baru). Perbarui aplikasi di booth itu.`, { outdated: true });
      }
      throw fail(res.status === 409 ? 409 : 502, body.error || `Booth menolak kiriman (HTTP ${res.status}).`, { busy: body.busy === true, screen: body.screen || null });
    }
    return body;
  };
  const sizes = files.map((f) => fs.statSync(f.path).size);
  const json = (body) => ({ method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const { batchId } = await call("begin", json({ count: files.length, totalBytes: sizes.reduce((a, b) => a + b, 0), clearExisting, force, from, customerName, ...(booking ? { booking } : {}) }));
  try {
    for (let i = 0; i < files.length; i++) {
      await call(`${batchId}/${i}`, {
        method: "PUT",
        headers: { "Content-Type": "application/octet-stream", "Content-Length": String(sizes[i]), "x-photo-name": encodeURIComponent(files[i].name) },
        body: fs.createReadStream(files[i].path),
        duplex: "half",
      });
      onProgress(i + 1, files.length);
    }
    return await call(`${batchId}/commit`, { method: "POST" });
  } catch (err) {
    call(`${batchId}/abort`, { method: "POST" }).catch(() => {});
    throw err;
  }
}
