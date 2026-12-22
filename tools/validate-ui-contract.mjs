import fs from "node:fs/promises";
import path from "node:path";
import vm from "node:vm";
import assert from "node:assert/strict";
import { ROOT } from "./load-regulatory-data.mjs";

const read = file => fs.readFile(path.join(ROOT, "app/src/main/assets", file), "utf8");
const [html, css, app, data, metadata, search] = await Promise.all(
  ["index.html", "styles.css", "app.js", "data.js", "v1-data.js", "search.js"].map(read)
);
assert.match(html, /frame-src 'none'/);
assert.match(html, /Kebijakan privasi/);
assert.match(html, /id="query"/);
assert.equal((html.match(/data-scope=/g) || []).length, 3);
assert.doesNotMatch(html + app + metadata, /checklist|regulationNote|REGULATORY_ALERTS|dashboardShortcut/i);
assert.match(css, /min-height: 48px/);
assert.match(app, /window.naradaHandleBack/);
assert.match(app, /window.onReaderResult/);
assert.match(app, /regulabank-favorites/);
assert.match(app, /item.status/);
assert.match(app, /item.integrity.label/);
new vm.Script(app);

const context = vm.createContext({});
vm.runInContext([data, metadata, search, "globalThis.catalog = Catalog; globalThis.entries = Catalog.index(REGULATIONS);"].join("\n"), context);
function results(text) {
  const q = context.catalog.parse(text);
  return Array.from(context.entries).filter(row => context.catalog.score(row, q)).map(row => row.item.id);
}
for (const row of context.entries) {
  const {type, number, id} = row.item;
  assert.deepEqual(results(type + " " + number), [id]);
  assert.deepEqual(results(id.replaceAll("-", " ")), [id]);
}
assert.deepEqual(results("SEOJK 29/2022"), ["seojk-29-2022"]);
assert.deepEqual(results("POJK 1/2021"), []);
assert.deepEqual(results("Pasal 1"), []);
assert.equal(context.catalog.parse("POJK 21/2023 Pasal 1").rest, "pasal 1");
assert.ok(results("cyber").includes("seojk-29-2022"));
assert.ok(results("TI").includes("padk-1-2026"));
assert.ok(results("POJK").every(id => id.startsWith("pojk-")));
assert.deepEqual(results("constructor"), []);
assert.ok(results("ketahann siber").includes("seojk-29-2022"));
const reverse = context.catalog.parse("Pasal12 ayat (2) huruf a POJK 21/2023");
assert.equal(reverse.rest, "pasal 12 ayat 2 huruf a");
assert.deepEqual(Array.from(context.entries).filter(r => reverse.accepts(r.item)).map(r => r.item.id), ["pojk-21-2023"]);
assert.match(html, /<svg class="logo"/);
for (const name of ["foreground", "monochrome", "legacy"]) {
  const icon = await fs.readFile(path.join(ROOT, "app/src/main/res/drawable/narada_icon_" + name + ".xml"), "utf8");
  assert.match(icon, /<vector/);
  assert.ok(icon.includes("M19,31 C34,32 45,38 53,49"), "Missing book in " + name);
}
console.log("NARADA reader, catalog and icon tests passed.");
