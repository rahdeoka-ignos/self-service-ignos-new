import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import express from "express";
import { askBooth, bookingPlaces, BILL_ACTIONS, cleanUse, describeUse, refusal } from "../backend/boothDesk.js";
import { createBoothRegistry } from "../backend/boothStatus.js";
import { buildOwnerReport } from "../backend/ownerReport.js";
import { HUB_TOKEN_HEADER } from "../backend/printHub.js";
import { createAdminSessions, staffMayCall } from "../backend/security.js";

const home = { busy: false, screen: "Beranda" };
const inSession = { busy: true, screen: "Pilih template" };
const dewi = { name: "Dewi", booking: { id: 7 } };
const session = (o = {}) => ({ source: "kiosk", customerName: "Dewi", ...o });

test("a booth is empty, waits for its customer, or is in use", () => {
  assert.deepEqual(describeUse({ screen: home, customer: { name: "" } }), { state: "ready", name: "", screen: null, bookings: [] });
  // Photos arrived and nobody touched the screen yet: that was a free booth before.
  assert.deepEqual(describeUse({ screen: home, customer: dewi }), { state: "waiting", name: "Dewi", screen: null, bookings: [{ id: 7, state: "waiting", paid: false }] });
  assert.deepEqual(describeUse({ screen: inSession, customer: dewi }), { state: "used", name: "Dewi", screen: "Pilih template", bookings: [{ id: 7, state: "used", paid: false }] });
  assert.equal(describeUse({ screen: home, customer: { name: "" }, receiving: true }).state, "receiving");
});

test("after the session the booth is ready by itself, and its booking stays known", () => {
  const sessions = [session({ booking: { id: 7 } }), session({ booking: { id: 5 }, payment: { method: "cash" } }), session({ source: "cashier", booking: { id: 4 } }), session()];
  const lastPage = describeUse({ screen: { busy: true, screen: "Selesai" }, customer: { name: "" }, sessions });
  assert.equal(lastPage.state, "used");
  assert.equal(lastPage.name, "Dewi"); // the gallery is empty, the name comes from the session just saved
  const after = describeUse({ screen: home, customer: { name: "" }, sessions });
  assert.equal(after.state, "ready");
  assert.equal(after.name, "");
  assert.deepEqual(after.bookings, [{ id: 7, state: "done", paid: false }, { id: 5, state: "done", paid: true }]);
});

test("only an empty booth takes photos, except more photos for the customer who waits there", () => {
  const use = (o) => describeUse({ screen: home, customer: dewi, ...o });
  assert.equal(refusal(describeUse({ screen: home, customer: { name: "" } }), {}), null);
  assert.match(refusal(use(), { customerName: "Rani" }).error, /Foto Dewi masih menunggu/);
  assert.ok(refusal(use(), { customerName: "Rani", clearExisting: false }));
  assert.ok(refusal(use(), { customerName: "Dewi" })); // would replace the photos
  assert.equal(refusal(use(), { customerName: " dewi ", clearExisting: false }), null);
  const busy = refusal(use({ screen: inSession }), { customerName: "Dewi", clearExisting: false });
  assert.match(busy.error, /dipakai Dewi \(layar Pilih template\)/);
  assert.equal(busy.screen, "Pilih template");
  assert.ok(refusal(use({ receiving: true }), { customerName: "Dewi", clearExisting: false }));
});

test("a booking shows where it is; a customer who is there now goes before a finished session", () => {
  const places = bookingPlaces([
    { name: "Booth 1", use: { bookings: [{ id: 7, state: "done", paid: false }, { id: 8, state: "waiting", paid: false }] } },
    { name: "Booth 2", use: { bookings: [{ id: 7, state: "used", paid: false }] } },
    { name: "Booth lama", use: null },
  ]);
  assert.deepEqual(places.get(7), { booth: "Booth 2", state: "used", paid: false });
  assert.deepEqual(places.get(8), { booth: "Booth 1", state: "waiting", paid: false });
  assert.equal(places.get(9), undefined);
});

test("what a booth reports is checked, and never reaches the owner server", () => {
  assert.equal(cleanUse(undefined), null);
  assert.equal(cleanUse({ state: "apa saja" }), null);
  assert.deepEqual(cleanUse({ state: "used", name: "  Dewi\n", screen: "x".repeat(99), bookings: [{ id: "7" }, { id: 7, state: "?" }, null], lain: 1 }),
    { state: "used", name: "Dewi", screen: "x".repeat(40), bookings: [{ id: 7, state: "done", paid: false }] });
  const registry = createBoothRegistry();
  registry.report({ hostname: "mac-1", role: "kiosk", use: describeUse({ screen: home, customer: dewi }) });
  registry.report({ hostname: "mac-2", role: "kiosk" }); // 1.0.34
  const [one, two] = ["mac-1", "mac-2"].map((h) => registry.list().find((b) => b.hostname === h));
  assert.equal(one.use.state, "waiting");
  assert.equal(two.use, null);
  assert.doesNotMatch(JSON.stringify(buildOwnerReport({ source: {}, booths: registry.list(), printerStatus: null })), /Dewi/);
});

test("the hub asks a booth with its token and passes on the booth's words", async (t) => {
  const app = express();
  app.use(express.json());
  app.use(express.raw({ type: "application/pdf" }));
  app.get("/api/print-hub/use", (req, res) => (req.headers[HUB_TOKEN_HEADER] === "rahasia" ? res.json({ success: true, use: { state: "ready" } }) : res.status(401).json({ success: false, error: "Token beda." })));
  app.post("/api/print-hub/photos/clear", (req, res) => res.status(409).json({ success: false, error: "Booth sedang menyimpan foto customer." }));
  app.post("/api/print-hub/session-bill/x/receipt", (req, res) => res.json({ success: true, bytes: req.body.length, type: req.headers["content-type"] }));
  const server = app.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  t.after(() => server.close());
  const url = `http://127.0.0.1:${server.address().port}`;
  assert.equal((await askBooth({ url, token: "rahasia", route: "use" })).use.state, "ready");
  await assert.rejects(askBooth({ url, token: "salah", route: "use" }), (e) => e.status === 502 && /Token beda/.test(e.message));
  await assert.rejects(askBooth({ url, token: "rahasia", route: "photos/clear", method: "POST", body: {} }), (e) => e.status === 409 && /menyimpan foto/.test(e.message));
  const kept = await askBooth({ url, token: "rahasia", route: "session-bill/x/receipt", method: "POST", body: Buffer.from("%PDF-1.4"), raw: true });
  assert.deepEqual(kept, { status: 200, body: { success: true, bytes: 8, type: "application/pdf" } });
  await assert.rejects(askBooth({ url: null, token: "rahasia", route: "use" }), /Alamat booth/);
  await assert.rejects(askBooth({ url: "http://127.0.0.1:1", token: "rahasia", route: "use" }), /tidak bisa dihubungi/);
});

test("staff may use the cashier's booth routes; a booth opens them for the hub token only", () => {
  const id = "KIOSK-00000000-0000-4000-8000-000000000000";
  for (const r of ["GET /booth-sessions", `GET /booth-bill/mac-1/${id}`, `POST /booth-bill/mac-1/${id}/pay`, "POST /photo-send/mac-1/clear"]) assert.equal(staffMayCall(r), true, r);
  const passes = (method, path) => {
    let next = false;
    const res = { status: () => res, json: () => res };
    createAdminSessions().middleware({ method, path, headers: {} }, res, () => { next = true; });
    return next;
  };
  for (const [m, p] of [["GET", "/booth-sessions"], ["POST", `/booth-bill/mac-1/${id}/pay`], ["POST", "/photo-send/mac-1/clear"]]) assert.equal(passes(m, p), false, p);
  // These pass the PIN check, so each must ask for the hub token in server.js.
  const server = fs.readFileSync(new URL("../server.js", import.meta.url), "utf8");
  for (const [m, p] of [["GET", "/print-hub/use"], ["POST", "/print-hub/photos/clear"], ["GET", "/print-hub/sessions"]]) {
    assert.equal(passes(m, p), true, p);
    assert.ok(server.includes(`app.${m.toLowerCase()}("/api${p}", requireBoothOfHub,`), p);
  }
  assert.equal(passes("POST", `/print-hub/session-bill/${id}/pay`), true);
  assert.ok(server.includes("session-bill(?=\\/)/, requireBoothOfHub, (req, res, next) => {"));
  assert.ok(!BILL_ACTIONS.includes("delete"));
});
