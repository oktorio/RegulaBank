// Exercise the bundled WebView UI in CI's Chrome with a deterministic, offline Android fixture.
import { createServer } from "node:http";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { readFile } from "node:fs/promises";
import { ROOT } from "./load-regulatory-data.mjs";

const assets = ROOT + "/app/src/main/assets/";
const fixture = () => {
  localStorage.setItem("regulabank-favorites", '["seojk-29-2022"]');
  localStorage.setItem("regulabank-notes-v1", "legacy");
  window.AndroidApp = {
    getDownloadedPdfCount: id => id === "seojk-29-2022" ? 1 : 0,
    downloadAllPdfs() {}, showDownloadedPdfs() {}
  };
  window.NativeApp = {
    getOfflineStorageStats: () => JSON.stringify({pdfFiles: 1, formattedBytes: "100 KB"}),
    findText(request, id, text) {
      setTimeout(() => window.onReaderResult(request, {
        searchable: 1, unavailable: 0,
        matches: /^pasal 1$/i.test(text) || !text ? [{
          id: "seojk-29-2022", count: text ? 2 : 0, snippet: "Contoh Pasal 1",
          text: "Pasal 1\nContoh <img src=x>", file: "sample.pdf", mark: text ? 0 : -1,
          length: 7, previous: -1, next: -1, previousFile: -1, nextFile: -1
        }] : []
      }), 30);
    }
  };
};

async function smoke() {
  const $ = selector => document.querySelector(selector);
  const click = selector => $(selector).click();
  function expect(condition, message) { if (!condition) throw Error(message); }
  const settle = () => new Promise(resolve => setTimeout(resolve, 450));
  function search(text) {
    $("#query").value = text;
    $("#query").dispatchEvent(new Event("input"));
  }
  expect($(".open .stamp"), "indexed date");
  expect($(".logo path") && $(".logo").getBoundingClientRect().width >= 36, "book logo");
  for (const width of [320, 412, 768]) {
    document.body.style.width = width + "px";
    expect(document.body.scrollWidth <= width, "library overflow " + width);
  }
  document.body.removeAttribute("style");
  click("[data-scope=saved]");
  expect(document.querySelectorAll(".open").length === 1, "saved");
  click("[data-scope=all]");
  search("POJK 21/2023 Pasal 12");
  expect($('[data-open="pojk-21-2023"]') && !$(".snippet"), "undownloaded reference");
  search("Pasal 1 SEOJK 29/2022");
  await settle();
  click('[data-open="seojk-29-2022"]');
  await settle();
  expect($(".extraction mark")?.textContent === "Pasal 1" && !$(".extraction img"), "extraction");
  expect($("#download").textContent === "Cek lampiran lain", "offline attachment action");
  click("#nextHit");
  await settle();
  expect($(".hits").textContent.includes("2 / 2"), "next hit");
  window.naradaHandleBack();
  expect($("#query").value === "Pasal 1 SEOJK 29/2022" && $(".open"), "back");
  search("Pasal 99");
  await settle();
  expect($("#showAll") && !$(".open"), "empty result");
  click("#showAll");
  click("#filters");
  $("#type").value = "POJK";
  $("#type").dispatchEvent(new Event("change", { bubbles: true }));
  click("#done");
  expect([...document.querySelectorAll(".open")].every(el => el.dataset.open.startsWith("pojk-")), "filter");
  click("#summary");
  click('[data-open="pojk-4-2026"]');
  click(".related");
  click("#return");
  expect($("#reference").textContent.includes("4 Tahun 2026"), "related back");
  click("#return");
  click("#about");
  click("#eraseAll");
  click("#cancel");
  expect(localStorage.getItem("regulabank-notes-v1") === "legacy", "legacy storage");
  document.body.textContent = "READER_PASS";
}

const files = new Map();
for (const file of ["styles.css", "data.js", "v1-data.js", "app.js", "search.js"]) {
  files.set("/" + file, await readFile(assets + file, "utf8"));
}
files.set("/", (await readFile(assets + "index.html", "utf8")).replace(
  '<script src="app.js"></script>', '<script src="fixture.js"></script><script src="app.js"></script><script src="smoke.js"></script>'));
files.set("/fixture.js", "(" + fixture + ")();");
files.set("/smoke.js", "(" + smoke + ")().catch(e => { document.body.textContent = e.stack; });");
const server = createServer((req, res) => {
  if (!files.has(req.url)) { res.writeHead(404); return res.end(); }
  res.setHeader("Content-Type", req.url === "/" ? "text/html" : req.url.endsWith(".css") ? "text/css" : "text/javascript");
  res.end(files.get(req.url));
});
await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
try {
  for (const width of [320, 412, 768]) {
    const {stdout} = await promisify(execFile)("google-chrome", [
      "--headless", "--disable-gpu", "--window-size=" + width + ",820", "--virtual-time-budget=5500",
      "--dump-dom", "http://127.0.0.1:" + server.address().port
    ], {timeout: 30000});
    if (!/<body[^>]*>READER_PASS<\/body>/.test(stdout)) throw Error(stdout.slice(-600));
    console.log("Reader smoke passed at requested width " + width);
  }
} finally { server.close(); }
