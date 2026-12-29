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

// ── Layanan lain dari web booking ────────────────────────────────────────────
// Besides Photo Box and Photo Studio, a branch may sell packages of the booking web's Katalog
// (Photobox Large, Polkadot, Pas Foto, …): bookingPrices[branch].services, applied by
// applyBranchPrices as pricing.services. Each has its own rates.
//   kind "photo"   : the usual Photo Box steps.
//   kind "pasfoto" : one person, softcopy included; `sheets` printed sheets included (0 = no
//                    printing), each sheet above that costs `sheetPrice`.
const MAX_SERVICES = 12;

/** Services with everything in range; anything else is dropped (data from the cloud or an older file). */
export function cleanServices(raw) {
  const out = [];
  const int = (v, min, max) => (Number.isInteger(v) && v >= min && v <= max ? v : undefined);
  for (const s of Array.isArray(raw) ? raw : []) {
    if (!isPlainObject(s) || typeof s.id !== "string" || !SAFE_KEY.test(s.id) || SERVICE_IDS.includes(s.id) || out.some((o) => o.id === s.id)) continue;
    const name = typeof s.name === "string" ? s.name.trim().slice(0, 80) : "";
    const item = {
      id: s.id, name, kind: s.kind === "pasfoto" ? "pasfoto" : "photo",
      basePrice: int(s.basePrice, 0, MAX_PRICE), includedPeople: int(s.includedPeople, 1, 50),
      extraPersonPrice: int(s.extraPersonPrice, 0, MAX_PRICE), maxPeople: int(s.maxPeople, 1, 50),
    };
    if (item.kind === "photo" && s.parent === "photo-studio") item.parent = s.parent; // under which home card; otherwise Photo Box
    if (item.kind === "pasfoto") Object.assign(item, { sheets: int(s.sheets, 0, 100), sheetPrice: int(s.sheetPrice, 0, MAX_PRICE) });
    if (!name || Object.values(item).includes(undefined)) continue;
    if (item.kind === "pasfoto" && isPlainObject(s.perSheet)) {
      const perSheet = Object.fromEntries(["2x3", "3x4", "4x6"].map((size) => [size, int(s.perSheet[size], 1, 200)]).filter(([, n]) => n));
      if (Object.keys(perSheet).length) item.perSheet = perSheet; // otherwise what fits (src/utils/pasfotoSheet.js)
    }
    out.push(item);
    if (out.length >= MAX_SERVICES) break;
  }
  return out;
}

/** The booking web's service with this id in a branch's price list, or null (Photo Box, Photo Studio, unknown). */
export function findService(pricing, serviceId) {
  return (Array.isArray(pricing?.services) ? pricing.services : []).find((s) => s.id === serviceId) || null;
}

/** `booking`: today's booking of this customer from the booking web (backend/webBooking.js); its price replaces the session price. */
export function priceKioskSession(body, pricing, freeEvent = false, booking = null) {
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
  const service = addonsOnly ? null : findService(pricing, body.serviceId);
  if (addonsOnly || freeEvent) booking = null;
  const pasfoto = (booking ?? service)?.kind === "pasfoto";
  const serviceId = service ? service.id : serviceOf(body.serviceId);
  const rates = service || sessionRates(pricing.session, serviceId);
  // Printed Pas Foto sheets above the ones in the package are sold as an add-on line.
  const includedSheets = (booking ?? service)?.sheets ?? 0;
  const sheets = pasfoto && includedSheets > 0 ? nonNegative(body.pasfotoSheets) : 0;
  if (!Number.isInteger(sheets) || sheets > 1000) throw new Error("Jumlah cetak tidak valid.");
  if (sheets > includedSheets && !freeEvent) {
    miscAddons.push({ name: "Tambahan lembar pas foto", qty: sheets - includedSheets, price: (booking?.sheetPrice || service?.sheetPrice) ?? 0, kind: "pasfoto" });
  }
  const walkInPrice = freeEvent || addonsOnly ? 0 : rates.basePrice + Math.max(0, count - rates.includedPeople) * rates.extraPersonPrice;
  const basePrice = booking ? booking.total + Math.max(0, count - booking.counted) * booking.personPrice : walkInPrice;
  const addonsTotal = miscAddons.reduce((sum, a) => sum + a.qty * a.price, 0);
  const a4Total = a4Count * nonNegative(pricing.prints.printA4Price, 20000);
  // Sesi hanya add-on tidak menawarkan softcopy; paket Pas Foto sudah termasuk softcopy.
  const softcopyTotal = body.makeStory !== false || freeEvent || addonsOnly || pasfoto ? 0 : nonNegative(pricing.session.softcopyCharge, 25000);
  const softcopyType = addonsOnly ? "none" : pasfoto ? "included" : body.makeStory !== false ? "story_free" : "paid";
  return { miscAddons, serviceId, serviceName: service?.name ?? null, softcopyType, addonsOnly, peopleCount: count, basePrice, walkInPrice, pasfotoSheets: sheets, addonsTotal, a4Total, softcopyTotal, totalPrice: basePrice + addonsTotal + a4Total + softcopyTotal };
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
  // "none": sesi hanya add-on, softcopy tidak ditawarkan. "included": termasuk paket (Pas Foto).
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

// ── Dijual atau tidak per cabang ─────────────────────────────────────────────
//   "branchSold": { "tabanan": { "addons": { "puzzle-foto": false }, "keychains": { "love-metal": true } } }
// Next to `branchPrices`, not inside it: kiosks before 1.0.34 keep keys they do not know, but clean
// branchPrices down to the prices. An item that is not listed follows `enabled` of the base list.

/** branchSold cleaned: known lists, booleans only, empty parts removed. Undefined when nothing is set. */
export function normalizeBranchSold(raw) {
  const out = {};
  for (const [branchId, entry] of Object.entries(isPlainObject(raw) ? raw : {})) {
    if (!SAFE_KEY.test(branchId) || !isPlainObject(entry)) continue;
    const lists = {};
    for (const list of BRANCH_ITEM_LISTS) {
      const part = Object.entries(isPlainObject(entry[list]) ? entry[list] : {}).filter(([id, on]) => SAFE_KEY.test(id) && typeof on === "boolean");
      if (part.length) lists[list] = Object.fromEntries(part);
    }
    if (Object.keys(lists).length) out[branchId] = lists;
  }
  return Object.keys(out).length ? out : undefined;
}

// The add-on card that opens a list of its own: with nothing in that list for sale there is no card either.
const GROUP_CARDS = { keychain: "keychains", "id-card": "idCards" };

/** The pricing document with branchPrices and branchSold cleaned (and removed when empty). */
export function withCleanBranchPrices(pricing, opts) {
  const { branchPrices, branchSold, ...rest } = pricing || {};
  const prices = normalizeBranchPrices(branchPrices, opts);
  const sold = normalizeBranchSold(branchSold);
  return { ...rest, ...(prices ? { branchPrices: prices } : {}), ...(sold ? { branchSold: sold } : {}) };
}

/**
 * Prices as the given branch charges them: base prices with that branch's overrides on top.
 * and what it does not sell switched off. branchPrices, branchSold and bookingPrices themselves are left out; the branch's services from the booking web
 * come along as `services` (only when it has any). No branch (or no overrides) → the base prices.
 */
export function applyBranchPrices(pricing, branchId) {
  const { branchPrices, branchSold, bookingPrices, ...base } = pricing || {};
  const own = branchId ? normalizeBranchPrices(branchPrices)?.[branchId] : undefined;
  const out = { ...base };
  delete out.services;
  const services = branchId && isPlainObject(bookingPrices) ? cleanServices(bookingPrices[branchId]?.services) : [];
  if (services.length) out.services = services;
  if (own?.session) out.session = { ...(base.session || {}), ...own.session };
  if (own?.prints) out.prints = { ...(base.prints || {}), ...own.prints };
  const sold = branchId ? normalizeBranchSold(branchSold)?.[branchId] : undefined;
  for (const list of BRANCH_ITEM_LISTS) {
    for (const [field, values] of [["price", own?.items?.[list]], ["enabled", sold?.[list]]]) {
      if (!values || !Array.isArray(out[list])) continue;
      out[list] = out[list].map((item) => (item && Object.hasOwn(values, String(item.id)) ? { ...item, [field]: values[String(item.id)] } : item));
    }
  }
  const empty = (list) => Array.isArray(out[list]) && out[list].length > 0 && out[list].every((item) => item?.enabled === false);
  if (Array.isArray(out.addons)) out.addons = out.addons.map((card) => (card?.enabled !== false && empty(GROUP_CARDS[card?.id]) ? { ...card, enabled: false } : card));
  return out;
}

// ── Harga dari web booking ───────────────────────────────────────────────────
// A studio with the booking web sets some prices in its Katalog. The owner server puts them in
// branchPrices (so every kiosk charges them) and lists the same prices in `bookingPrices`: those
// are locked here. The server restores them after any edit; this keeps the kiosk from charging
// something else in the meantime.

/** bookingPrices cleaned: per branch the locked prices and the services. Undefined when there are none. */
export function normalizeBookingPrices(raw) {
  const out = { ...(normalizeBranchPrices(raw) || {}) };
  for (const [id, entry] of Object.entries(isPlainObject(raw) ? raw : {})) {
    const services = SAFE_KEY.test(id) && isPlainObject(entry) ? cleanServices(entry.services) : [];
    if (services.length) out[id] = { ...(out[id] || {}), services };
  }
  return Object.keys(out).length ? out : undefined;
}

/** An admin save on top of the stored document: the prices of the booking web stay as they are. */
export function keepBookingPrices(updated, stored) {
  const { bookingPrices: _sent, ...out } = updated || {};
  const web = normalizeBookingPrices(stored?.bookingPrices);
  if (!web) return out;
  const branchPrices = { ...(out.branchPrices || {}) };
  for (const [id, own] of Object.entries(web)) {
    if (!own.session && !own.prints && !own.items) continue; // only services: nothing to lock
    const mine = branchPrices[id] || {};
    const merged = { ...mine };
    for (const section of ["session", "prints"]) if (own[section]) merged[section] = { ...(mine[section] || {}), ...own[section] };
    if (own.items) {
      merged.items = { ...(mine.items || {}) };
      for (const [list, prices] of Object.entries(own.items)) merged.items[list] = { ...(mine.items?.[list] || {}), ...prices };
    }
    branchPrices[id] = merged;
  }
  return { ...out, branchPrices, bookingPrices: web };
}

/** How many prices a branch overrides (for the admin page). */
export function countBranchOverrides(entry) {
  if (!isPlainObject(entry)) return 0;
  const n = (o) => (isPlainObject(o) ? Object.keys(o).length : 0);
  return n(entry.session) + n(entry.prints) + BRANCH_ITEM_LISTS.reduce((s, l) => s + n(entry.items?.[l]), 0);
}
