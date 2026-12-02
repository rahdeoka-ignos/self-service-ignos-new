import test from "node:test";
import assert from "node:assert/strict";
import { revealCommand, revealFile } from "../backend/revealFile.js";

test("the file manager opens at the print file on each system", () => {
  const win = revealCommand("win32", "C:/Users/Studio/AppData/Roaming/Pocip Kiosk/data/public/photos/keychain 1.png");
  assert.equal(win.cmd, "explorer.exe");
  assert.deepEqual(win.args, [String.raw`/select,"C:\Users\Studio\AppData\Roaming\Pocip Kiosk\data\public\photos\keychain 1.png"`]);
  assert.equal(win.options.windowsVerbatimArguments, true);
  assert.deepEqual(revealCommand("darwin", "/Users/s/data/a.png"), { cmd: "open", args: ["-R", "/Users/s/data/a.png"], options: {} });
  assert.deepEqual(revealCommand("linux", "/home/s/data/a.png").args, ["/home/s/data"]);
});

test("revealFile starts the command detached and does not wait for it", () => {
  const calls = [];
  revealFile("/Users/s/a.png", { platform: "darwin", spawnImpl: (cmd, args, opts) => { calls.push({ cmd, args, opts }); return { on() {}, unref() { calls.push("unref"); } }; } });
  assert.equal(calls[0].cmd, "open");
  assert.equal(calls[0].opts.detached, true);
  assert.equal(calls[1], "unref");
});
