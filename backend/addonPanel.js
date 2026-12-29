// The studio's own add-on pictures and videos, chosen once in the owner panel (ignos-notify, Harga & Paket →
// Gambar add-on) for every kiosk. The list arrives with the settings (GET /api/v1/config `addonMedia`); each file is
// downloaded once to storage/addon-media and served as /addons/panel/<file>.
//
// The pricing document keeps naming the built-in file ("/addons/cetak4r.mp4", the slot). Customer screens look the
// slot up in `addonMedia` of GET /api/pricing, so a picture can also take the place of a video, and a new file has a new
// address. Until it is downloaded, the kiosk shows what it showed before.
import fs from "fs";
import path from "path";
import { isAddonMediaName, addonMediaKind } from "./addonMedia.js";
import { createExtrasCache } from "./driveExtras.js";
import { writeJsonAtomic } from "./safety.js";

const MAX_FILES = 60;
const MAX_BYTES = 20 * 1024 * 1024;

/** The panel's list with everything odd left out; null when the server is older than this feature. */
export function parseAddonPanel(list) {
  if (!Array.isArray(list)) return null;
  const seen = new Set();
  return list.filter((f) => f && typeof f === "object" && isAddonMediaName(f.slot) && !seen.has(f.slot)
    && typeof f.id === "string" && /^[0-9a-f-]{36}$/i.test(f.id) && isAddonMediaName(f.name)
    && typeof f.sha256 === "string" && /^[0-9a-f]{64}$/i.test(f.sha256)
    && Number.isInteger(f.size) && f.size > 0 && f.size <= MAX_BYTES && seen.add(f.slot))
    .slice(0, MAX_FILES).map(({ slot, id, name, size, sha256 }) => ({ slot, id, name, size, sha256: sha256.toLowerCase() }));
}

export function createAddonPanel({ file, dir, log = console }) {
  const cache = createExtrasCache({ dir, log, label: (f) => `[Add-on] Gambar untuk ${f.slot}` });
  const read = () => {
    try {
      return parseAddonPanel(JSON.parse(fs.readFileSync(file, "utf8")).files) || [];
    } catch {
      return [];
    }
  };
  return {
    dir,
    /** slot → address of the downloaded file, e.g. { "cetak4r.mp4": "/addons/panel/<id>-<hash>.jpg" } */
    urls() {
      const urls = {};
      for (const f of read()) {
        const local = cache.path(f);
        if (local) urls[f.slot] = `/addons/panel/${path.basename(local)}`;
      }
      return urls;
    },
    /** For the admin: slot → { kind, size, url } of what the panel chose, url null while it downloads. */
    list() {
      const urls = this.urls();
      return Object.fromEntries(read().map((f) => [f.slot, { kind: addonMediaKind(f.name), size: f.size, url: urls[f.slot] || null }]));
    },
    /** Takes over the panel's list and downloads what is missing; resolves to true when customers see something else now. */
    async sync(list, download) {
      const files = parseAddonPanel(list);
      if (!files) return false;
      const before = JSON.stringify(this.urls());
      if (JSON.stringify(files) !== JSON.stringify(read())) writeJsonAtomic(file, { files });
      await cache.sync(files, download);
      return JSON.stringify(this.urls()) !== before;
    },
  };
}
