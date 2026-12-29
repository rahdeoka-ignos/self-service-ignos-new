import { THEME_PRESETS as SHARED_PRESETS, PRESET_INFO as SHARED_PRESET_INFO } from "../../backend/themePresets.js";

export type ThemePresetId =
  | "neo-brutalism"
  | "clean-minimal"
  | "luxury-wedding"
  | "dark-studio"
  | "woset-play"
  | "riso-zine"
  | "analog-archive"
  | "studio-cats"
  | "pocip-vector"
  | "custom";

export type BorderRadiusType = "none" | "sm" | "md" | "lg" | "full";
export type BorderWidthType = "none" | "thin" | "medium" | "thick";
export type ShadowStyleType = "none" | "soft" | "hard-offset" | "elevated";
export type FontFamilyType = "manrope" | "space-grotesk" | "poppins";

export interface KioskThemeConfig {
  presetId: ThemePresetId;
  name: string;
  assetPack: "none" | "woset-play" | "riso-zine" | "analog-archive" | "studio-cats" | "pocip-vector";
  // Colors
  backgroundColor: string;
  cardBackgroundColor: string;
  primaryColor: string;
  primaryTextColor: string;
  textColor: string;
  accentColor: string;
  borderColor: string;
  // Shapes & Effects
  borderRadius: BorderRadiusType;
  borderWidth: BorderWidthType;
  shadowStyle: ShadowStyleType;
  fontFamily: FontFamilyType;
  // Branding & Copywriting
  studioName: string;
  homeHeadline: string;
  homeSubheadline: string;
  logoUrl?: string;
  // Flow Toggles
  enableBonusTutorial: boolean;
  enableAddonsStep: boolean;
  enableStoryQuestion: boolean;
  freeEventMode: boolean;
  /** Staff take the payments on this kiosk; absent means yes. */
  kioskPayments?: boolean;
  /** Staff open and close the cash drawer (backend/till.js); absent means yes. */
  cashTill?: boolean;
  // Shortcut di pojok kiri bawah Home
  enableHomeAddonsShortcut: boolean;
  enableHomePasFotoShortcut: boolean;
}

// The values live in backend/themePresets.js so the kiosk server can apply a preset picked in the owner panel.
export const THEME_PRESETS = SHARED_PRESETS as Record<ThemePresetId, KioskThemeConfig>;

export type PresetInfo = { id: Exclude<ThemePresetId, "custom">; title: string; tag: string; description: string; thumbnail?: string };
export const PRESET_INFO = SHARED_PRESET_INFO as PresetInfo[];

