// What a new studio starts with: neutral templates, neutral add-on pictures and no prices.
//
// The app still carries the first client's own templates, add-on videos and price list, because its
// computers use them. A brand-new data folder (seedDataRoot in backend/paths.js) gets data/starter.json,
// and only with that file does a missing data/pricing.json mean "no prices yet" instead of the old list.
// Computers from before 1.0.34 never have it, so nothing changes there. Drawings: scripts/make-starter-art.mjs.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { writeJsonAtomic } from "./safety.js";

export const STARTER_FILE = "data/starter.json";
export const STARTER_TEMPLATES = "public/starter/templates";

const PICTURES = { "4r-print": "cetak-4r", "10r-print": "cetak-a4", "bingkai-4r": "bingkai-4r", "bingkai-a4": "bingkai-a4" };
/** The first client's own products (its own idea, not part of Pocip): card → its list of variants, or null. A studio has
 * them only when its price list names them; a new one starts without, and nothing offers to add them. */
const CLIENT_ONLY = {
  keychain: "keychains", "id-card": "idCards",
  "flower-hotwheels": null, "cetak-bingkai3d-10r": null, "boneka-tabung": null, "puzzle-foto": null, "photo-calender": null, "cermin-foto-3d": null,
};

/** The usual price list with neutral pictures, every amount 0 and nothing for sale yet; without the first client's own products. */
export function starterPricing(defaults) {
  const zero = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, k === "includedPeople" ? v : 0]));
  const addons = defaults.addons.filter((item) => !(item.id in CLIENT_ONLY))
    .map((item) => ({ ...item, price: 0, enabled: false, image: `/addons/awal-${PICTURES[item.id]}.jpg` }));
  return { ...defaults, session: zero(defaults.session), prints: zero(defaults.prints), addons, keychains: [], idCards: [] };
}

/**
 * `defaults` for a studio that has `current`: with the pictures it already shows, and without the first client's own
 * products when `current` has none. Resetting the prices never changes what customers see.
 */
export function resetFor(defaults, current) {
  const out = { ...defaults };
  for (const [card, list] of Object.entries(CLIENT_ONLY)) {
    const named = list ? current?.[list] : current?.addons?.filter?.((item) => item?.id === card);
    if (!Array.isArray(named) || named.length > 0) continue;
    if (list) out[list] = [];
    out.addons = out.addons.filter((item) => item.id !== card);
  }
  for (const key of ["addons", "keychains", "idCards"]) {
    const now = new Map((Array.isArray(current?.[key]) ? current[key] : []).map((i) => [i?.id, i]));
    out[key] = out[key].map((item) => {
      const { image, background } = now.get(item.id) || {};
      return { ...item, ...(image ? { image } : {}), ...(background ? { background } : {}) };
    });
  }
  return out;
}

/** True while no session on this computer costs anything: the price list was never filled in. */
export function needsPrices(pricing) {
  const s = pricing?.session || {};
  return ![s.basePrice, s.studioBasePrice, ...(Array.isArray(pricing?.services) ? pricing.services.map((v) => v?.basePrice) : [])].some((n) => Number(n) > 0);
}

export const isStarter = (dataRoot) => fs.existsSync(path.join(dataRoot, STARTER_FILE));

/** Remembers that this data folder began empty, and which template list it was given. */
export function markStarter(dataRoot) {
  writeJsonAtomic(path.join(dataRoot, STARTER_FILE), { version: 1, createdAt: new Date().toISOString(), templates: hashFile(path.join(dataRoot, "public/templates/templates.json")) });
}

function hashFile(file) {
  try { return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex"); } catch { return null; }
}
