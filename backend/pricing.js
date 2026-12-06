export function nonNegative(value, fallback = 0) {
  if (value === undefined || value === null || value === "") return fallback;
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) throw new Error("Harga/jumlah harus berupa angka non-negatif.");
  return n;
}

// ── Photo Box & Photo Studio ─────────────────────────────────────────────────
// The customer picks a service on the home screen ("photo-box" or "photo-studio"). session.basePrice,
// includedPeople and extraPersonPrice are the Photo Box rates; Photo Studio may have its own in
// session.studioBasePrice, studioIncludedPeople and studioExtraPersonPrice. A studio field that is
// missing follows the Photo Box value, so price lists from before this feature charge both the same.
export const SERVICE_IDS = ["photo-box", "photo-studio"];
export const STUDIO_SESSION_FIELDS = { basePrice: "studioBasePrice", includedPeople: "studioIncludedPeople", extraPersonPrice: "studioExtraPersonPrice" };

/** "photo-studio" or "photo-box" (anything else counts as Photo Box). */
export function serviceOf(value) {
  return value === "photo-studio" ? "photo-studio" : "photo-box";
}

/** { basePrice, includedPeople, extraPersonPrice } a session of this service costs. */
export function sessionRates(session, serviceId) {
  const s = session || {};
  const box = {
    basePrice: nonNegative(s.basePrice, 50000),
    includedPeople: nonNegative(s.includedPeople, 2),
    extraPersonPrice: nonNegative(s.extraPersonPrice, 15000),
  };
  if (serviceOf(serviceId) !== "photo-studio") return box;
  // A bad value (from an old file or the cloud) falls back to Photo Box instead of breaking checkout.
  const own = (field, fallback) => {
    const v = Number(s[STUDIO_SESSION_FIELDS[field]]);
    const empty = s[STUDIO_SESSION_FIELDS[field]] === undefined || s[STUDIO_SESSION_FIELDS[field]] === null || s[STUDIO_SESSION_FIELDS[field]] === "";
    return empty || !Number.isFinite(v) || v < (field === "includedPeople" ? 1 : 0) ? fallback : v;
  };
  return { basePrice: own("basePrice", box.basePrice), includedPeople: own("includedPeople", box.includedPeople), extraPersonPrice: own("extraPersonPrice", box.extraPersonPrice) };
}

/**
 * The session part of a price list with Photo Studio's own rates checked: empty ones are removed
 * (same as Photo Box). With strict, a bad one throws (admin form); without, it is removed.
 */
export function cleanStudioRates(session, { strict = false } = {}) {
  if (!isPlainObject(session)) return session;
  const out = { ...session };
  for (const field of Object.values(STUDIO_SESSION_FIELDS)) {
    if (out[field] === undefined || out[field] === null || out[field] === "") { delete out[field]; continue; }
    const n = overrideNumber(out[field], field, strict);
    if (n === undefined) delete out[field];
    else out[field] = n;
  }
  return out;
}

export function priceKioskSession(body, pricing, freeEvent = false) {
  // Sesi "hanya add-on" (shortcut Add-ons di Home): tanpa sesi foto, jadi tanpa harga sesi dasar.
  const addonsOnly = body.addonsOnly === true;
  const count = addonsOnly ? 0 : nonNegative(body.peopleCount, 1);
  if (!addonsOnly && (!Number.isInteger(count) || count < 1)) throw new Error("Jumlah orang tidak valid.");
  const a4Count = nonNegative(body.a4Count);
  if (!Number.isInteger(a4Count)) throw new Error("Jumlah cetak tidak valid.");
  const addons = body.miscAddons ?? [];
  if (!Array.isArray(addons)) throw new Error("Daftar add-on tidak valid.");
  const miscAddons = addons.map((item) => {
    const group = item.kind === "keychain" ? pricing.keychains : item.kind === "idcard" ? pricing.idCards : pricing.addons;
    let product = group?.find((p) => p.id === item.productId);
    // Compatibility for sessions already open before the update.
    if (!product && !item.productId) {
      product = [...(pricing.keychains ?? []), ...(pricing.idCards ?? []), ...(pricing.addons ?? [])]
        .find((p) => item.name === p.name || item.name === p.title || item.name === `${p.name} - ${p.subtitle}` || item.name?.startsWith(`${p.title} - `));
    }
    if (!product) throw new Error(`Produk tidak dikenal: ${item.name || item.productId}`);
    const qty = nonNegative(item.qty);
    if (!Number.isInteger(qty) || qty < 1) throw new Error("Jumlah add-on tidak valid.");
    const price = product.id === "4r-print" ? pricing.prints.print4rPrice : product.price;
    return { ...item, price: nonNegative(price), qty };
  });
  const serviceId = serviceOf(body.serviceId);
  const rates = sessionRates(pricing.session, serviceId);
  const basePrice = freeEvent || addonsOnly ? 0 : rates.basePrice + Math.max(0, count - rates.includedPeople) * rates.extraPersonPrice;
  const addonsTotal = miscAddons.reduce((sum, a) => sum + a.qty * a.price, 0);
  const a4Total = a4Count * nonNegative(pricing.prints.printA4Price, 20000);
  // Sesi hanya add-on tidak menawarkan softcopy.
  const softcopyTotal = body.makeStory !== false || freeEvent || addonsOnly ? 0 : nonNegative(pricing.session.softcopyCharge, 25000);
  return { miscAddons, serviceId, addonsOnly, peopleCount: count, basePrice, addonsTotal, a4Total, softcopyTotal, totalPrice: basePrice + addonsTotal + a4Total + softcopyTotal };
}

/** Orang yang difoto di satu sesi; sesi hanya add-on tidak menghitung orang. */
export function reportPeople(session) {
  if (session?.addonsOnly === true) return 0;
  return Number(session?.peopleCount) || 1;
}

export function reportPrints(session) {
  const regular = nonNegative(session.prints?.regular);
  const bonus = nonNegative(session.prints?.bonus);
  const total = nonNegative(session.prints?.total, regular + bonus);
  return { regular: Math.max(regular, total - bonus), bonus };
}

export function reportSoftcopy(session) {
  // "none": sesi hanya add-on, softcopy tidak ditawarkan.
  const type = session.softcopyType ?? (session.addonsOnly ? "none" : session.makeStory ? "story_free" : "paid");
  return { free: type === "story_free", paid: type === "paid", revenue: type === "paid" ? nonNegative(session.softcopyCharge, 25000) : 0 };
}

// ── Harga per cabang ─────────────────────────────────────────────────────────
// pricing.json keeps ONE base price list. A branch may override some prices on top of it, in the
// same document so the cloud sync merges them per branch and per field:
//
//   "branchPrices": {
//     "tabanan": {
//       "session": { "basePrice": 90000 },                      // basePrice, includedPeople, extraPersonPrice, softcopyCharge,
//                                                               // studioBasePrice, studioIncludedPeople, studioExtraPersonPrice
//       "prints":  { "printA4Price": 25000 },                   // print4rPrice, printA4Price
//       "items":   { "keychains": { "kotak-plastik": 20000 } }  // per list (keychains, idCards, addons): id → price
//     }
//   }
//
// Anything not listed follows the base price. Empty parts are left out (the owner server stores
// JSON as PHP arrays, where an empty object would come back as []). Kiosks older than this feature
// keep the field untouched and use the base prices.
export const BRANCH_SESSION_FIELDS = ["basePrice", "includedPeople", "extraPersonPrice", "softcopyCharge",
  "studioBasePrice", "studioIncludedPeople", "studioExtraPersonPrice"];
const isPeopleField = (field) => field === "includedPeople" || field === "studioIncludedPeople";
export const BRANCH_PRINT_FIELDS = ["print4rPrice", "printA4Price"];
export const BRANCH_ITEM_LISTS = ["keychains", "idCards", "addons"];
const MAX_PRICE = 100_000_000;
const isPlainObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const SAFE_KEY = /^[\p{L}\p{N}][\p{L}\p{N}_.-]{0,79}$/u;

function overrideNumber(value, field, strict) {
  const n = typeof value === "string" && value.trim() !== "" ? Number(value) : value;
  const min = isPeopleField(field) ? 1 : 0;
  const max = isPeopleField(field) ? 50 : MAX_PRICE;
  if (typeof n === "number" && Number.isInteger(n) && n >= min && n <= max) return n;
  if (strict) throw new Error(isPeopleField(field) ? "Jumlah orang termasuk harus angka bulat 1–50." : "Harga cabang harus berupa angka bulat non-negatif.");
  return undefined;
}

/**
 * Clean branchPrices: only known fields with valid numbers, empty parts removed. With strict, a bad
 * value throws (admin form); without, it is dropped (data from the cloud or an older file).
 * Returns undefined when nothing is overridden.
 */
export function normalizeBranchPrices(raw, { strict = false } = {}) {
  if (!isPlainObject(raw)) {
    if (strict && raw !== undefined && raw !== null && !(Array.isArray(raw) && raw.length === 0)) throw new Error("Format harga cabang tidak dikenal.");
    return undefined;
  }
  const out = {};
  for (const [branchId, entry] of Object.entries(raw)) {
    if (!SAFE_KEY.test(branchId) || !isPlainObject(entry)) {
      if (strict && !(Array.isArray(entry) && entry.length === 0)) throw new Error("Format harga cabang tidak dikenal.");
      continue;
    }
    const branch = {};
    for (const [section, fields] of [["session", BRANCH_SESSION_FIELDS], ["prints", BRANCH_PRINT_FIELDS]]) {
      const src = isPlainObject(entry[section]) ? entry[section] : {};
      const part = {};
      for (const f of fields) {
        if (src[f] === undefined || src[f] === null || src[f] === "") continue;
        const n = overrideNumber(src[f], f, strict);
        if (n !== undefined) part[f] = n;
      }
      if (Object.keys(part).length) branch[section] = part;
    }
    const items = {};
    for (const list of BRANCH_ITEM_LISTS) {
      const src = isPlainObject(entry.items?.[list]) ? entry.items[list] : {};
      const part = {};
      for (const [id, price] of Object.entries(src)) {
        if (!SAFE_KEY.test(id) || price === undefined || price === null || price === "") continue;
        const n = overrideNumber(price, "price", strict);
        if (n !== undefined) part[id] = n;
      }
      if (Object.keys(part).length) items[list] = part;
    }
    if (Object.keys(items).length) branch.items = items;
    if (Object.keys(branch).length) out[branchId] = branch;
  }
  return Object.keys(out).length ? out : undefined;
}

/** The pricing document with branchPrices cleaned (and removed when empty). */
export function withCleanBranchPrices(pricing, opts) {
  const { branchPrices, ...rest } = pricing || {};
  const clean = normalizeBranchPrices(branchPrices, opts);
  return clean ? { ...rest, branchPrices: clean } : rest;
}

/**
 * Prices as the given branch charges them: base prices with that branch's overrides on top.
 * branchPrices itself is left out. No branch (or no overrides) → the base prices.
 */
export function applyBranchPrices(pricing, branchId) {
  const { branchPrices, ...base } = pricing || {};
  const own = branchId ? normalizeBranchPrices(branchPrices)?.[branchId] : undefined;
  const out = { ...base };
  if (!own) return out;
  if (own.session) out.session = { ...(base.session || {}), ...own.session };
  if (own.prints) out.prints = { ...(base.prints || {}), ...own.prints };
  for (const list of BRANCH_ITEM_LISTS) {
    const prices = own.items?.[list];
    if (!prices || !Array.isArray(base[list])) continue;
    out[list] = base[list].map((item) => (item && Object.hasOwn(prices, String(item.id)) ? { ...item, price: prices[String(item.id)] } : item));
  }
  return out;
}

/** How many prices a branch overrides (for the admin page). */
export function countBranchOverrides(entry) {
  if (!isPlainObject(entry)) return 0;
  const n = (o) => (isPlainObject(o) ? Object.keys(o).length : 0);
  return n(entry.session) + n(entry.prints) + BRANCH_ITEM_LISTS.reduce((s, l) => s + n(entry.items?.[l]), 0);
}
