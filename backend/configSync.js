// "Pengaturan cloud": the same Harga & Paket, Identitas Studio, Tema & Alur Kiosk, Cabang and
// Alur Softcopy on every kiosk of the studio, kept on the owner's server (ignos-notify,
// /api/v1/config). Two-way: a change made in any kiosk admin is pushed, a change made elsewhere
// (another kiosk, or the owner panel) is pulled. When both changed since the last sync, the
// later change wins. A computer that never synced takes the server's version first, so a new
// booth never overwrites the studio's settings with its defaults.
//
// State per setting in data/config-sync.json: the server version this computer last matched and
// a hash of the local data at that moment (to notice local edits).
import crypto from "crypto";
import fs from "fs";
import os from "os";
import { writeJsonAtomic } from "./safety.js";
import { webBookingLink } from "./webBooking.js";

export const CONFIG_KEYS = ["pricing", "branding", "kiosk_theme", "branches", "softcopy_flow"];
export const SYNC_EVERY_MS = 60_000;
/** A doc's write() returns this when it acted on a request in the data (a preset picked in the owner panel): the result goes back to the server. */
export const RESOLVED = "resolved";
const TOKEN_HEADER = "X-Pocip-Token";
const BOOTH_HEADER = "X-Pocip-Booth";
/** Tells the panel which computer asks and which settings it has in use (Sinkron kiosk). Encoded: a header takes no "é" or emoji. */
export const boothHeader = ({ host, name, versions }) => encodeURIComponent(JSON.stringify({ host: String(host).slice(0, 64), name: String(name || host).slice(0, 40), versions }).toWellFormed());
const LOGO_RE = /^\/img\/branding\/(logo-[0-9A-Za-z_-]{1,40}\.(?:png|jpe?g|webp|gif|svg))$/;

const sortKeys = (v) => Array.isArray(v) ? v.map(sortKeys)
  : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sortKeys(v[k])])) : v;
export const hashOf = (data) => crypto.createHash("sha256").update(JSON.stringify(sortKeys(data ?? null))).digest("hex").slice(0, 24);

/** Logo files a branding document points to (/img/branding/<name>). */
export function logoNames(branding) {
  return [branding?.logoUrl, branding?.logoDarkUrl].map((u) => typeof u === "string" && u.match(LOGO_RE)?.[1]).filter(Boolean);
}

/**
 * What to do with one setting: "push" (send local), "pull" (take server's), "merge" (both changed
 * since the last sync) or "none".
 * local: {hash, mtime}; state: {version, hash, base?} | undefined; server: {version, updatedAt} | undefined.
 */
export function decide({ local, state, server }) {
  if (!server) return "push"; // the studio has none yet: this computer's becomes the first
  if (!state) return local.hash === hashOf(server.data) ? "adopt" : "pull"; // first sync here: server wins
  const localChanged = local.hash !== state.hash;
  const serverChanged = server.version !== state.version;
  if (!localChanged && !serverChanged) return "none";
  if (!localChanged) return "pull";
  if (!serverChanged) return "push";
  if (state.base !== undefined) return "merge";
  return local.mtime > Date.parse(server.updatedAt || 0) ? "push" : "pull"; // no common base: the later one wins
}

const same = (a, b) => hashOf(a) === hashOf(b);
const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const byId = (list) => list.every((x) => isObj(x) && (typeof x.id === "string" || typeof x.id === "number"));

/**
 * Three-way merge of a setting changed here (local) and elsewhere (server) since `base`: changes to
 * different fields are both kept; a field changed on both sides takes `preferLocal`'s side. Lists
 * of items with an id (keychains, add-ons, branches) merge per item.
 */
export function mergeSettings(base, local, server, preferLocal) {
  if (same(local, server)) return local;
  if (same(local, base)) return server;
  if (same(server, base)) return local;
  if (isObj(local) && isObj(server)) {
    const b = isObj(base) ? base : {};
    const out = {};
    for (const key of new Set([...Object.keys(server), ...Object.keys(local)])) {
      const inL = key in local, inS = key in server, inB = key in b;
      if (inL && inS) out[key] = mergeSettings(b[key], local[key], server[key], preferLocal);
      else if (inL && !(inB && same(local[key], b[key]))) out[key] = local[key]; // added here, or kept while removed there after changing
      else if (inS && !(inB && same(server[key], b[key]))) out[key] = server[key];
    }
    return out;
  }
  if (Array.isArray(local) && Array.isArray(server) && byId(local) && byId(server)) {
    const b = Array.isArray(base) && byId(base) ? base : [];
    const find = (list, id) => list.find((x) => String(x.id) === String(id));
    const ids = [...server.map((x) => x.id), ...local.map((x) => x.id).filter((id) => !find(server, id))];
    const out = [];
    for (const id of ids) {
      const l = find(local, id), sv = find(server, id), bb = find(b, id);
      if (l && sv) out.push(mergeSettings(bb, l, sv, preferLocal));
      else if (l && !(bb && same(l, bb))) out.push(l); // added here (or changed here, deleted there)
      else if (sv && !(bb && same(sv, bb))) out.push(sv);
    }
    return out;
  }
  return preferLocal ? local : server;
}

export function createConfigApi(config, { fetchImpl = fetch, timeoutMs = 20_000 } = {}) {
  const call = async (method, path, body, raw = false, timeout = timeoutMs, headers = {}) => {
    const res = await fetchImpl(`${config.url}/api/v1${path}`, {
      method,
      headers: { [TOKEN_HEADER]: config.token, Accept: "application/json", ...headers, ...(body === undefined ? {} : { "Content-Type": raw ? "application/octet-stream" : "application/json" }) },
      body: body === undefined ? undefined : raw ? body : JSON.stringify(body),
      signal: AbortSignal.timeout(timeout),
    });
    return res;
  };
  const json = async (res) => {
    const data = await res.json().catch(() => ({}));
    if (!res.ok && res.status !== 409) throw new Error(data.error || `Server owner menjawab HTTP ${res.status}.`);
    return { status: res.status, ...data };
  };
  const file = async (path) => {
    const res = await call("GET", path, undefined, false, 180_000); // up to 10 MB
    const body = Buffer.from(await res.arrayBuffer()); // read either way: an unread reply can crash Node
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return body;
  };
  return {
    get: async (who) => json(await call("GET", "/config", undefined, false, timeoutMs, who ? { [BOOTH_HEADER]: boothHeader(who) } : {})),
    put: async (key, body) => json(await call("PUT", `/config/${key}`, body)),
    putCatalog: async (body) => json(await call("PUT", "/config-catalog", body)),
    putAsset: async (name, buf) => json(await call("PUT", `/config/assets/${name}`, buf, true)),
    getAsset: async (name) => {
      const res = await call("GET", `/config/assets/${name}`);
      if (!res.ok) throw new Error(`Logo ${name} tidak bisa diunduh (HTTP ${res.status}).`);
      return Buffer.from(await res.arrayBuffer());
    },
    getDriveFile: (id) => file(`/drive/files/${id}`),
    getAddonMedia: (id) => file(`/addon-media/${id}`),
    getTemplates: async () => json(await call("GET", "/templates")),
    getTemplateFile: (sha) => file(`/templates/files/${sha}`),
    putTemplateFile: async (sha, buf) => json(await call("PUT", `/templates/files/${sha}`, buf, true, 180_000)),
  };
}

/**
 * docs: { key: { read() → data, write(data), mtime() → ms } }
 * assets: { has(name), read(name) → Buffer, write(name, Buffer) } for logo files.
 */
/** -1, 0 or 1 for "1.0.9" against "1.0.10"; missing versions count as oldest. */
export function compareVersions(a, b) {
  const parts = (v) => String(v || "0").split(".").map((n) => parseInt(n, 10) || 0);
  const [x, y] = [parts(a), parts(b)];
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0) ? 1 : -1;
  }
  return 0;
}

/**
 * catalog: () => { appVersion, items } — the styles this kiosk can apply, shown in the owner panel.
 * Sent when the server's copy differs, unless the server already has one from a newer kiosk.
 */
/**
 * onDrive(drive, api): the panel's Google Drive block (backend/driveCloud.js); returns true when it changed.
 * Servers older than that feature send none, and nothing happens.
 */
/** Money recorded in the booking web's Kasir (panel GET /config `receipts`): its address, or "" when unknown. Null = here. */
export function webCashier(receipts) {
  if (receipts?.web !== true) return null;
  return { site: typeof receipts.site === "string" && /^https?:\/\/[^\s/]+/i.test(receipts.site) ? receipts.site.slice(0, 200) : "" };
}

export function createConfigSync({ stateFile, docs, assets, catalog, onDrive, onAddonMedia, templates, booth = () => "Kiosk", host = os.hostname(), log = console, now = Date.now }) {
  const readState = () => {
    try {
      const s = JSON.parse(fs.readFileSync(stateFile, "utf8"));
      return s && typeof s === "object" && s.docs ? s : { docs: {} };
    } catch {
      return { docs: {} };
    }
  };
  const saveState = (s) => writeJsonAtomic(stateFile, s);

  async function syncOnce(api) {
    const state = readState();
    const versions = { ...Object.fromEntries(CONFIG_KEYS.filter((k) => state.docs[k]).map((k) => [k, state.docs[k].version])), ...templates?.versions() };
    const remote = await api.get({ host, name: booth(), versions });
    const serverAssets = new Set(remote.assets || []);
    const changes = [];
    if (onDrive && remote.drive && typeof remote.drive === "object" && onDrive(remote.drive, api)) {
      changes.push("pengaturan Google Drive diperbarui");
    }
    if (onAddonMedia && Array.isArray(remote.addonMedia)) onAddonMedia(remote.addonMedia, api); // backend/addonPanel.js, in the background
    void templates?.sync(remote.templates, api, booth()); // backend/templateSync.js, in the background too; never rejects
    for (const key of CONFIG_KEYS) {
      const doc = docs[key];
      if (!doc) continue;
      const data = doc.read();
      const local = { hash: hashOf(data), mtime: doc.mtime() };
      const server = remote.docs?.[key];
      const action = decide({ local, state: state.docs[key], server });
      if (action === "adopt") {
        state.docs[key] = { version: server.version, hash: local.hash, base: data };
      } else if (action === "pull") {
        const resolved = doc.write(server.data) === RESOLVED;
        const written = doc.read();
        state.docs[key] = { version: server.version, hash: hashOf(written), base: written };
        changes.push(`${key} diperbarui (versi ${server.version}, ${server.updatedBy || "server"})`);
        if (resolved) {
          // Acted on a request from the panel: send the result back so every kiosk and the panel see it.
          const res = await api.put(key, { data: written, baseVersion: server.version, booth: booth() });
          // Changed elsewhere meanwhile: treat our result as a local edit, merged next round.
          state.docs[key] = res.status === 409 ? { version: server.version, hash: hashOf(server.data), base: server.data } : { version: res.version, hash: hashOf(written), base: written };
          if (res.status !== 409) changes.push(`${key} diterapkan dan dikirim (versi ${res.version})`);
        }
      } else if (action === "merge") {
        const preferLocal = local.mtime > Date.parse(server.updatedAt || 0);
        const merged = mergeSettings(state.docs[key].base, data, server.data, preferLocal);
        doc.write(merged);
        const written = doc.read();
        const res = await api.put(key, { data: written, baseVersion: server.version, booth: booth() });
        if (res.status === 409) continue;
        state.docs[key] = { version: res.version, hash: hashOf(written), base: written };
        changes.push(`${key} digabung dengan perubahan dari ${server.updatedBy || "server"} (versi ${res.version})`);
      } else if (action === "push") {
        if (key === "branding") {
          for (const name of logoNames(data)) {
            if (!serverAssets.has(name) && assets.has(name)) await api.putAsset(name, assets.read(name));
          }
        }
        const base = server ? server.version : 0;
        const res = await api.put(key, { data, baseVersion: base, booth: booth() });
        if (res.status === 409) continue; // changed elsewhere meanwhile: decided again next round
        state.docs[key] = { version: res.version, hash: local.hash, base: data };
        changes.push(`${key} dikirim (versi ${res.version})`);
      }
      // Logos the branding points to must exist here, also when the text already matched.
      if (key === "branding") {
        for (const name of logoNames(doc.read())) {
          if (!assets.has(name) && serverAssets.has(name)) assets.write(name, await api.getAsset(name));
        }
      }
    }
    if (catalog) {
      const { appVersion, items } = catalog();
      const hash = hashOf(items);
      const theirs = remote.presetCatalog;
      if (theirs?.hash !== hash && compareVersions(appVersion, theirs?.appVersion) >= 0) {
        await api.putCatalog({ appVersion, hash, items });
        changes.push("daftar gaya tampilan dikirim");
      }
    }
    if ("receipts" in remote) { // a panel from before this feature says nothing
      state.webCashier = webCashier(remote.receipts);
      state.webBooking = webBookingLink(remote.receipts);
    }
    state.lastSyncAt = new Date(now()).toISOString();
    state.lastError = null;
    saveState(state);
    if (changes.length) log.log(`[pengaturan] ${changes.join("; ")}`);
    return changes;
  }

  return {
    syncOnce,
    status() {
      const s = readState();
      return { lastSyncAt: s.lastSyncAt || null, lastError: s.lastError || null, versions: Object.fromEntries(Object.entries(s.docs).map(([k, v]) => [k, v.version])) };
    },
    /** Is the money recorded in the booking web instead of this kiosk's Kasir? { site } or null. */
    webCashier: () => readState().webCashier || null,
    /** Address and kiosk key of the booking web, or null (backend/webBooking.js). Never sent to a screen. */
    webBooking: () => readState().webBooking || null,
    recordError(message) {
      const s = readState();
      s.lastError = message;
      saveState(s);
    },
  };
}

/** Every minute, and soon after a setting is saved in this kiosk's admin. */
export function startConfigSync({ sync, getConfig, intervalMs = SYNC_EVERY_MS, setRepeat = setInterval, makeApi = createConfigApi, log = console }) {
  let running = false;
  let again = false;
  let lastError = null;
  let soonTimer = null;
  const run = async () => {
    if (running) { again = true; return; }
    const config = getConfig();
    if (!config?.url || !config?.token) return;
    running = true;
    try {
      await sync.syncOnce(makeApi(config));
      if (lastError) log.log("[pengaturan] Sinkron pengaturan kembali normal.");
      lastError = null;
    } catch (err) {
      if (err.message !== lastError) log.warn(`[pengaturan] Sinkron pengaturan gagal (dicoba lagi tiap menit): ${err.message}`);
      lastError = err.message;
      try { sync.recordError(err.message); } catch { /* state file unwritable */ }
    } finally {
      running = false;
      if (again) { again = false; setTimeout(run, 1000); }
    }
  };
  setTimeout(run, 8_000);
  return {
    timer: setRepeat(run, intervalMs),
    runNow: run,
    runSoon() {
      clearTimeout(soonTimer);
      soonTimer = setTimeout(run, 2_000);
    },
  };
}
