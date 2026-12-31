import test from "node:test";
import assert from "node:assert/strict";
import { memberCodeFrom } from "../src/utils/memberCode.js";

test("a member code comes from the QR link, a scanner or typing", () => {
  for (const text of ["https://studio.example/m/JY33V9MN", "https://studio.example/m/jy33v9mn/recap?x=1", "JY33 V9MN", " jy33-v9mn\n"]) assert.equal(memberCodeFrom(text), "JY33V9MN", text);
  for (const text of ["", null, "JY33V9M", "JY33V9MNX", "https://studio.example/reservasi/JY33V9MN", "WIFI:S:Studio;T:WPA;P:12345678;;"]) assert.equal(memberCodeFrom(text), null, String(text));
});
