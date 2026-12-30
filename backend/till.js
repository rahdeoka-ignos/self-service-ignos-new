// Buka & tutup kasir: one cash drawer per branch, shared by every booth and the studio's Kasir web.
//
// Staff open the drawer with the money in it, note cash that goes in or out for another reason, and count it
// at the end, on any booth. The owner server keeps the drawer and calculates what should be in it
// (ignos-notify app/Support/Till.php, /api/v1/till), because only it hears about all the cash.
//
// What staff do is an event with an id and a time of its own, kept in data/till.json until the server has
// answered: without internet everything still works and is sent later; only the difference has to wait.
import crypto from "node:crypto";
import fs from "node:fs";
import { writeJsonAtomic } from "./safety.js";
import { targetOf } from "./transactionSync.js";

const TIMEOUT_MS = 6_000;
const TOKEN_HEADER = "X-Pocip-Token";
const MAX_AMOUNT = 1_000_000_000;
const MAX_NAMES = 6;

const text = (v, max) => (typeof v === "string" ? v.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, max) : "");
const amountOf = (v) => (Number.isInteger(v) && v >= 0 && v <= MAX_AMOUNT ? v : null);
const refuse = (message) => { throw Object.assign(new Error(message), { status: 400 }); };

/** The drawer as the server last told it, with what is still waiting to be sent. */
export function tillView(state) {
  let { shift, last } = state;
  for (const e of state.queue) {
    if (e.type === "open" && !shift) shift = { id: e.id, at: e.at, by: e.by, booth: null, amount: e.amount, moves: [] };
    else if (e.type === "move" && shift && !shift.moves.some((m) => m.id === e.id)) shift = { ...shift, moves: [...shift.moves, { id: e.id, kind: e.kind, amount: e.amount, reason: e.reason, by: e.by, at: e.at }] };
    else if (e.type === "close" && shift) { last = { at: e.at, by: e.by, left: e.left }; shift = null; }
  }
  return { shift, last };
}

/**
 * Is the open drawer still to be closed? "today" from the branch's closing time on (`closes`, told by the owner server),
 * "earlier" when it was opened on another day. A drawer opened without internet has no closing time yet.
 */
export function tillLate(shift, now) {
  if (!shift) return null;
  if (new Date(shift.at).toDateString() !== now.toDateString()) return "earlier";
  return shift.closes && now >= new Date(shift.closes) ? "today" : null;
}

/**
 * @param {{ file: string, getConfig: () => {url: string, token: string}|null, getBooth: () => string,
 *   sendSales?: () => Promise<void>, fetchImpl?: typeof fetch, now?: () => Date, log?: Console }} o
 * sendSales: sends this computer's newest payments first, so they are in the calculation.
 */
export function createTill({ file, getConfig, getBooth, sendSales = async () => {}, fetchImpl = fetch, now = () => new Date(), log = console }) {
  const config = () => { const c = getConfig(); return c?.url && c?.token ? c : null; };
  const empty = () => ({ target: config() ? targetOf(config()) : null, known: false, shift: null, last: null, queue: [], firstCount: null, names: [], offline: false, notice: null });
  // Another branch or server has another drawer: what is here is about the old one.
  const read = () => {
    const none = empty();
    try {
      const s = JSON.parse(fs.readFileSync(file, "utf8"));
      return s?.target === none.target && Array.isArray(s.queue) ? { ...none, ...s } : none;
    } catch { return none; }
  };
  const write = (state) => writeJsonAtomic(file, state);

  /** The server's answer, or null when it could not be asked. */
  async function call(method, path, body) {
    const c = config();
    if (!c) return null;
    try {
      const res = await fetchImpl(`${c.url}/api/v1${path}`, { method, headers: { [TOKEN_HEADER]: c.token, Accept: "application/json", ...(body ? { "Content-Type": "application/json" } : {}) },
        body: body && JSON.stringify(body), signal: AbortSignal.timeout(TIMEOUT_MS) });
      return { status: res.status, data: await res.json().catch(() => null) };
    } catch { return null; }
  }

  const WHY = {
    already_open: (s) => `Kasir sudah dibuka${s.shift ? ` ${s.shift.by}` : ""} di komputer lain. Hitungan dari komputer ini tidak dipakai.`,
    already_closed: () => "Kasir sudah ditutup di komputer lain. Hitungan dari komputer ini tidak dipakai.",
    not_open: () => "Kasir sedang tidak dibuka, jadi catatan ini tidak dipakai.",
    invalid: () => "Catatan kasir tidak diterima server. Coba lagi.",
  };

  /** Sends what is waiting and reads the drawer. One at a time, so an answer never overwrites a newer one. */
  let line = Promise.resolve();
  function sync() {
    const job = line.then(async () => {
      const { queue, target } = read();
      const sent = queue.slice(0, 50);
      const reply = await (sent.length ? call("POST", "/till", { booth: getBooth(), events: sent }) : call("GET", "/till"));
      const state = read();
      if (!config() || state.target !== target) return {};
      if (reply?.status === 404) { write({ ...state, known: false, offline: false }); return {}; } // a server from before this feature
      if (reply?.status !== 200 || !reply.data?.success || !("shift" in reply.data)) {
        if (!state.offline) { log.warn(`[kasir] ${reply?.data?.error || "Server owner tidak bisa dihubungi."}`); write({ ...state, offline: true }); }
        return null;
      }
      const { shift, last, results = {} } = reply.data;
      const next = { ...state, known: true, offline: false, shift, last, queue: state.queue.filter((e) => !sent.some((x) => x.id === e.id)) };
      const problem = sent.map((e) => WHY[results[e.id]]).find(Boolean);
      if (problem) next.notice = problem(next);
      if (next.firstCount && next.firstCount.shift !== shift?.id) next.firstCount = null;
      write(next);
      return results;
    });
    line = job.catch((err) => log.error("[kasir]", err.message));
    return job;
  }

  /** Keeps the event and sends it. Throws with the reason when the server says no at once. */
  async function act(event, by) {
    const e = { id: crypto.randomUUID(), at: now().toISOString(), by, ...event };
    const state = read();
    write({ ...state, notice: null, queue: [...state.queue, e], names: [by, ...state.names.filter((n) => n.toLowerCase() !== by.toLowerCase())].slice(0, MAX_NAMES) });
    const results = await sync();
    if (WHY[results?.[e.id]]) {
      const after = read();
      write({ ...after, notice: null });
      throw Object.assign(new Error(WHY[results[e.id]](after)), { status: 409 });
    }
    return status();
  }

  const person = (v) => text(v, 60) || refuse("Tulis nama staf dulu.");
  const money = (v, label) => amountOf(v) ?? refuse(`${label} belum benar.`);
  const opened = () => tillView(read()).shift || refuse("Kasir belum dibuka.");

  /** `available`: this branch has a drawer on the owner server. `waiting`: events not sent yet. */
  function status() {
    const s = read();
    const view = tillView(s);
    return { available: Boolean(config() && s.known), ...view, late: tillLate(view.shift, now()), waiting: s.queue.length, offline: s.offline, names: s.names, notice: s.notice };
  }

  return {
    status,
    refresh: () => sync().then(status),
    /** Something waits to be sent (asked every minute, so an evening without internet arrives by itself). */
    waiting: () => Boolean(config() && read().queue.length),
    async open({ by, amount }) {
      const name = person(by);
      const cash = money(amount, "Uang di laci");
      if (tillView(read()).shift) refuse("Kasir sudah dibuka.");
      return act({ type: "open", amount: cash }, name);
    },
    async move({ by, kind, amount, reason }) {
      const name = person(by);
      const cash = money(amount, "Jumlahnya");
      const why = text(reason, 120);
      if (!cash) refuse("Isi jumlahnya.");
      if (!["in", "out"].includes(kind)) refuse("Pilih uang masuk atau keluar.");
      if (why.length < 3) refuse("Tulis keterangannya dulu.");
      return act({ type: "move", shift: opened().id, kind, amount: cash, reason: why }, name);
    },
    /**
     * What should be in the drawer, only after a count: { totals } or { totals: null } without a connection. The first count is
     * remembered. `reveal` false (staff): { hidden: true }, because whoever knows the difference can count until it fits.
     */
    async check({ counted }, { reveal = true } = {}) {
      const cash = money(counted, "Hitungan uang");
      const shift = opened();
      const state = read();
      if (state.firstCount?.shift !== shift.id) write({ ...state, firstCount: { shift: shift.id, counted: cash } });
      await Promise.race([sendSales().catch(() => {}), new Promise((done) => { setTimeout(done, TIMEOUT_MS).unref?.(); })]); // staff are waiting
      const reached = (await sync()) !== null;
      if (reached && tillView(read()).shift?.id !== shift.id) refuse("Kasir sudah ditutup di komputer lain.");
      if (!reveal) return { totals: null, hidden: true };
      if (!reached) return { totals: null };
      const reply = await call("GET", "/till/expected");
      return { totals: reply?.status === 200 && reply.data?.shift === shift.id ? reply.data.totals : null };
    },
    async close({ by, counted, left, note }) {
      const name = person(by);
      const cash = money(counted, "Hitungan uang");
      const stays = money(left, "Uang yang ditinggal");
      if (stays > cash) refuse("Uang yang ditinggal lebih besar dari isi laci.");
      const shift = opened();
      const first = read().firstCount;
      return act({ type: "close", shift: shift.id, counted: cash, left: stays, note: text(note, 200) || null, ...(first?.shift === shift.id && first.counted !== cash ? { firstCounted: first.counted } : {}) }, name);
    },
    dismiss() { write({ ...read(), notice: null }); return status(); },
  };
}
