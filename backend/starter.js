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

const PICTURES = {
  addons: {
    "4r-print": "cetak-4r", "10r-print": "cetak-a4", keychain: "gantungan-kunci", "id-card": "id-card", "bingkai-4r": "bingkai-4r", "bingkai-a4": "bingkai-a4",
    "flower-hotwheels": "flower-hotwheels", "cetak-bingkai3d-10r": "bingkai-3d", "boneka-tabung": "boneka-tabung", "puzzle-foto": "puzzle-foto",
    "photo-calender": "photo-calender", "cermin-foto-3d": "cermin-foto-3d",
  },
  keychains: { "kotak-plastik": "kunci-kotak-plastik", "kotak-metal": "kunci-kotak-metal", "oval-metal": "kunci-oval-metal", "love-metal": "kunci-love-metal" },
  idCards: { "portrait-full": "kartu-portrait", "landscape-full": "kartu-landscape", "landscape-blue": "kartu-biru", "landscape-red": "kartu-merah" },
};
/** Printed behind the photo and the customer's data; the kiosk writes the studio's name on it (Printidcard.ts). */
const CARD_BACKGROUNDS = { "landscape-blue": "/addons/idcard/polos-biru.jpg", "landscape-red": "/addons/idcard/polos-merah.jpg" };

/** The usual price list with neutral pictures, every amount 0 and nothing for sale yet. */
export function starterPricing(defaults) {
  const zero = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, k === "includedPeople" ? v : 0]));
  const list = (key) => defaults[key].map((item) => ({
    ...item, price: 0, enabled: false, image: `/addons/awal-${PICTURES[key][item.id]}.jpg`,
    ...(key === "idCards" && CARD_BACKGROUNDS[item.id] ? { background: CARD_BACKGROUNDS[item.id] } : {}),
  }));
  return { ...defaults, session: zero(defaults.session), prints: zero(defaults.prints), addons: list("addons"), keychains: list("keychains"), idCards: list("idCards") };
}

/** `defaults` with the pictures `current` already shows: resetting the prices never changes what customers see. */
export function keepPictures(defaults, current) {
  const out = { ...defaults };
  for (const key of Object.keys(PICTURES)) {
    const now = new Map((Array.isArray(current?.[key]) ? current[key] : []).map((i) => [i?.id, i]));
    out[key] = defaults[key].map((item) => {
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
