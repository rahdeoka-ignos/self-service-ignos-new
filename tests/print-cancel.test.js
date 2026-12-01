import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { normalizeCancelRequest, windowsCancelScript, cupsCancelArgs, cancelMessage } from "../backend/printCancel.js";
import { cancelHubJobs, HUB_TOKEN_HEADER } from "../backend/printHub.js";

const PRINTERS = ["EPSON L8050 Series", "Microsoft Print to PDF"];

test("a cancel request names a printer on this computer and optional job ids", () => {
  assert.deepEqual(normalizeCancelRequest({ printerName: "epson l8050 series" }, PRINTERS), { printerName: "EPSON L8050 Series", jobIds: [] });
  assert.deepEqual(normalizeCancelRequest({ printerName: "EPSON L8050 Series", jobIds: [7, 7, 9] }, PRINTERS), { printerName: "EPSON L8050 Series", jobIds: [7, 9] });
  assert.match(normalizeCancelRequest({}, PRINTERS).error, /Pilih printer/);
  assert.match(normalizeCancelRequest({ printerName: "Kantor HP" }, PRINTERS).error, /tidak ditemukan/);
  assert.match(normalizeCancelRequest({ printerName: "EPSON L8050 Series", jobIds: ["1; rm"] }, PRINTERS).error, /tidak valid/);
  assert.match(normalizeCancelRequest({ printerName: "EPSON L8050 Series", jobIds: [-1] }, PRINTERS).error, /tidak valid/);
});

test("the printer name never reaches PowerShell as code", () => {
  const evil = "EPSON'; Remove-Item C:\\ -Recurse; '";
  const script = windowsCancelScript(evil, [3, 4]);
  assert.equal(script.includes("Remove-Item C:"), false);
  assert.ok(script.includes(Buffer.from(evil, "utf8").toString("base64")));
  assert.match(script, /\$ids = @\(3,4\)/);
  assert.match(windowsCancelScript("EPSON L8050 Series"), /\$ids = @\(\)/);
});

test("CUPS cancels one queue: all jobs or the chosen ones", () => {
  assert.deepEqual(cupsCancelArgs("EPSON_L8050_Series"), ["-a", "EPSON_L8050_Series"]);
  assert.deepEqual(cupsCancelArgs("EPSON_L8050_Series", [12, 13]), ["EPSON_L8050_Series-12", "EPSON_L8050_Series-13"]);
});

test("staff get a clear result message", () => {
  assert.equal(cancelMessage({ printerName: "EPSON", cancelled: 0 }), 'Tidak ada antrean di printer "EPSON".');
  assert.equal(cancelMessage({ printerName: "EPSON", cancelled: 3 }), '3 cetakan di "EPSON" dibatalkan.');
  assert.match(cancelMessage({ printerName: "EPSON", cancelled: 2, failed: 1, remaining: 1 }), /1 gagal.*Administrator.*1 masih tampil/);
});

test("a booth that prints on the print hub asks the hub to cancel, with the hub token", async () => {
  const calls = [];
  const fakeFetch = async (url, init) => {
    calls.push({ url, init });
    return new Response(JSON.stringify({ success: true, cancelled: 2, message: "ok" }), { headers: { "Content-Type": "application/json" } });
  };
  const hub = { url: "http://192.168.1.10:5000", token: "t0k3n", name: "Booth 2" };
  const reply = await cancelHubJobs({ hub, printerName: "EPSON L8050 Series", jobIds: [5], fetchImpl: fakeFetch });
  assert.equal(reply.cancelled, 2);
  assert.equal(calls[0].url, "http://192.168.1.10:5000/api/print-hub/cancel-jobs");
  assert.equal(calls[0].init.headers[HUB_TOKEN_HEADER], "t0k3n");
  assert.deepEqual(JSON.parse(calls[0].init.body), { printerName: "EPSON L8050 Series", jobIds: [5], kiosk: "Booth 2" });
});

test("the hub's cancel route is protected by the hub token, not open", () => {
  const security = fs.readFileSync(new URL("../backend/security.js", import.meta.url), "utf8");
  const server = fs.readFileSync(new URL("../server.js", import.meta.url), "utf8");
  assert.match(security, /"POST \/print-hub\/cancel-jobs"/);
  assert.match(server, /app\.post\("\/api\/print-hub\/cancel-jobs", \(req, res, next\) => requireHubToken\(req, res, next\)/);
  // admin route needs the PIN session (it is in the staff list, not in the public list)
  const publicList = security.slice(security.indexOf("const publicRoutes"), security.indexOf("const staffRoutes"));
  assert.doesNotMatch(publicList, /"POST \/printers\/cancel-jobs"/);
});

test("PowerShell's CLIXML error becomes one readable line", async () => {
  const { cleanPowerShellError } = await import("../backend/printCancel.js");
  const clixml = '#< CLIXML\n<Objs Version="1.1.0.1"><S S="Error">Get-PrintJob : The specified server does not exist, or the printer name is invalid._x000D__x000A_</S><S S="Error">At line:5 char:11_x000D__x000A_</S></Objs>';
  assert.equal(cleanPowerShellError(clixml), "Get-PrintJob : The specified server does not exist, or the printer name is invalid.");
  assert.equal(cleanPowerShellError("Access denied\nmore"), "Access denied");
});
