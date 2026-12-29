import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  normalizePhone, maskPhone, buildSoftcopyMessage, waLink, parseSoftcopyFlow, readSoftcopyFlow,
  writeSoftcopyFlow, publicSoftcopyFlow, sendViaFonnte, createSoftcopyOutbox, OUTBOX_MAX_AGE_MS,
} from "../backend/softcopySend.js";
import { applyBranchToBranding } from "../backend/branch.js";
import { normalizeReviewInvite, reviewInviteAt, REVIEW_TEXT, REVIEW_TEXT_MAX } from "../backend/reviewInvite.js";

const tmpFile = (name) => path.join(fs.mkdtempSync(path.join(os.tmpdir(), "softcopy-")), name);

test("normalizePhone accepts the usual Indonesian forms", () => {
  for (const input of ["081234567890", "6281234567890", "+62 812-3456-7890", "81234567890"]) {
    assert.equal(normalizePhone(input), "6281234567890");
  }
});

test("normalizePhone rejects numbers that are not Indonesian mobiles", () => {
  for (const input of ["", "0212345678", "0812", "08123abc567", "12025550123"]) {
    assert.throws(() => normalizePhone(input));
  }
});

test("maskPhone keeps the first and last four digits", () => {
  assert.equal(maskPhone("6281234567890"), "0812****7890");
});

test("message uses the branding texts, the name and the link", () => {
  const msg = buildSoftcopyMessage({
    branding: { whatsapp: { headerGreeting: "Hai {customerName}", introText: "Ini fotonya.", instagramTag: "@studio", footerDisclaimer: "Simpan ya." } },
    customerName: "@dewa",
    link: "https://drive.google.com/x",
    now: new Date(2026, 0, 1, 9),
  });
  assert.match(msg, /^Hai dewa Selamat Pagi/);
  assert.match(msg, /\nhttps:\/\/drive\.google\.com\/x\n/);
  assert.match(msg, /@studio/);
  assert.match(msg, /Simpan ya\.$/);
  assert.equal(waLink("6281234567890", "a b&c"), "https://wa.me/6281234567890?text=a%20b%26c");
});

test("flow settings default to off and never expose the token", () => {
  assert.deepEqual(parseSoftcopyFlow(null), { askPhone: "off", method: "manual", gateway: { provider: "fonnte", token: "" } });
  const file = tmpFile("flow.json");
  assert.throws(() => writeSoftcopyFlow(file, { askPhone: "required", method: "gateway" }), /token/i);
  writeSoftcopyFlow(file, { askPhone: "required", method: "gateway", gateway: { token: "abcDEF123456" } });
  // An empty token on a later save keeps the saved one.
  writeSoftcopyFlow(file, { askPhone: "optional", gateway: { token: "" } });
  const flow = readSoftcopyFlow(file);
  assert.equal(flow.gateway.token, "abcDEF123456");
  assert.equal(flow.askPhone, "optional");
  assert.deepEqual(publicSoftcopyFlow(flow), { askPhone: "optional", method: "gateway", gateway: { provider: "fonnte", hasToken: true } });
  assert.equal(JSON.stringify(publicSoftcopyFlow(flow)).includes("abcDEF"), false);
});

test("sendViaFonnte posts the target and message with the token header", async () => {
  let seen;
  const fetchImpl = async (url, init) => {
    seen = { url, init };
    return { ok: true, json: async () => ({ status: true }) };
  };
  await sendViaFonnte({ token: "tok", phone: "6281234567890", message: "hi", fetchImpl });
  assert.equal(seen.url, "https://api.fonnte.com/send");
  assert.equal(seen.init.headers.Authorization, "tok");
  assert.equal(seen.init.body.get("target"), "6281234567890");
  const failing = async () => ({ ok: true, json: async () => ({ status: false, reason: "invalid token" }) });
  await assert.rejects(sendViaFonnte({ token: "x", phone: "62812", message: "m", fetchImpl: failing }), /invalid token/);
});

test("outbox waits for the link, retries failures and drops old messages", async () => {
  let clock = Date.parse("2026-12-01T10:00:00Z");
  const outbox = createSoftcopyOutbox(tmpFile("outbox.json"), { now: () => clock });
  outbox.add({ sessionId: "a", phone: "6281" });
  outbox.add({ sessionId: "b", phone: "6282" });
  const links = { a: "https://drive/a" };
  const done = [];
  let failB = true;
  const run = () => outbox.process({
    getLink: (id) => links[id] || "",
    send: async (item) => { if (item.sessionId === "b" && failB) throw new Error("offline"); },
    onDone: (item, r) => done.push([item.sessionId, r.status]),
  });

  assert.deepEqual(await run(), { sent: 1, waiting: 1, dropped: 0 });
  links.b = "https://drive/b";
  assert.deepEqual(await run(), { sent: 0, waiting: 1, dropped: 0 });
  assert.equal(outbox.list()[0].lastError, "offline");
  failB = false;
  assert.deepEqual(await run(), { sent: 1, waiting: 0, dropped: 0 });
  assert.deepEqual(done, [["a", "sent"], ["b", "sent"]]);

  outbox.add({ sessionId: "c", phone: "6283" });
  clock += OUTBOX_MAX_AGE_MS + 1;
  assert.deepEqual(await run(), { sent: 0, waiting: 0, dropped: 1 });
  assert.deepEqual(done.at(-1), ["c", "expired"]);
});

test("review invitation: off at first, only with a link, the same for every customer", () => {
  const message = (branding) => buildSoftcopyMessage({ branding, customerName: "Dewi", link: "https://drive.google.com/x" });
  const url = "https://maps.app.goo.gl/T";
  assert.equal(message({ reviewUrl: url }), message({}));
  assert.equal(message({ reviewInvite: { message: true } }), message({}));
  assert.equal(message({ reviewUrl: url, reviewInvite: { message: true } }), `${message({})}\n\n${REVIEW_TEXT}\n${url}`);
  assert.ok(message({ reviewUrl: url, reviewInvite: { message: true, text: "Cerita dong" } }).endsWith(`\n\nCerita dong\n${url}`));

  assert.equal(reviewInviteAt({ reviewUrl: url, reviewInvite: { message: true } }, "screen"), null);
  assert.deepEqual(reviewInviteAt({ reviewUrl: ` ${url} `, reviewInvite: { screen: true } }, "screen"), { text: REVIEW_TEXT, url });
  // The branch's own Maps place wins over the studio's.
  const branch = applyBranchToBranding({ reviewUrl: url, reviewInvite: { screen: true } }, { id: "ubud", name: "Ubud", reviewUrl: "https://maps.app.goo.gl/U" });
  assert.equal(reviewInviteAt(branch, "screen").url, "https://maps.app.goo.gl/U");

  assert.deepEqual(normalizeReviewInvite({ screen: "ya", message: true, text: "  a\n b " }), { screen: false, message: true, text: "a b" });
  assert.equal(normalizeReviewInvite({ text: "x".repeat(300) }).text.length, REVIEW_TEXT_MAX);
  assert.deepEqual(normalizeReviewInvite(null), { screen: false, message: false, text: "" });
});
