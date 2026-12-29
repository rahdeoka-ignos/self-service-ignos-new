import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

const read = (file) => fs.readFileSync(new URL(`../${file}`, import.meta.url), "utf8");

test("every add-on has a name and a description in both languages", () => {
  const pricing = read("src/types/pricing.ts");
  const ids = [...pricing.slice(pricing.indexOf("addons: [")).matchAll(/^      id: "([^"]+)"/gm)].map((m) => m[1]);
  assert.ok(ids.includes("flower-hotwheels") && ids.includes("cermin-foto-3d") && ids.length >= 12);
  for (const lang of ["id", "en"]) {
    const { items } = JSON.parse(read(`src/messages/${lang}.json`)).addons;
    for (const id of ids) {
      assert.ok(items[id]?.title?.length > 3, `${lang} ${id} title`);
      assert.ok(items[id]?.description?.length > 10, `${lang} ${id} description`);
      assert.doesNotMatch(items[id].description, /\bPO\b|pre-?order/i, `${lang} ${id}: pre-order is the owner's setting, not text`);
    }
  }
});

test("the amount page has no placeholder text and names products the cashier knows", () => {
  const page = read("src/app/screens/AddOns/FlowerHotwheelsPage.tsx");
  assert.doesNotMatch(page, /"\.\.\."/);
  const pricing = read("src/types/pricing.ts");
  const emoji = page.slice(page.indexOf("EMOJI"), page.indexOf("};"));
  const pageIds = [...emoji.matchAll(/^  "([^"]+)":/gm)].map((m) => m[1]);
  assert.equal(pageIds.length, 6);
  for (const id of pageIds) {
    assert.ok(pricing.includes(`path: "/${id}"`), id);
    assert.ok(read("src/app/routes.tsx").includes(`path: "/${id}"`), id);
  }
});
