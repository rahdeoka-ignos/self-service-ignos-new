// Foto kenangan: staff pick one photo of a member's visit, for the recap at the end of the year.
//
// Only a small copy leaves this computer: WebP, 1920 px on its long side, quality 82, without camera data
// (data/keepsakes/<session>.webp). The original stays where it is. The booking web keeps the photo with the
// visit, and a visit exists only after its receipt, so the copy waits here until then.
// On the session: keepsake = { file, state: waiting | saved | none, sentFor }.
//   sentFor: the receipt or booking the web answered for. A cancelled receipt takes the visit and its photo
//   away in the web, and the next receipt gets the photo again.
import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { childPath } from "./safety.js";

export const KEEP_DAYS = 14;
export const PAGE = 12;
const IMAGE = /\.(jpe?g|png|webp)$/i;
const DAY = 86_400_000;
/** The web said "not yet": staff there still has to say who this is. The photo is not sent again every minute. */
const WAIT_MS = 10 * 60_000;

/** Is this a visit that can have a keepsake photo? Not Pas Foto, only add-ons, or an addition to a session. */
export function hasKeepsake(session, services = []) {
  if (session.source !== "kiosk" || session.addonsOnly || session.extraOf) return false;
  if ((session.booking?.kind ?? services.find((s) => s.id === session.serviceId)?.kind) === "pasfoto") return false;
  return !["none", "off"].includes(session.member?.state);
}

/** The small copy that is sent. */
export const smallCopy = (file) => sharp(file).rotate().resize({ width: 1920, height: 1920, fit: "inside", withoutEnlargement: true }).webp({ quality: 82 }).toBuffer();
const thumb = async (file) => `data:image/webp;base64,${(await sharp(file).rotate().resize({ width: 320, height: 320, fit: "inside" }).webp({ quality: 70 }).toBuffer()).toString("base64")}`;

/**
 * @param {{ dir: string, photosDir: (session: object) => string|null, getSessions: () => object[], updateSession: (id: string, changes: object) => void,
 *   send: (body: { token?: string, booking?: number, photo: string }) => Promise<"saved"|"wait"|"none"|null>, isOpen: (bookingId: number) => boolean,
 *   now?: () => number, log?: Console }} o
 * send: null when the web could not be asked. isOpen: does this booking still wait for its receipt?
 */
export function createKeepsakes({ dir, photosDir, getSessions, updateSession, send, isOpen, now = Date.now, log = console }) {
  const copyOf = (id) => childPath(dir, `${id}.webp`);
  const find = (id) => getSessions().find((s) => s.id === id);

  /** The camera photos of a session, without the prints made from them. */
  function photos(session) {
    const from = photosDir(session);
    if (!from) return [];
    try {
      let prints = session.printFiles;
      try { prints = JSON.parse(fs.readFileSync(path.join(from, "session_info.json"), "utf8")).printFiles; } catch {}
      const made = new Set(prints || []);
      return fs.readdirSync(from).filter((f) => !f.startsWith(".") && IMAGE.test(f) && !made.has(f)).sort((a, b) => a.localeCompare(b, "en", { numeric: true })).map((name) => ({ name, path: path.join(from, name) }));
    } catch { return []; }
  }

  /** One page of small pictures to choose from. A photo that cannot be read is left out. */
  async function page(session, offset = 0) {
    const all = photos(session);
    const from = Number.isInteger(offset) && offset > 0 ? offset : 0;
    const made = await Promise.all(all.slice(from, from + PAGE).map(async (p) => {
      try { return { name: p.name, image: await thumb(p.path) }; } catch { return null; }
    }));
    return { photos: made.filter(Boolean), total: all.length, next: from + PAGE < all.length ? from + PAGE : null };
  }

  /** For the screens. After a cancelled receipt the photo waits for the next one. */
  const stateOf = (s) => (!s.keepsake ? "empty" : s.keepsake.sentFor && s.keepsake.sentFor === visitOf(s)?.key ? s.keepsake.state : "waiting");

  async function choose(session, name) {
    const photo = photos(session).find((p) => p.name === name);
    if (!photo) throw new Error("Foto ini sudah tidak ada di komputer booth.");
    let small;
    try { small = await smallCopy(photo.path); } catch { throw new Error("Foto ini tidak bisa dibaca. Pilih foto lain."); }
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(copyOf(session.id), small);
    updateSession(session.id, { keepsake: { file: name, state: "waiting", sentFor: null } });
    return process();
  }

  /** What the web knows this visit by, or null while there is no receipt yet. */
  function visitOf(s) {
    const token = s.payment?.body?.token;
    if (token && s.payment.status === "sent") return { key: token, ask: { token } };
    // The receipt was made in Kasir web.
    if (s.booking && (s.payment ? s.payment.status === "manual" : !isOpen(s.booking.id))) return { key: `booking-${s.booking.id}`, ask: { booking: s.booking.id } };
    return null;
  }

  const later = new Map();
  async function sendWaiting() {
    for (const { id } of getSessions().filter((s) => s.keepsake)) {
      const s = find(id);
      const visit = s?.keepsake && visitOf(s);
      if (!visit || s.keepsake.sentFor === visit.key || (later.get(id + visit.key) ?? 0) > now() || !fs.existsSync(copyOf(id))) continue;
      const photo = fs.readFileSync(copyOf(id)).toString("base64");
      const answer = await send({ ...visit.ask, photo });
      if (answer === null) return; // the web cannot be asked: the rest waits as well
      if (answer === "wait") { later.set(id + visit.key, now() + WAIT_MS); continue; }
      const latest = find(id)?.keepsake;
      // Another photo was chosen while this one was on its way.
      if (latest?.file === s.keepsake.file) updateSession(id, { keepsake: { ...latest, state: answer, sentFor: visit.key } });
    }
  }

  /** Copies are kept a while, because a cancelled receipt needs its photo again. */
  function clean() {
    let files = [];
    try { files = fs.readdirSync(dir); } catch { return; }
    for (const f of files) {
      try { if (now() - fs.statSync(path.join(dir, f)).mtimeMs > KEEP_DAYS * DAY) fs.unlinkSync(path.join(dir, f)); } catch {}
    }
  }

  let running = Promise.resolve();
  function process() {
    running = running.then(sendWaiting).then(clean).catch((err) => log.error("[Kenangan]", err.message));
    return running;
  }

  return { page, choose, process, stateOf };
}
