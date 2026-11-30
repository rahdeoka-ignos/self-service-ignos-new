import test from "node:test";
import assert from "node:assert/strict";
import { inDesktopKiosk } from "../src/utils/desktopApp.js";

const ELECTRON_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) pocip-kiosk/1.0.3 Chrome/142.0.0.0 Electron/45.5.0 Safari/537.36";
const CHROME_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36";

test("only the desktop app's kiosk screens hide outside links", () => {
  assert.equal(inDesktopKiosk(ELECTRON_UA, "/"), true);
  assert.equal(inDesktopKiosk(ELECTRON_UA, "/complete"), true);
  assert.equal(inDesktopKiosk(ELECTRON_UA, "/admin/license"), false); // Admin/Kasir window
  assert.equal(inDesktopKiosk(CHROME_UA, "/"), false); // normal browser
});
