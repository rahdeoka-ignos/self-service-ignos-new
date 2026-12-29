// The studio's print templates, the same on every booth (part of Pengaturan cloud, backend/configSync.js).
// Kiosks keep public/templates/templates.json plus <name>/background.png, overlay.png and preview.png. What travels is
// one document naming each picture by its SHA-256, and the pictures themselves, once each.
//
// Apart from the other settings, because pictures take minutes: GET /config only names the version, the rest happens
// in the background. A computer joining the studio brings the templates it already has: they are added to the studio's,
// never replaced. The neutral ones a new computer starts with (backend/starter.js) are not brought along. New templates
// are put in place only while no customer is using the booth.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { hashOf, mergeSettings } from "./configSync.js";
import { childPath, renameWithRetry, writeJsonAtomic } from "./safety.js";

const ROLES = ["background", "overlay", "preview"];
/** The panel's limit (App\Support\TemplateFiles::MAX_BYTES); uploads in the kiosk admin stop at 10 MB. */
export const MAX_FILE_BYTES = 12 * 1024 * 1024;
/** A preview is only a small picture to choose from, but some are print sheets of 13 MB: a small copy travels instead. */
export const MAX_PREVIEW_BYTES = 1024 * 1024;
const PREVIEW_WIDTHS = [800, 500, 300]; // the first that fits
/** A template just made in the admin gets its pictures in a second request. */
const SETTLE_MS = 2 * 60_000;
const SHA = /^[0-9a-f]{64}$/;

const sha256 = (buf) => crypto.createHash("sha256").update(buf).digest("hex");
const same = (a, b) => hashOf(a) === hashOf(b);
const nameKey = (name) => name.toLowerCase(); // folders on Windows and Mac do not tell "Bunga" from "bunga"
const sameLook = (a, b) => ["layout", "slots", "background", "overlay"].every((k) => same(a[k], b[k]));
const validName = (name) => { try { return Boolean(childPath("templates", name)); } catch { return false; } };

function freeName(items, name) {
  const taken = new Set(items.map((i) => nameKey(i.name)));
  let free = name;
  for (let n = 2; taken.has(nameKey(free)); n++) free = `${name} (${n})`;
  return free;
}
const freeId = (items) => Math.max(...items.map((i) => i.id)) + 1; // the same on every booth

/** Adds `extra` to `items`; a template that is there already is left out, another one of the same name gets a new name. */
function addAll(items, extra) {
  const out = [...items];
  for (const item of extra) {
    const known = out.some((o) => sameLook(o, item) && (nameKey(o.name) === nameKey(item.name)
      || (nameKey(o.name).startsWith(`${nameKey(item.name)} (`) && /^\(\d+\)$/.test(o.name.slice(item.name.length + 1)))));
    if (known) continue;
    out.push({ ...item, name: freeName(out, item.name), id: out.some((o) => o.id === item.id) ? freeId(out) : item.id });
  }
  return out;
}

/** The document in one fixed shape, whatever a server or an older file says; no two templates share a folder. */
export function cleanDoc(data) {
  const list = (v) => (Array.isArray(v) ? v.filter((x) => x && typeof x === "object") : []);
  const sha = (v) => (typeof v === "string" && SHA.test(v) ? v : null);
  return {
    categories: list(data?.categories).filter((c) => typeof c.id === "string" && c.id)
      .map((c) => ({ id: c.id, name: String(c.name || c.id), image: c.image || null })),
    items: addAll([], list(data?.items).filter((t) => Number.isSafeInteger(t.id) && validName(t.name) && typeof t.category === "string" && t.category)
      .map((t) => ({ id: t.id, category: t.category, name: t.name, layout: String(t.layout), slots: Array.isArray(t.slots) ? t.slots : null,
        background: sha(t.background), overlay: sha(t.overlay), preview: sha(t.preview) }))),
  };
}

/** First time together: the studio's templates, plus the ones only this computer has. */
export function joinTemplates(studio, mine) {
  const items = addAll(studio.items, mine.items);
  const known = new Set(studio.categories.map((c) => c.id));
  const used = new Set(items.map((i) => i.category));
  return { categories: [...studio.categories, ...mine.categories.filter((c) => !known.has(c.id) && used.has(c.id))], items };
}

/**
 * The templates of one folder. `work` keeps the fingerprints of pictures already read (index.json), the small copies
 * of large previews and pictures on their way in (files/<sha256>).
 */
export function createTemplateFiles({ dir, work, log = console }) {
  const listFile = path.join(dir, "templates.json");
  const indexFile = path.join(work, "index.json");
  const blob = (sha) => path.join(work, "files", sha);
  let index = null;
  const load = () => {
    if (!index) try { index = JSON.parse(fs.readFileSync(indexFile, "utf8")); } catch { index = {}; }
    return index;
  };
  const keep = (sha, buf) => {
    if (fs.existsSync(blob(sha))) return;
    fs.mkdirSync(path.join(work, "files"), { recursive: true });
    fs.writeFileSync(`${blob(sha)}.tmp`, buf);
    renameWithRetry(`${blob(sha)}.tmp`, blob(sha));
  };

  /** What a picture is called in the document, or null when there is none. */
  async function fingerprint(file, role) {
    let stat;
    try { stat = fs.statSync(file); } catch { return null; }
    const known = load()[file];
    if (known && known.size === stat.size && known.mtime === stat.mtimeMs && (!known.small || fs.existsSync(blob(known.sha)))) return known.sha;
    let buf = fs.readFileSync(file);
    let small = false;
    if (role === "preview" && buf.length > MAX_PREVIEW_BYTES) {
      try {
        const full = buf;
        for (const width of PREVIEW_WIDTHS) {
          buf = await sharp(full).resize({ width, withoutEnlargement: true }).png({ palette: true, quality: 90 }).toBuffer();
          if (buf.length <= MAX_PREVIEW_BYTES) break;
        }
        small = true;
      } catch (err) {
        log.warn(`[Template] Preview ${file} tidak bisa diperkecil: ${err.message}`);
        return null;
      }
    }
    if (buf.length > MAX_FILE_BYTES) throw new Error(`Gambar ${path.basename(path.dirname(file))}/${role}.png lebih dari 12 MB.`);
    const sha = sha256(buf);
    if (small) keep(sha, buf);
    index[file] = { size: stat.size, mtime: stat.mtimeMs, sha, ...(small ? { small } : {}) };
    writeJsonAtomic(indexFile, index);
    return sha;
  }

  const pictures = (name) => Object.fromEntries(ROLES.map((r) => [r, path.join(childPath(dir, name), `${r}.png`)]));

  /** The picture with this fingerprint, wherever it is here; null when it still has to be downloaded. */
  function find(sha) {
    if (fs.existsSync(blob(sha))) return blob(sha);
    for (const [file, k] of Object.entries(load())) {
      if (k.sha !== sha || k.small) continue;
      try {
        const stat = fs.statSync(file);
        if (stat.size === k.size && stat.mtimeMs === k.mtime) return file;
      } catch { /* gone */ }
    }
    return null;
  }

  return {
    find,
    async read() {
      const list = JSON.parse(fs.readFileSync(listFile, "utf8"));
      const items = [];
      for (const [category, entries] of Object.entries(list.templates || {})) {
        for (const t of entries) {
          if (!validName(t?.name)) continue;
          const at = pictures(t.name);
          items.push({ ...t, category, background: await fingerprint(at.background, "background"),
            overlay: t.overlay ? await fingerprint(at.overlay, "overlay") : null, preview: await fingerprint(at.preview, "preview") });
        }
      }
      return cleanDoc({ categories: list.categories, items });
    },
    changedAt: () => { try { return fs.statSync(listFile).mtimeMs; } catch { return 0; } },
    receive(sha, buf) {
      if (sha256(buf) !== sha) throw new Error("isi gambar template tidak cocok");
      keep(sha, buf);
    },
    /** Puts the document in place; every picture must be here already (find). Folders of removed templates stay. */
    async write(doc) {
      const todo = [];
      for (const item of doc.items) {
        const at = pictures(item.name);
        for (const role of ROLES) {
          const now = await fingerprint(at[role], role);
          if (now === item[role] || (role === "overlay" && !item.overlay)) continue;
          if (item[role]) keep(item[role], fs.readFileSync(find(item[role]))); // first all copies: a folder may change its owner
          todo.push([at[role], item[role]]);
        }
      }
      for (const [file, sha] of todo) {
        if (!sha) { fs.rmSync(file, { force: true }); continue; }
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.copyFileSync(blob(sha), `${file}.tmp`);
        renameWithRetry(`${file}.tmp`, file);
      }
      const templates = Object.fromEntries(doc.categories.map((c) => [c.id, []]));
      for (const { category, name, id, layout, slots, overlay } of doc.items) {
        (templates[category] ??= []).push({ id, name, preview: `/templates/${name}/background.png`, overlay: overlay ? `/templates/${name}/overlay.png` : null,
          layout, previewTemplate: `/templates/${name}/preview.png`, slots });
      }
      writeJsonAtomic(listFile, { version: 1, categories: doc.categories.map((c) => ({ ...c, image: c.image || "" })), templates });
    },
    /** Pictures that arrived are in their folders now; only the small previews are still needed here. */
    tidy() {
      const needed = new Set(Object.values(load()).filter((k) => k.small).map((k) => k.sha));
      let present = [];
      try { present = fs.readdirSync(path.join(work, "files")); } catch { /* nothing yet */ }
      for (const name of present) if (!needed.has(name)) try { fs.rmSync(blob(name), { force: true }); } catch { /* in use: next time */ }
    },
  };
}

/**
 * files: createTemplateFiles. starter(): the document of the neutral templates this computer began with, or null.
 * isBusy(): a customer is using the booth. onChange(): customers can choose from other templates now.
 */
export function createTemplateSync({ files, stateFile, starter = async () => null, isBusy = () => false, onChange = () => {}, log = console, now = Date.now }) {
  const read = () => { try { return JSON.parse(fs.readFileSync(stateFile, "utf8")); } catch { return {}; } };
  const save = (changes) => writeJsonAtomic(stateFile, { ...read(), ...changes });
  let running = false;
  let supported = false;
  let waiting = null; // "booth" (a customer is using it) or null
  let lastError = null;

  /** Resolves to "booth" when new templates wait for the customer to finish. */
  async function round(meta, api, booth) {
    const local = await files.read();
    const localHash = hashOf(local);
    const state = read();
    if (local.items.some((i) => !i.background) && now() - files.changedAt() < SETTLE_MS) return; // still being uploaded
    const plain = await starter();
    let studio = null;
    if (!meta) {
      if (plain && same(local, plain)) return; // nothing of the studio's own yet
    } else {
      if (state.version === meta.version && state.hash === localHash) return;
      studio = await api.getTemplates();
    }
    const theirs = cleanDoc(studio?.data);
    let target;
    if (!studio) target = local;
    else if (!state.version) {
      const isPlain = (list, item) => plain && plain[list].some((p) => same(p, item));
      target = joinTemplates(theirs, { categories: local.categories.filter((c) => !isPlain("categories", c)), items: local.items.filter((i) => !isPlain("items", i)) });
    } else if (state.hash === localHash) target = theirs;
    else if (state.version === studio.version) target = local;
    else target = cleanDoc(mergeSettings(state.base, local, theirs, files.changedAt() > Date.parse(studio.updatedAt || 0)));

    let version = studio?.version;
    if (!studio || !same(target, theirs)) {
      const there = new Set(studio?.files || []);
      for (const sha of shas(target)) {
        const file = there.has(sha) ? null : files.find(sha);
        if (file) await api.putTemplateFile(sha, fs.readFileSync(file));
      }
      const res = await api.put("templates", { data: target, baseVersion: studio?.version || 0, booth });
      if (res.status === 409) return; // changed elsewhere meanwhile: decided again next round
      version = res.version;
      log.log(`[Template] Dikirim ke panel (versi ${version}, ${target.items.length} template).`);
    }
    if (!same(target, local)) {
      for (const sha of shas(target)) if (!files.find(sha)) files.receive(sha, await api.getTemplateFile(sha));
      if (isBusy()) return "booth";
      if (hashOf(await files.read()) !== localHash) return; // edited here while the pictures came in
      await files.write(target);
      onChange();
      log.log(`[Template] Diperbarui dari panel (versi ${version}, ${target.items.length} template).`);
    }
    save({ version, hash: hashOf(await files.read()), base: target });
    files.tidy();
  }

  return {
    /** meta: GET /config `templates`, null when the studio has none yet, undefined from a panel older than this. */
    async sync(meta, api, booth = "Kiosk") {
      supported = meta !== undefined;
      if (!supported || running) return;
      running = true;
      try {
        waiting = (await round(meta, api, booth)) ?? null;
        if (lastError) log.log("[Template] Sinkron template kembali normal.");
        lastError = null;
        save({ lastSyncAt: new Date(now()).toISOString() });
      } catch (err) {
        if (err.message !== lastError) log.warn(`[Template] Sinkron template gagal (dicoba lagi tiap menit): ${err.message}`);
        lastError = err.message;
      } finally {
        running = false;
      }
    },
    /** For the settings request, so the panel sees which booth has the newest templates. */
    versions() {
      const { version } = read();
      return version ? { templates: version } : {};
    },
    waiting: () => waiting,
    status() {
      const { version, lastSyncAt } = read();
      return { supported, version: version || null, lastSyncAt: lastSyncAt || null, lastError, waiting };
    },
  };
}

const shas = (doc) => [...new Set(doc.items.flatMap((i) => ROLES.map((r) => i[r]).filter(Boolean)))];