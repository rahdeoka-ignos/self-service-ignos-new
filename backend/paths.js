import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { markStarter, STARTER_TEMPLATES } from "./starter.js";

/** Folder holding the app's code: server.js, backend/, scripts/, public/ defaults, dist/. */
export const APP_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/**
 * Folder holding this machine's data: data/*.json, storage/, public/photos, templates, logos,
 * Google Drive credentials. Defaults to the app folder (running from a git checkout keeps working
 * as before). The desktop app sets POCIP_DATA_DIR to a folder outside the app, so an update can
 * replace the app without touching the data. The layout inside is the same either way.
 */
export const DATA_ROOT = process.env.POCIP_DATA_DIR ? path.resolve(process.env.POCIP_DATA_DIR) : APP_DIR;

export const dataPath = (...parts) => path.join(DATA_ROOT, ...parts);

/**
 * Files and folders a new data folder starts with, copied from the app when missing.
 * Not public/printers.json: the one in the repo is the developer studio's own printer, so a new
 * studio starts with no profiles (the server treats a missing file as an empty list).
 */
export const SEED_ENTRIES = [
  "public/templates",
  "public/kiosk-theme.json",
  "public/img/branding",
];

const isNewDataRoot = (dataRoot) => !fs.existsSync(path.join(dataRoot, "public/templates"))
  && !(fs.existsSync(path.join(dataRoot, "data")) && fs.readdirSync(path.join(dataRoot, "data")).some((f) => f.endsWith(".json")));

// A git checkout has public/; the desktop app only ships the build, where Vite put the same files at the top of dist/.
const inApp = (appDir, sources) => sources.flatMap((s) => [path.join(appDir, s), path.join(appDir, "dist", s.replace(/^public\//, ""))]).find((p) => fs.existsSync(p));

/** The neutral templates as this app version ships them, or undefined. */
export const starterTemplatesDir = (appDir = APP_DIR) => inApp(appDir, [STARTER_TEMPLATES]);

/**
 * Give a fresh data folder the default templates and kiosk theme. Never
 * overwrites: anything already in the data folder is the studio's own. No-op when the data
 * folder is the app folder. A brand-new folder gets the neutral templates of backend/starter.js; one that
 * was in use and only misses its templates gets the ones it had.
 */
export function seedDataRoot({ appDir = APP_DIR, dataRoot = DATA_ROOT, entries = SEED_ENTRIES } = {}) {
  if (path.resolve(appDir) === path.resolve(dataRoot)) return [];
  const isNew = isNewDataRoot(dataRoot);
  fs.mkdirSync(path.join(dataRoot, "data"), { recursive: true });
  const copied = [];
  for (const entry of entries) {
    const sources = isNew && entry === "public/templates" ? [STARTER_TEMPLATES, entry] : [entry];
    const from = inApp(appDir, sources);
    const to = path.join(dataRoot, entry);
    if (!from || fs.existsSync(to)) continue;
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.cpSync(from, to, { recursive: true });
    if (entry === "public/kiosk-theme.json") neutralizeSeedTheme(to);
    copied.push(entry);
  }
  if (isNew) markStarter(dataRoot);
  return copied;
}

/**
 * The theme file in the repo is the developer studio's own (name, logo). A new studio starts with a
 * neutral name until it fills Admin → Identitas Studio, which also writes the name into the theme.
 */
export const SEED_STUDIO_NAME = "NAMA STUDIO";
function neutralizeSeedTheme(file) {
  try {
    const theme = JSON.parse(fs.readFileSync(file, "utf8"));
    fs.writeFileSync(file, JSON.stringify({ ...theme, studioName: SEED_STUDIO_NAME, logoUrl: "" }, null, 2), "utf8");
  } catch {} // unreadable seed: the server falls back to its defaults
}
