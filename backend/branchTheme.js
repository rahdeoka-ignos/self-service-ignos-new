// Tema per cabang. The kiosk theme document (public/kiosk-theme.json, synced as `kiosk_theme`)
// keeps ONE base theme. The owner panel may give a branch its own look, home texts and flow
// switches on top of it, in the same document so the cloud sync merges them per branch and field:
//
//   "branchThemes": {
//     "tabanan": {
//       "presetId": "riso-zine", "backgroundColor": "#…", …      // look (whole group)
//       "homeHeadline": "…", "homeSubheadline": "…",              // texts (whole group)
//       "freeEventMode": false, "enableAddonsStep": true, …       // flow (whole group)
//       "presetRequest": { "id": "riso-zine", "at": 1764… }        // a style picked in the panel
//     }
//   }
//
// The studio's name and logo stay the same everywhere (Identitas Studio). A kiosk shows its own
// branch's theme; kiosks older than this feature ignore the field and show the base theme.
import { LOOK_FIELDS, applyPresetRequest } from "./themePresetRequest.js";

export const THEME_GROUPS = {
  look: LOOK_FIELDS,
  texts: ["homeHeadline", "homeSubheadline"],
  flow: ["freeEventMode", "kioskPayments", "cashTill", "enableAddonsStep", "enableStoryQuestion", "enableBonusTutorial", "enableHomeAddonsShortcut", "enableHomePasFotoShortcut"],
};
const FLAG_FIELDS = new Set(THEME_GROUPS.flow);
const NUMBER_FIELDS = new Set(["borderWidth"]);
const SAFE_KEY = /^[\p{L}\p{N}][\p{L}\p{N}_.-]{0,79}$/u;
const isPlainObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

function cleanValue(field, value) {
  if (FLAG_FIELDS.has(field)) return typeof value === "boolean" ? value : undefined;
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value !== "string") return undefined;
  if (NUMBER_FIELDS.has(field) && value.trim() !== "" && Number.isFinite(Number(value))) return value;
  return value.slice(0, field === "homeSubheadline" ? 160 : 120);
}

/** One branch's own theme: known fields with sane values; undefined when it has none. */
export function cleanBranchTheme(entry) {
  if (!isPlainObject(entry)) return undefined;
  const out = {};
  for (const fields of Object.values(THEME_GROUPS)) {
    for (const f of fields) {
      if (entry[f] === undefined || entry[f] === null) continue;
      const v = cleanValue(f, entry[f]);
      if (v !== undefined) out[f] = v;
    }
  }
  const req = entry.presetRequest;
  if (isPlainObject(req) && typeof req.id === "string" && Number.isFinite(Number(req.at))) out.presetRequest = { id: req.id.slice(0, 60), at: Number(req.at) };
  if (Number.isFinite(Number(entry.presetAppliedAt)) && Number(entry.presetAppliedAt) > 0) out.presetAppliedAt = Number(entry.presetAppliedAt);
  return Object.keys(out).length ? out : undefined;
}

/** All branches' own themes, cleaned; undefined when no branch has one. */
export function normalizeBranchThemes(raw) {
  if (!isPlainObject(raw)) return undefined;
  const out = {};
  for (const [id, entry] of Object.entries(raw)) {
    if (!SAFE_KEY.test(id)) continue;
    const clean = cleanBranchTheme(entry);
    if (clean) out[id] = clean;
  }
  return Object.keys(out).length ? out : undefined;
}

/** Which groups (look, texts, flow) a branch sets itself. */
export function groupsOf(entry) {
  if (!isPlainObject(entry)) return [];
  return Object.entries(THEME_GROUPS).filter(([, fields]) => fields.some((f) => entry[f] !== undefined)).map(([g]) => g);
}

/**
 * The theme a kiosk of this branch shows: the base theme with the branch's own fields on top.
 * Returns { theme, groups }: `theme` without branchThemes, `groups` the parts the branch sets.
 */
export function applyBranchTheme(doc, branchId) {
  const { branchThemes, ...base } = doc || {};
  const own = branchId ? normalizeBranchThemes(branchThemes)?.[branchId] : undefined;
  if (!own) return { theme: base, groups: [] };
  const fields = Object.values(THEME_GROUPS).flat();
  const theme = { ...base };
  for (const f of fields) if (own[f] !== undefined) theme[f] = own[f];
  return { theme, groups: groupsOf(own) };
}

/**
 * Admin → Tema & Alur Kiosk saves what it shows. On a computer whose branch has its own part of the
 * theme (set in the owner panel), that part of the save goes to the branch; the rest to the base.
 */
export function splitThemeSave(doc, body, branchId) {
  const { branchThemes: _ignored, branchTheme: _info, ...incoming } = body || {};
  const current = doc || {};
  const all = normalizeBranchThemes(current.branchThemes) || {};
  const own = branchId ? all[branchId] : undefined;
  const ownGroups = new Set(groupsOf(own));
  const next = { ...current, ...incoming };
  if (own && ownGroups.size) {
    const entry = { ...own };
    for (const g of ownGroups) {
      for (const f of THEME_GROUPS[g]) {
        if (!(f in incoming)) continue;
        entry[f] = incoming[f];
        next[f] = current[f]; // the base keeps its own value
      }
    }
    all[branchId] = cleanBranchTheme(entry) || entry;
  }
  if (Object.keys(all).length) next.branchThemes = all;
  else delete next.branchThemes;
  return next;
}

/**
 * A theme document from the cloud: styles picked in the panel (for the base or for a branch) are
 * applied with this kiosk's preset values. `resolved` when any request was found.
 */
export function applyAllPresetRequests(doc) {
  const base = applyPresetRequest(doc);
  let resolved = base.resolved;
  const theme = { ...base.theme };
  const all = normalizeBranchThemes(theme.branchThemes);
  if (all) {
    for (const [id, entry] of Object.entries(all)) {
      const r = applyPresetRequest(entry);
      if (r.resolved) resolved = true;
      all[id] = r.theme;
    }
    theme.branchThemes = all;
  } else {
    delete theme.branchThemes;
  }
  return { theme, resolved };
}
