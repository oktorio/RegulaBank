(() => {
  "use strict";
  const $ = selector => document.querySelector(selector);
  const $$ = selector => Array.from(document.querySelectorAll(selector));
  const index = Catalog.index(REGULATIONS);
  const byId = new Map(REGULATIONS.map(item => [item.id, item]));
  const savedKey = "regulabank-favorites";
  const saved = new Set();
  try {
    const ids = JSON.parse(localStorage.getItem(savedKey));
    if (Array.isArray(ids)) ids.forEach(id => saved.add(id));
  } catch (_) { /* Browsing still works without storage. */ }

  const pdfs = new Map();
  const downloads = new Map();
  let scope = "all";
  let query = Catalog.parse("");
  let matches = new Map();
  let current = null;
  let needsSearch = false;
  let sequence = 0, timer, toastTimer, receive;
  let returnPosition = 0, origin = "";
  const trail = [];
  const fields = ["type", "status", "category"];
  const esc = value => String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;")
    .replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  const native = name => typeof window.NativeApp?.[name] === "function";
  const canDownload = typeof window.AndroidApp?.downloadAllPdfs === "function";

  function highlight(value) {
    if (!query.terms.length) return esc(value);
    const words = query.terms.slice().sort((a, b) => b.length - a.length);
    const patterns = words.map(word => word.length < 4 || /\d/.test(word) ? "\\b" + word + "\\b" : word);
    const parts = String(value).split(new RegExp("(" + patterns.join("|") + ")", "ig"));
    return parts.map((part, i) => i % 2 ? "<mark>" + esc(part) + "</mark>" : esc(part)).join("");
  }

  function toast(message) {
    clearTimeout(toastTimer);
    $("#toast").textContent = message;
    $("#toast").hidden = false;
    toastTimer = setTimeout(() => { $("#toast").hidden = true; }, 2500);
  }

  function updatePdfs() {
    pdfs.clear();
    if (!canDownload) return;
    for (const item of REGULATIONS) {
      const count = AndroidApp.getDownloadedPdfCount(item.id);
      if (count) pdfs.set(item.id, count);
    }
  }

  function bookmark(item) {
    const active = saved.has(item.id);
    return "aria-pressed=\"" + active + "\" aria-label=\"" + (active ? "Lepas markah " : "Simpan ")
      + esc(item.number) + "\"";
  }

  function toggle(id) {
    if (saved.has(id)) saved.delete(id);
    else saved.add(id);
    try { localStorage.setItem(savedKey, JSON.stringify([...saved])); }
    catch (_) { toast("Perubahan hanya tersimpan selama sesi ini."); }
    if (current) {
      $("#save").setAttribute("aria-pressed", String(saved.has(id)));
      $("#save").setAttribute("aria-label", saved.has(id) ? "Lepas markah" : "Simpan ketentuan");
    } else {
      render();
      (document.querySelector('[data-save="' + id + '"]') || $('[data-scope="saved"]')).focus({preventScroll:true});
    }
  }

  function status(item) {
    return `<span class="status ${item.status === "Berlaku" ? "valid" : ""}">${esc(item.status)}</span>`;
  }

  function render() {
    const active = fields.filter(key => $("#" + key).value);
    const filters = active.map(key => $("#" + key).value);
    const sort = $("#sort").value;
    if (sort !== "auto") filters.push(sort === "new" ? "Terbaru" : "Terlama");
    $("#summary").hidden = !filters.length;
    $("#summary").textContent = filters.join(" · ") + " ×";
    $("#summary").setAttribute("aria-label", "Hapus filter " + filters.join(", "));
    const rows = [];
    const available = [];
    for (const entry of index) {
      const item = entry.item;
      if ((scope === "saved" && !saved.has(item.id)) || (scope === "pdf" && !pdfs.has(item.id))) continue;
      if (!query.accepts(item) || active.some(key => item[key] !== $("#" + key).value)) continue;
      const pdf = matches.get(item.id);
      const score = Catalog.score(entry, query) + (pdf ? 30 : 0);
      if (score) rows.push({item, score, pdf});
      else if (query.reference && !pdfs.has(item.id)) available.push(item);
    }
    rows.sort((a, b) => (sort === "auto" && b.score - a.score)
      || a.item.issued.localeCompare(b.item.issued) * (sort === "old" ? 1 : -1));
    $("#count").textContent = rows.length + (query.text ? " hasil" : " ketentuan");
    $("#results").innerHTML = rows.map(({item, pdf}) => `
      <article class="result">
        <button class="open" data-open="${item.id}">
          <span class="meta"><b>${highlight(item.type + " " + item.number)}</b>${status(item)}</span>
          <strong>${highlight(item.title)}</strong>
          ${pdf ? `<span class="snippet">${highlight(pdf.snippet)}</span><small>${pdf.count} kecocokan di PDF</small>`
            : `<small>${esc(item.category)}${pdfs.has(item.id) ? " · PDF offline" : ""}</small>`}
          <small class="stamp">Indeks · ${esc(item.verifiedAt || "Belum diverifikasi")}</small>
        </button>
        <button data-save="${item.id}" ${bookmark(item)}><svg><use href="#bookmark"/></svg></button>
      </article>`).join("");
    if (available.length) {
      $("#results").insertAdjacentHTML("beforeend", `
        <h2>Nomor ketentuan ditemukan</h2>
        <p class="note">Buka ketentuan dan unduh PDF untuk mencari “${esc(query.rest)}”.</p>
        ${available.map(item => `<button class="related" data-open="${item.id}">
          <b>${esc(item.type + " " + item.number)}</b>${esc(item.title)}</button>`).join("")}`);
      if (!rows.length) $("#count").textContent = "PDF belum diunduh";
    } else if (!rows.length) {
      const message = scope === "saved" && !saved.size ? "Ketuk ikon markah di samping judul untuk menyimpan ketentuan."
        : scope === "pdf" && !pdfs.size ? "Buka ketentuan lalu pilih Unduh PDF untuk membacanya di sini."
        : "Coba nomor lain, gunakan kata yang lebih singkat, atau hapus filter.";
      $("#results").innerHTML = `<div class="empty"><p>${message}</p><button class="outline" id="showAll">Lihat semua ketentuan</button></div>`;
    }
  }

  function cancel() {
    clearTimeout(timer);
    sequence++;
    receive = null;
  }

  window.onReaderResult = (id, result) => {
    if (id === sequence && receive) receive(result);
  };

  function request(id, text, hit, offset, handler, delay = 0) {
    cancel();
    receive = handler;
    timer = setTimeout(() => {
      try { NativeApp.findText(sequence, id, text, hit, offset); }
      catch (_) { handler(null); }
    }, delay);
  }

  function coverage(message) {
    $("#coverage").hidden = !message;
    $("#coverage").textContent = message;
  }

  function search() {
    cancel();
    needsSearch = false;
    query = Catalog.parse($("#query").value);
    matches.clear();
    coverage("");
    render();
    if (!query.rest) return;
    if (query.reference && !REGULATIONS.some(item => query.accepts(item) && pdfs.has(item.id))) return;
    if (!pdfs.size || !native("findText")) {
      coverage("Pencarian hanya di indeks. Unduh PDF untuk mencari isi pasal.");
      return;
    }
    needsSearch = true;
    coverage("Mencari di PDF offline…");
    request("", query.rest, 0, -1, result => {
      needsSearch = false;
      if (!result) return coverage("Pencarian PDF gagal. Hasil indeks tetap tersedia.");
      matches = new Map(result.matches.map(match => [match.id, match]));
      coverage("Pencarian teks mencakup " + result.searchable + " ketentuan offline."
        + (result.unavailable ? " " + result.unavailable + " tidak terbaca." : ""));
      render();
    }, 280);
  }

  function setScope(value) {
    scope = value;
    $$("[data-scope]").forEach(el => el.setAttribute("aria-pressed", String(el.dataset.scope === scope)));
    render();
    window.scrollTo(0, 0);
  }

  function reset() {
    $$("#options select").forEach(select => { select.selectedIndex = 0; });
    render();
  }

  function filters(show) {
    $("#options").hidden = !show;
    $("#filters").setAttribute("aria-expanded", String(show));
    window.scrollTo(0, 0);
    if (!show) $("#filters").focus();
  }

  for (const key of fields) {
    const values = new Set(REGULATIONS.map(item => item[key]));
    [...values].sort().forEach(value => $("#" + key).add(new Option(value, value)));
  }
  $("#filters").onclick = () => filters($("#options").hidden);
  $("#done").onclick = () => filters(false);
  $("#reset").onclick = $("#summary").onclick = reset;
  $("#options").onchange = render;
  $("#query").oninput = () => { window.scrollTo(0, 0); search(); };
  $("#query").onkeydown = event => { if (event.key === "Enter") event.target.blur(); };
  $$("[data-scope]").forEach(button => { button.onclick = () => setScope(button.dataset.scope); });
  $("#results").onclick = event => {
    const button = event.target.closest("button");
    if (!button) return;
    if (button.dataset.save) return toggle(button.dataset.save);
    if (button.id === "showAll") {
      $("#query").value = "";
      reset();
      setScope("all");
      search();
      return;
    }
    const id = button.dataset.open;
    origin = id;
    returnPosition = window.scrollY;
    openItem(byId.get(id), matches.has(id) ? query.rest : "");
  };

  function openItem(item, term = "", hit = 0, offset = -1, restoreY = null) {
    cancel();
    current = item;
    $("#library").hidden = true;
    $("#detail").hidden = false;
    $("#reference").textContent = item.type + " " + item.number;
    $("#save").setAttribute("aria-pressed", String(saved.has(item.id)));
    $("#save").setAttribute("aria-label", saved.has(item.id) ? "Lepas markah" : "Simpan ketentuan");
    const related = item.relatedIds.map(id => byId.get(id)).filter(Boolean);
    const count = pdfs.get(item.id);
    $("#article").innerHTML = `
      <h1>${esc(item.title)}</h1>
      <div class="meta">${status(item)}<small>Indeks · ${esc(item.verifiedAt || "Belum diverifikasi")}</small></div>
      <div class="actions">
        <a class="primary" href="${esc(item.source)}">Sumber OJK</a>
        ${count ? `<button id="openPdf" class="outline">Buka PDF (${count})</button>` : ""}
        ${canDownload ? `<button id="download" class="${count ? "" : "outline"}">${count ? "Cek lampiran lain" : "Unduh PDF"}</button>` : ""}
      </div>
      <p role="status" id="progress"></p>
      ${count && native("findText") ? `
        <section id="reader">
          <label class="search"><svg aria-hidden="true"><use href="#search"/></svg>
            <input type="search" id="find" maxlength="160" enterkeyhint="search" autocomplete="off"
                   aria-label="Cari dalam PDF" placeholder="Cari dalam PDF, mis. Pasal 12">
          </label>
          <div id="passage"></div>
        </section>` : ""}
      <section class="prose">
        <h2>Ringkasan indeks</h2>
        <p>${esc(item.summary)}</p>
        <details><summary>Status dan sumber</summary>
          <p>Tanggal efektif menurut indeks · ${esc(item.effective)}</p>
          ${item.parentRegulation ? `<p>Ketentuan induk · ${esc(item.parentRegulation)}</p>` : ""}
          <p>${esc(item.changeSummary)}</p>
          <p>${esc(item.verification)}. Usia data · ${esc(item.integrity.label)}.</p>
          ${item.sourceEvidenceUrl ? `<a href="${esc(item.sourceEvidenceUrl)}">Bukti peninjauan OJK</a>` : ""}
        </details>
        <p class="note">Periksa naskah dan status terbaru di sumber resmi OJK.</p>
        ${native("copyText") ? '<button id="copy">Salin sitasi</button>' : ""}
        ${native("shareText") ? '<button id="share">Bagikan sitasi</button>' : ""}
        ${related.length ? "<h2>Ketentuan terkait</h2>" : ""}
        ${related.map(r => `<button class="related" data-related="${r.id}"><b>${esc(r.type + " " + r.number)}</b>${esc(r.title)}</button>`).join("")}
      </section>`;
    const citation = item.type + " " + item.number + ", " + item.title + ". " + item.source;
    if ($("#copy")) $("#copy").onclick = () => NativeApp.copyText("NARADA", citation);
    if ($("#share")) $("#share").onclick = () => NativeApp.shareText("NARADA", citation);
    if ($("#openPdf")) $("#openPdf").onclick = () => AndroidApp.showDownloadedPdfs(item.id, item.title);
    if ($("#download")) {
      $("#download").disabled = downloads.has(item.id);
      $("#progress").textContent = downloads.get(item.id) || "";
      $("#download").onclick = () => {
        $("#download").disabled = true;
        $("#progress").textContent = "Menghubungkan ke OJK…";
        downloads.set(item.id, $("#progress").textContent);
        AndroidApp.downloadAllPdfs(item.id, item.title, item.source);
      };
    }
    if ($("#find")) {
      $("#find").value = term;
      $("#find").oninput = () => read(0, -1, 280);
      $("#find").onkeydown = event => { if (event.key === "Enter") event.target.blur(); };
      read(hit, offset, 0, restoreY);
    }
    $$("[data-related]").forEach(button => {
      button.onclick = () => {
        trail.push({item, term: $("#find")?.value, ...position, y: window.scrollY, focus: button.dataset.related});
        openItem(byId.get(button.dataset.related));
      };
    });
    $("#return").focus({preventScroll:true});
    window.scrollTo(0, 0);
  }

  let position = {hit:0, offset:-1};
  function read(hit, offset, delay = 0, restoreY = null) {
    const term = $("#find").value.trim().replace(/\bpasal(\d)/gi, "Pasal $1");
    const box = $("#passage");
    position = {hit, offset};
    box.innerHTML = '<p role="status">Membaca teks PDF…</p>';
    request(current.id, term, hit, offset, result => {
      const part = result?.matches[0];
      if (!part) {
        box.innerHTML = '<p role="status">' + (!result ? "Teks gagal dimuat. Buka PDF asli."
          : !result.searchable ? "Teks tidak tersedia. Buka PDF asli untuk membaca hasil pindai."
          : "Frasa tidak ditemukan. Coba kata yang lebih singkat atau periksa PDF asli.") + "</p>";
        return;
      }
      const {text, mark, length} = part;
      const body = mark < 0 ? esc(text) : esc(text.slice(0, mark)) + "<mark>"
        + esc(text.slice(mark, mark + length)) + "</mark>" + esc(text.slice(mark + length));
      const move = (key, label) => part[key] < 0 ? "" : `<button data-offset="${part[key]}">${label}</button>`;
      box.innerHTML = `
        ${part.count ? `<div class="actions hits">
          <button id="prevHit" ${hit === 0 ? "disabled" : ""}>Sebelumnya</button>
          <span role="status">${hit + 1} / ${part.count}</span>
          <button id="nextHit" ${hit + 1 >= part.count ? "disabled" : ""}>Berikutnya</button>
        </div>` : ""}
        <p class="note">Teks PDF · ${esc(part.file)}</p>
        <div class="actions">${move("previousFile", "PDF sebelumnya")}${move("nextFile", "PDF berikutnya")}</div>
        ${move("previous", "Bagian sebelumnya")}
        <div class="extraction">${body}</div>
        ${move("next", "Lanjut membaca")}
        <p class="note">Hasil ekstraksi dapat berbeda dari tata letak PDF asli.</p>`;
      if (part.count) {
        $("#prevHit").onclick = () => read(hit - 1, -1);
        $("#nextHit").onclick = () => read(hit + 1, -1);
      }
      $$("[data-offset]").forEach(button => { button.onclick = () => read(hit, Number(button.dataset.offset)); });
      if (restoreY !== null) window.scrollTo(0, restoreY);
      else if (term || offset >= 0) {
        $("#reader").scrollIntoView({block:"start"});
        const target = box.querySelector("mark");
        if (target && target.getBoundingClientRect().bottom > (window.visualViewport?.height || innerHeight) - 24) {
          target.scrollIntoView({block:"center"});
        }
      }
    }, delay);
  }

  window.onPdfDownloadUpdate = (id, state, completed, total, message, savedCount) => {
    const done = state === "error" || state === "complete";
    const hadPdfs = pdfs.has(id);
    if (done) {
      downloads.delete(id);
      needsSearch = true;
      if (savedCount) pdfs.set(id, savedCount);
      if (!current && !$("#library").hidden) search();
    } else downloads.set(id, message);
    if (current?.id !== id) return;
    if (done && savedCount && state === "complete") openItem(current, $("#find")?.value ?? query.rest);
    $("#download").disabled = !done;
    $("#progress").textContent = state === "complete" && hadPdfs ? message + " PDF yang sudah ada tetap digunakan." : message;
  };

  function storage() {
    const stats = native("getOfflineStorageStats") ? JSON.parse(NativeApp.getOfflineStorageStats()) : null;
    $("#storage").textContent = stats ? stats.pdfFiles + " PDF · " + stats.formattedBytes : "Data lokal";
    $("#erasePdf").disabled = !stats || (!stats.pdfFiles && !stats.indexFiles);
  }

  $("#about").onclick = () => {
    returnPosition = window.scrollY;
    origin = "";
    $("#library").hidden = true;
    $("#information").hidden = false;
    $("#exitInfo").focus();
    window.scrollTo(0, 0);
    storage();
  };

  function confirmErase(all) {
    if (downloads.size) return toast("Tunggu unduhan selesai.");
    $("#warning").textContent = all
      ? "Hapus semua PDF, indeks, markah, dan data versi lama di perangkat? Tindakan ini tidak dapat dibatalkan."
      : "Hapus PDF dan indeks teks di perangkat? Markah tetap tersimpan.";
    $("#erase").onclick = () => {
      $("#confirm").close();
      cancel();
      if (native("clearOfflineData")) NativeApp.clearOfflineData();
      if (all) {
        Object.keys(localStorage).filter(k => k.startsWith("regulabank-")).forEach(k => localStorage.removeItem(k));
        saved.clear();
        $("#query").value = "";
        reset();
        setScope("all");
      }
      needsSearch = true;
      updatePdfs();
      storage();
      toast(pdfs.size ? "Sebagian PDF belum terhapus." : "Data dihapus.");
    };
    $("#confirm").showModal();
  }
  $("#cancel").onclick = () => $("#confirm").close();
  $("#eraseAll").onclick = () => confirmErase(true);
  $("#erasePdf").onclick = () => confirmErase(false);

  function back() {
    if ($("#confirm").open) $("#confirm").close();
    else if (current && trail.length) {
      const last = trail.pop();
      openItem(last.item, last.term, last.hit, last.offset, last.y);
      window.scrollTo(0, last.y);
      $('[data-related="' + last.focus + '"]').focus({preventScroll:true});
    } else if (current || !$("#information").hidden) {
      current = null;
      $("#detail").hidden = $("#information").hidden = true;
      $("#article").replaceChildren();
      $("#library").hidden = false;
      if (needsSearch) search();
      else render();
      window.scrollTo(0, returnPosition);
      const target = origin ? $('[data-open="' + origin + '"]') : $("#about");
      (target || $("#query")).focus({preventScroll:true});
    } else if (!$("#options").hidden) filters(false);
    else if ($("#query").value) { $("#query").value = ""; search(); window.scrollTo(0, 0); }
    else if (scope !== "all") setScope("all");
    else return false;
    return true;
  }

  $("#return").onclick = $("#exitInfo").onclick = window.naradaHandleBack = back;
  $("#save").onclick = () => toggle(current.id);
  document.addEventListener("keydown", event => {
    if (event.key === "Escape" && !$("#confirm").open && back()) event.preventDefault();
  });
  updatePdfs();
  search();
})();
