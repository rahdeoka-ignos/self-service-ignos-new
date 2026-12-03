// A style (preset) picked in the owner panel travels to the kiosks as a request inside the synced
// kiosk theme: { presetRequest: { id, at } }. Each kiosk applies it with its own preset values
// (backend/themePresets.js), so the panel never needs a copy of them. Only the look changes: the
// studio's name and logo, the home texts and the flow switches (free event mode!) stay as they are.
//
// `presetAppliedAt` remembers the newest request applied, so an old copy of a request (from a kiosk
// that has not updated yet) is dropped instead of being applied again.
import { THEME_PRESETS, PRESET_INFO } from "./themePresets.js";

export const LOOK_FIELDS = [
  "presetId", "name", "assetPack",
  "backgroundColor", "cardBackgroundColor", "primaryColor", "primaryTextColor", "textColor", "accentColor", "borderColor",
  "borderRadius", "borderWidth", "shadowStyle", "fontFamily",
];

/**
 * Returns { theme, resolved }: the theme to save, and whether a request was found (applied or
 * dropped), so the result is sent back to the server and the panel stops showing "menunggu kiosk".
 */
export function applyPresetRequest(theme) {
  if (!theme || typeof theme !== "object" || !("presetRequest" in theme)) return { theme, resolved: false };
  const { presetRequest: request, ...rest } = theme;
  const preset = request && typeof request.id === "string" && request.id !== "custom" && Object.hasOwn(THEME_PRESETS, request.id)
    ? THEME_PRESETS[request.id] : null;
  const at = Number(request?.at);
  if (!preset || !Number.isFinite(at) || at <= Number(rest.presetAppliedAt || 0)) return { theme: rest, resolved: true };
  const look = Object.fromEntries(LOOK_FIELDS.map((f) => [f, preset[f]]));
  return { theme: { ...rest, ...look, presetAppliedAt: at }, resolved: true };
}

/** What the owner panel shows to choose from: names and a few colours, no values to copy. */
export function presetCatalog() {
  return PRESET_INFO.map(({ id, title, tag, description }) => {
    const p = THEME_PRESETS[id];
    return { id, title, tag, description, colors: [p.backgroundColor, p.primaryColor, p.accentColor, p.textColor], font: p.fontFamily };
  });
}
