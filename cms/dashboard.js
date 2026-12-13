/* Paneeli dashboard at /admin: login form, then a simple dashboard (the site in a frame, edited in place with the tool rail beside it; visitors, pages, latest publishes).
   Data: /api/me (session), /api/dashboard?days=N (stats + publishes), /cms/pages.json (editable pages),
   /cms/content.json + /api/content (shared details and lists). */
(function () {
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var esc = function (s) { return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"); };
  var fmt = function (n) { return Number(n || 0).toLocaleString("fi-FI"); };
  // site settings from cms.config.mjs, added by the build
  var C = window.CMS_CONFIG || { brand: { name: "" }, home: "/", prefix: "cms", languages: {}, analytics: { labels: {}, highlight: [] } };
  var LANG = C.languages, LABELS = C.analytics.labels || {}, HIGHLIGHT = C.analytics.highlight || [];
  var TITLE = C.brand.name + " ylläpito", LOGO = C.brand.logo || "/cms/logo.svg";
  var DEVICES = { mobile: "Puhelin", tablet: "Tabletti", desktop: "Tietokone" };
  var regions = null;
  try { regions = new Intl.DisplayNames(["fi"], { type: "region" }); } catch (e) {}

  var pages = [];

  // ---------- login ----------
  function showLogin() {
    document.title = "Kirjaudu | " + TITLE;
    $("#login").hidden = false; $("#dash").hidden = true;
    var f = $("#f"), err = $("#err"), btn = f.querySelector("button");
    f.onsubmit = function (e) {
      e.preventDefault(); err.textContent = ""; btn.disabled = true;
      fetch("/api/login", { method: "POST", headers: { "Content-Type": "application/json" }, credentials: "same-origin",
        body: JSON.stringify({ email: f.email.value, password: f.password.value }) })
        .then(function (x) { return x.json().then(function (j) { return { ok: x.ok, j: j }; }); })
        .then(function (o) {
          if (o.ok) { f.reset(); btn.disabled = false; start(); return; }
          err.textContent = o.j.error === "config" ? "Kirjautumista ei ole vielä otettu käyttöön." : (o.j.error || "Kirjautuminen epäonnistui.");
          btn.disabled = false;
        })
        .catch(function () { err.textContent = "Yhteysvirhe. Yritä uudelleen."; btn.disabled = false; });
    };
    setTimeout(function () { f.email.focus(); }, 0);
  }

  function start() {
    fetch("/api/me", { credentials: "same-origin", cache: "no-store" })
      .then(function (r) { if (!r.ok) throw r; return r.json(); })
      .then(function (me) {
        $("#login").hidden = true; $("#dash").hidden = false;
        document.title = "Hallintapaneeli | " + TITLE;
        frame(me.email);
        fetch("/cms/pages.json", { cache: "no-cache" }).then(function (r) { return r.json(); }).catch(function () { return []; })
          .then(function (p) { pages = p; preview(); load(); loadContent(); });
      })
      .catch(showLogin);
  }

  // ---------- layout ----------
  function frame(email) {
    $("#dash").innerHTML =
      '<header class="top"><img src="' + esc(LOGO) + '" alt=""><b>' + esc(TITLE) + "</b>" + '<button type="button" id="topadd" class="topadd" hidden>+ Lisää tapahtuma</button><span class="pubstat" id="pubstat"></span><span class="who">' + esc(email) + '</span>' +
      '<button type="button" id="logout">Kirjaudu ulos</button></header>' +
      // content (events) first: adding an event is the most common task
      '<section class="card ctop" id="content" hidden><h2>Sisältö</h2><div id="crows"></div></section>' +
      '<div class="split">' +
      '<section class="card view" aria-label="Sivun muokkaus"><div class="vbar">' +
      '<label class="vsel"><span>Sivu</span><select id="vpage"></select></label>' +
      '<div class="seg" role="group" aria-label="Näkymä"><button type="button" data-dev="desktop" aria-pressed="true">Tietokone</button><button type="button" data-dev="phone" aria-pressed="false">Puhelin</button></div>' +
      '<div class="seg zoom" role="group" aria-label="Koko"><button type="button" data-zoom="fit" aria-pressed="true">Sovita</button><button type="button" data-zoom="full" aria-pressed="false">100 %</button></div>' +
      '<a class="vbtn" id="vopen" href="' + esc(C.home) + '" target="_blank" rel="noopener" title="Avaa sivu uuteen välilehteen" aria-label="Avaa sivu uuteen välilehteen">↗</a>' +
      '</div><div class="vbody"><div class="vbox" id="vbox"><iframe id="vframe" title="Muokattava sivu" src="about:blank"></iframe>' +
      '<div class="pubp" id="pubp" hidden role="status" aria-live="polite"><ol><li data-s="save">Tallennetaan</li><li data-s="deploy">Julkaistaan sivustolle (noin minuutti)</li><li data-s="done">Julkaistu</li></ol><p id="pubmsg"></p><div class="pubmore" id="pubmore"></div></div></div>' +
      '<div class="rail" role="toolbar" aria-label="Muokkaus">' +
      '<button type="button" data-a="edit" class="r-edit" role="switch" aria-checked="false" disabled>Muokkaus</button>' +
      '<div class="r-pair"><button type="button" data-a="undo" disabled>Kumoa</button>' +
      '<button type="button" data-a="redo" disabled>Tee uudelleen</button></div>' +
      '<button type="button" data-a="meta" disabled>Sivun tiedot</button>' +
      '<button type="button" data-a="trash" disabled>Poistetut</button>' +
      '<div class="r-sel" id="rsel"></div>' +
      '<span class="r-gap"></span><span class="r-status" id="rstatus" aria-live="polite"></span>' +
      '<button type="button" data-a="discard" class="r-link" disabled>Peru muutokset</button>' +
      '<button type="button" data-a="publish" class="r-pub" disabled>Julkaise</button>' +
      "</div></div></section>" +
      '<div class="rest"><div id="warn"></div>' +
      '<section class="card medit"><h2>Muokkaa sivua</h2><p class="sub">Sivua muokataan sen omassa näkymässä. Kirjoitus onnistuu puhelimellakin; kuvat ja järjestys ovat helpompia tietokoneella.</p><a class="btn primary" href="' + esc(C.home) + '?edit=1">Avaa etusivu muokattavaksi</a></section>' +
      '<section class="card"><h2>Kävijät</h2><div id="stats"><p class="empty">Haetaan…</p></div></section>' +
      '<section class="card"><h2>Sivut</h2><div id="pages"></div></section>' +
      '<section class="card"><h2>Julkaisut</h2><ul class="pubs" id="pubs"><li>Haetaan…</li></ul></section>' +
      '<details class="card more" id="more" hidden><summary>Lisää tilastoja · 30 päivää</summary><div class="grid3" id="bars"></div></details></div></div>';
    $("#logout").onclick = function () {
      fetch("/api/logout", { method: "POST", credentials: "same-origin" }).finally(function () { location.href = "/admin"; });
    };
  }

  function get(days) {
    return fetch("/api/dashboard?days=" + days, { credentials: "same-origin", cache: "no-store" })
      .then(function (r) { if (r.status === 401) { showLogin(); throw 0; } return r.json(); });
  }
  function load() {
    Promise.all([get(30), get(7)])
      .then(function (r) { render(r[0], r[1]); })
      .catch(function (e) { if (e !== 0) $("#stats").innerHTML = '<p class="empty">Tietojen haku epäonnistui. Päivitä sivu.</p>'; });
  }

  // ---------- site preview ----------
  var store = { get: function (k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set: function (k, v) { try { localStorage.setItem(k, v); } catch (e) {} } };
  var view = { url: C.home, dev: "desktop", zoom: "fit" };
  function niceGroup(g) { return g.replace(/\s*\(\d{8,14}\)$/, ""); }
  function preview() {
    var sel = $("#vpage"), groups = {}, order = [];
    pages.forEach(function (p) { if (!groups[p.group]) { groups[p.group] = []; order.push(p.group); } groups[p.group].push(p); });
    sel.innerHTML = order.map(function (g) {
      return '<optgroup label="' + esc(niceGroup(g)) + '">' + groups[g].map(function (p) {
        return '<option value="' + esc(p.url) + '">' + esc(niceGroup(g)) + " · " + esc(LANG[p.lang] || p.lang) + (hasDraft(p.file) ? " · luonnos" : "") + "</option>";
      }).join("") + "</optgroup>";
    }).join("");
    var saved = store.get(C.prefix + "_view_url");
    if (saved && pages.some(function (p) { return p.url === saved; })) view.url = saved;
    else if (!pages.some(function (p) { return p.url === view.url; }) && pages[0]) view.url = pages[0].url;
    view.dev = store.get(C.prefix + "_view_dev") === "phone" ? "phone" : "desktop";
    sel.onchange = function () { show(sel.value); };
    document.querySelector(".view .seg:not(.zoom)").onclick = function (e) {
      var b = e.target.closest("button"); if (!b) return;
      view.dev = b.getAttribute("data-dev"); store.set(C.prefix + "_view_dev", view.dev); fit();
    };
    $(".view .zoom").onclick = function (e) {
      var b = e.target.closest("button"); if (!b) return;
      view.zoom = b.getAttribute("data-zoom"); store.set(C.prefix + "_view_zoom", view.zoom); fit();
    };
    view.zoom = store.get(C.prefix + "_view_zoom") === "full" ? "full" : "fit";
    show(view.url);
  }
  // ---------- editing inside the preview ----------
  // The page in the frame runs the editor (cms/admin.js) without its own toolbar; the rail beside the
  // frame sends it commands and shows the state it reports back.
  var ed = { ready: false, count: 0, on: false, busy: false, undo: false, redo: false };
  var wantEdit = store.get(C.prefix + "_edit") !== "0";
  function send(a, url) { try { $("#vframe").contentWindow.postMessage({ type: "kcms", a: a, url: url }, location.origin); } catch (e) {} }
  function rail() {
    var r = $(".rail"); if (!r) return;
    var b = function (a) { return r.querySelector('[data-a="' + a + '"]'); };
    var off = !ed.ready || ed.busy;
    b("edit").disabled = off; b("meta").disabled = off; b("trash").disabled = off;
    b("edit").setAttribute("aria-checked", ed.on ? "true" : "false");
    b("edit").classList.toggle("on", ed.on);
    b("undo").disabled = off || !ed.undo; b("redo").disabled = off || !ed.redo;
    b("publish").disabled = off || !ed.count; b("discard").disabled = off || !ed.count;
    b("publish").textContent = ed.count ? "Julkaise (" + ed.count + ")" : "Julkaise";
    $("#vbox").classList.toggle("editing", ed.on);
  }
  window.addEventListener("message", function (e) {
    var fr = $("#vframe");
    if (e.origin !== location.origin || !fr || e.source !== fr.contentWindow || !e.data || e.data.type !== "kcms-state") return;
    var d = e.data;
    if (d.ready) { ed.ready = true; if (wantEdit) send("edit-on"); }
    if ("sel" in d) selTools(d.sel);
    if (d.open) openContent(d.open);
    if (d.phase) phase(d);
    if ("count" in d && d.count !== ed.count) setTimeout(badges, 50);
    ["count", "on", "busy", "undo", "redo"].forEach(function (k) { if (k in d) ed[k] = d[k]; });
    if ("status" in d) { var st = $("#rstatus"); st.textContent = d.status; st.className = "r-status" + (d.kind ? " " + d.kind : ""); }
    if (d.page && d.page !== view.url && pages.some(function (x) { return x.url === d.page; })) {
      view.url = d.page; store.set(C.prefix + "_view_url", d.page); $("#vpage").value = d.page; $("#vopen").href = d.page;
    }
    rail();
  });
  document.addEventListener("click", function (e) {
    var b = e.target.closest && e.target.closest(".rail button"); if (!b || b.disabled) return;
    var a = b.getAttribute("data-a");
    if (a === "edit") { wantEdit = !ed.on; store.set(C.prefix + "_edit", wantEdit ? "1" : "0"); }
    send(a);
  });
  window.addEventListener("beforeunload", function (e) { if (ed.count) { e.preventDefault(); e.returnValue = ""; } });

  // the selected item's tools (from the editor in the frame), full size on the rail
  function selTools(sel) {
    var box = $("#rsel"); if (!box) return;
    if (!sel) { box.innerHTML = '<p class="r-hint">Klikkaa sivulla tekstiä, kuvaa tai lohkoa. Sen työkalut tulevat tähän.</p>'; return; }
    box.innerHTML = "<b>Valittu: " + esc(sel.label) + "</b>" +
      (sel.locked ? '<p class="r-hint">' + esc(C.lockNote || "Tätä kohtaa ei voi muokata täällä.") + "</p>" : "") +
      sel.tools.map(function (t) { return '<button type="button" data-p="' + esc(t.p) + '"' + (t.p === "delete" ? ' class="r-danger"' : "") + ">" + esc(t.txt) + "</button>"; }).join("");
  }
  document.addEventListener("click", function (e) {
    var b = e.target.closest && e.target.closest("#rsel button"); if (!b) return;
    var p = b.getAttribute("data-p"), accept = FILES[p];
    if (!accept) return send("pop", p);
    // the picker opens here, on the click itself; the chosen file goes to the editor in the frame
    var input = document.createElement("input");
    input.type = "file"; input.accept = accept;
    input.onchange = function () { if (input.files[0]) sendFile(p, input.files[0]); };
    input.click();
  });

  var FILES = { img: "image/jpeg,image/png,image/webp", poster: "image/jpeg,image/png,image/webp", video: "video/mp4,video/webm" };
  function sendFile(p, file) { try { $("#vframe").contentWindow.postMessage({ type: "kcms", a: "pop", url: p, file: file }, location.origin); } catch (e) {} }

  // publish progress over the frame: Tallennetaan → Julkaistaan → Julkaistu
  var phaseTimer = null;
  function phase(d) {
    var box = $("#pubp"), steps = ["save", "deploy", "done"], at = steps.indexOf(d.phase);
    clearTimeout(phaseTimer);
    if (d.phase === "error" || d.phase === "login") { box.hidden = true; return; }
    box.hidden = false;
    box.querySelectorAll("li").forEach(function (li, i) { li.className = at < 0 ? (i < 1 ? "ok" : "") : i < at ? "ok" : i === at ? (d.phase === "done" ? "ok" : "now") : ""; });
    $("#pubmsg").textContent = d.phase === "slow" ? "Muutokset on tallennettu, mutta julkaisu kestää tavallista kauemmin. Ne näkyvät sivulla pian." : "";
    var more = $("#pubmore");
    if (d.phase === "deploy") more.innerHTML = d.multi ? otherLangs() : "";
    if (d.phase === "done" || d.phase === "slow") {
      box.classList.add("done");
      load();
      phaseTimer = setTimeout(function () { box.hidden = true; box.classList.remove("done"); }, more.innerHTML ? 20000 : 6000);
    } else box.classList.remove("done");
  }
  // after a change in one language: buttons to the same page in the other languages
  function otherLangs() {
    var cur = pages.filter(function (x) { return x.url === view.url; })[0]; if (!cur) return "";
    var rest = pages.filter(function (x) { return x.group === cur.group && x.url !== cur.url; });
    if (!rest.length) return "";
    return "<p>Päivitä sama kohta myös muilla kielillä:</p>" + rest.map(function (x) {
      return '<button type="button" data-go="' + esc(x.url) + '">' + esc(LANG[x.lang] || x.lang) + "</button>";
    }).join("");
  }
  document.addEventListener("click", function (e) {
    var b = e.target.closest && e.target.closest("#pubmore [data-go]"); if (!b) return;
    $("#pubp").hidden = true; show(b.getAttribute("data-go"));
  });

  // pages with a draft (unpublished changes kept in this browser by the editor)
  function hasDraft(file) { try { return !!localStorage.getItem(C.prefix + "_draft:" + file); } catch (e) { return false; } }
  function badges() {
    pages.forEach(function (p) {
      var on = hasDraft(p.file);
      document.querySelectorAll('#pages a.chip[href="' + p.url + '?edit=1"]').forEach(function (a) { a.classList.toggle("draft", on); a.title = on ? "Julkaisemattomia muutoksia" : "Muokkaa: " + p.title; });
      var o = document.querySelector('#vpage option[value="' + p.url + '"]');
      if (o) o.textContent = o.textContent.replace(/ · luonnos$/, "") + (on ? " · luonnos" : "");
    });
  }

  var toastTimer;
  function toast(msg) {
    var t = $("#toast");
    if (!t) { t = document.createElement("div"); t.id = "toast"; t.className = "toast"; t.setAttribute("role", "status"); document.body.appendChild(t); }
    t.textContent = msg; t.hidden = false;
    clearTimeout(toastTimer); toastTimer = setTimeout(function () { t.hidden = true; }, 5000);
  }

  function show(url) {
    if (url !== view.url && ed.count) toast("Muutokset jäivät luonnokseksi. Ne odottavat, kun palaat sivulle.");
    view.url = url; store.set(C.prefix + "_view_url", url);
    $("#vpage").value = url; $("#vopen").href = url;
    ed = { ready: false, count: 0, on: false, busy: false, undo: false, redo: false };
    $("#rstatus").textContent = ""; $("#pubp").hidden = true; selTools(null);
    rail();
    var narrow = window.matchMedia("(max-width:760px)");
    if (!show.watching) {
      show.watching = true;
      var wide = function () { if (!narrow.matches && view.url && $("#vframe").getAttribute("src") === "about:blank") show(view.url); };
      narrow.addEventListener("change", wide); window.addEventListener("resize", wide);
    }
    if (narrow.matches) { $("#vframe").src = "about:blank"; return; }
    $("#vframe").src = url;
    fit();
  }
  // the frame gets a real screen size (desktop 1280×800, phone 390×844) so full-screen sections look as
  // they do on a real screen; it is scaled to fit the box and centred
  function fit() {
    var box = $("#vbox"), fr = $("#vframe"); if (!box) return;
    document.querySelectorAll(".view .seg button").forEach(function (b) { b.setAttribute("aria-pressed", b.getAttribute("data-dev") === view.dev); });
    box.classList.toggle("phone", view.dev === "phone");
    var w = box.clientWidth, h = box.clientHeight;
    var sw = view.dev === "phone" ? 390 : 1280, sh = view.dev === "phone" ? 844 : 800;
    document.querySelectorAll(".view .zoom button").forEach(function (b) { b.setAttribute("aria-pressed", b.getAttribute("data-zoom") === view.zoom); });
    $(".view .zoom").hidden = view.dev === "phone";
    // 100 %: the desktop page at its real size; the box scrolls sideways
    var full = view.dev !== "phone" && view.zoom === "full";
    box.classList.toggle("full", full);
    if (full) sh = h;
    var k = full ? 1 : Math.min(1, w / sw, h / sh);
    fr.style.width = sw + "px"; fr.style.height = sh + "px";
    fr.style.left = full ? "0" : Math.round((w - sw * k) / 2) + "px"; fr.style.top = full ? "0" : Math.round((h - sh * k) / 2) + "px";
    fr.style.transform = "scale(" + k + ")";
  }


  // ---------- naming ----------
  function pageName(path) {
    var p = pages.filter(function (x) { return x.url === path; })[0];
    return p ? p.group + " · " + (LANG[p.lang] || p.lang) : path;
  }
  // language of a visited path: from the page list, else from a language folder, else the default
  function langOf(path) {
    var p = pages.filter(function (x) { return x.url === path; })[0];
    if (p) return p.lang;
    var m = path.match(/^\/([a-z]{2})(\/|$)/);
    return m && LANG[m[1]] ? m[1] : C.defaultLang;
  }
  function eventName(k) {
    if (LABELS[k]) return LABELS[k];
    if (k.indexOf("pdf:") === 0) return "PDF: " + k.slice(4);
    return k;
  }
  function country(cc) {
    if (cc === "??") return "Tuntematon";
    try { return (regions && regions.of(cc)) || cc; } catch (e) { return cc; }
  }
  function dayLabel(d, long) {
    var p = d.split("-"), dt = new Date(+p[0], +p[1] - 1, +p[2]);
    var wd = ["su", "ma", "ti", "ke", "to", "pe", "la"][dt.getDay()];
    return (long ? wd + " " : "") + (+p[2]) + "." + (+p[1]) + "." + (long ? p[0] : "");
  }

  // ---------- render ----------
  function sumBy(obj, fn) {
    var out = {};
    Object.keys(obj || {}).forEach(function (k) { var n = fn(k); if (n != null) out[n] = (out[n] || 0) + obj[k]; });
    return out;
  }
  function bars(title, obj) {
    var rows = Object.keys(obj).map(function (k) { return [k, obj[k]]; }).sort(function (a, b) { return b[1] - a[1]; });
    if (rows.length > 6) {
      var rest = rows.slice(5).reduce(function (s, r) { return s + r[1]; }, 0);
      rows = rows.slice(0, 5).concat([["Muut", rest]]);
    }
    var max = rows.length ? rows[0][1] : 0;
    var body = rows.length ? '<ul class="bars">' + rows.map(function (r) {
      return '<li><span class="k" title="' + esc(r[0]) + '">' + esc(r[0]) + '</span><span class="v">' + fmt(r[1]) + '</span><span class="t" aria-hidden="true"><i style="width:' + Math.max(2, r[1] / max * 100).toFixed(1) + '%"></i></span></li>';
    }).join("") + "</ul>" : '<p class="empty">Ei vielä dataa.</p>';
    return "<div><h3>" + esc(title) + "</h3>" + body + "</div>";
  }

  function render(m, w) {
    renderPages();
    renderPubs(m);
    var warn = [];
    if (!m.storage) warn.push(["Julkaisu ei ole kytketty: muutoksia ei voi tallentaa. Ota yhteys sivuston tekijään.", true]);
    $("#warn").innerHTML = warn.map(function (t) { return '<p class="warn' + (t[1] ? " bad" : "") + '">' + esc(t[0]) + "</p>"; }).join("");

    var box = $("#stats");
    if (!m.analytics) { box.innerHTML = '<p class="empty">Kävijätilastot eivät ole vielä käytössä.</p>'; return; }
    if (m.analyticsError || !m.totals) { box.innerHTML = '<p class="empty">' + esc(m.analyticsError || "Tilastoja ei saatu.") + "</p>"; return; }
    var today = m.series[m.series.length - 1] || { uv: 0 };
    var clicks = 0;
    Object.keys(m.totals.ev || {}).forEach(function (k) { if (HIGHLIGHT.indexOf(k) >= 0) clicks += m.totals.ev[k]; });
    box.innerHTML =
      '<div class="nums">' +
      '<div><span class="n">' + fmt(today.uv) + '</span><span class="l">tänään</span></div>' +
      '<div><span class="n">' + fmt(w.uniques) + '</span><span class="l">viimeiset 7 päivää</span></div>' +
      '<div><span class="n">' + fmt(m.uniques) + '</span><span class="l">viimeiset 30 päivää</span></div>' +
      "</div>" +
      (HIGHLIGHT.length ? '<p class="clicks">' + esc(C.analytics.highlightLabel) + ': <b>' + fmt(clicks) + "</b> klikkausta 30 päivässä.</p>" : "") +
      '<div class="plot" id="plot"></div>' +
      '<details class="tbl"><summary>Näytä päivät taulukkona</summary><table><thead><tr><th>Päivä</th><th>Kävijät</th></tr></thead><tbody>' +
      m.series.slice().reverse().map(function (x) { return "<tr><td>" + dayLabel(x.d, true) + "</td><td>" + fmt(x.uv) + "</td></tr>"; }).join("") +
      "</tbody></table></details>";
    chart(m.series);

    var t = m.totals;
    $("#more").hidden = false;
    $("#bars").innerHTML =
      bars("Suosituimmat sivut", sumBy(t.pv, pageName)) +
      bars("Kielet", sumBy(t.pv, function (p) { return LANG[langOf(p)]; })) +
      bars("Klikkaukset ulos", sumBy(t.ev, eventName)) +
      bars("Mistä kävijät tulevat", sumBy(t.ref, function (r) { return r === "(suora)" ? "Suoraan / ei tietoa" : r; })) +
      bars("Maat", sumBy(t.geo, country)) +
      bars("Laitteet", sumBy(t.dev, function (d) { return DEVICES[d] || d; }));
  }

  // daily visitors as bars, tooltip on hover/tap
  var lastSeries = null;
  function chart(series) {
    lastSeries = series;
    var plot = $("#plot"); if (!plot) return;
    var W = Math.max(280, plot.clientWidth), H = W < 560 ? 150 : 180, B = 24, T = 8;
    var n = series.length, max = Math.max(1, Math.max.apply(null, series.map(function (x) { return x.uv; })));
    var slot = W / n, bw = Math.max(2, slot - 2);
    var y = function (v) { return T + (H - T - B) * (1 - v / max); };
    var cols = series.map(function (s, i) {
      var top = y(s.uv), h = Math.max(s.uv ? 3 : 1, H - B - top), x = i * slot + 1;
      var r = Math.min(4, bw / 2, h);
      var d = "M" + x + "," + (H - B) + " V" + (H - B - h + r) + " Q" + x + "," + (H - B - h) + " " + (x + r) + "," + (H - B - h) +
        " H" + (x + bw - r) + " Q" + (x + bw) + "," + (H - B - h) + " " + (x + bw) + "," + (H - B - h + r) + " V" + (H - B) + " Z";
      return '<path class="bar' + (s.uv ? "" : " zero") + '" data-i="' + i + '" d="' + d + '"/>';
    }).join("");
    var lab = '<text x="0" y="' + (H - 6) + '">' + dayLabel(series[0].d) + '</text><text x="' + W + '" y="' + (H - 6) + '" text-anchor="end">Tänään</text>';
    plot.innerHTML = '<svg viewBox="0 0 ' + W + " " + H + '" role="img" aria-label="Kävijät päivittäin, ' + n + ' päivää">' + cols +
      '<g class="axis">' + lab + "</g></svg><div class=\"tip\" hidden></div>";
    var svg = plot.querySelector("svg"), tip = plot.querySelector(".tip"), on = null;
    function at(ev) {
      var r = svg.getBoundingClientRect();
      var i = Math.max(0, Math.min(n - 1, Math.floor((ev.clientX - r.left) / r.width * n)));
      var s = series[i];
      if (on) on.classList.remove("on");
      on = svg.querySelector('[data-i="' + i + '"]'); on.classList.add("on");
      tip.hidden = false;
      tip.innerHTML = "<b>" + dayLabel(s.d, true) + "</b>" + fmt(s.uv) + " kävijää";
      var left = (i + 0.5) * r.width / n, half = tip.offsetWidth / 2;
      tip.style.left = Math.max(half, Math.min(r.width - half, left)) + "px";
      tip.style.top = (y(s.uv) * r.height / H) + "px";
    }
    svg.addEventListener("pointermove", at);
    svg.addEventListener("pointerdown", at);
    svg.addEventListener("pointerleave", function () { if (on) on.classList.remove("on"); tip.hidden = true; });
  }
  var rz;
  window.addEventListener("resize", function () { clearTimeout(rz); rz = setTimeout(function () { if (lastSeries) chart(lastSeries); fit(); }, 150); });

  function renderPages() {
    var groups = {}, order = [];
    pages.forEach(function (p) { if (!groups[p.group]) { groups[p.group] = []; order.push(p.group); } groups[p.group].push(p); });
    $("#pages").innerHTML = order.length ? order.map(function (g) {
      return '<div class="prow"><div class="g">' + esc(niceGroup(g)) + '</div><div class="chips">' +
        groups[g].map(function (p) {
          return '<a class="chip" href="' + esc(p.url) + '?edit=1" title="Muokkaa: ' + esc(p.title) + '">' + esc(LANG[p.lang] || p.lang) + "</a>";
        }).join("") + "</div></div>";
    }).join("") : '<p class="empty">Sivulistaa ei löytynyt.</p>';
    badges();
    $("#pages").onclick = function (e) {
      var a = e.target.closest("a.chip"), v = $(".view");
      if (!a || !v || !v.offsetParent) return;
      e.preventDefault();
      show(a.getAttribute("href").replace(/\?edit=1$/, ""));
      if (v.getBoundingClientRect().top < 0 || v.getBoundingClientRect().top > innerHeight / 2) v.scrollIntoView({ behavior: "smooth", block: "start" });
    };
  }
  function fileName(file) {
    var p = pages.filter(function (x) { return x.file === file; })[0];
    return p ? niceGroup(p.group) + " · " + (LANG[p.lang] || p.lang) : file;
  }
  function pubText(msg) {
    return msg.replace(/^CMS:\s*/, "").replace(/ päivitti (\S+)$/, function (m, f) { return " päivitti: " + fileName(f); })
      .replace(/ perui julkaisun (\w+)$/, " perui aiemman julkaisun");
  }
  function dayWord(d) {
    var t = new Date(); t.setHours(0, 0, 0, 0);
    var n = Math.round((t - new Date(d.getFullYear(), d.getMonth(), d.getDate())) / 864e5);
    return n === 0 ? "tänään" : n === 1 ? "eilen" : d.toLocaleDateString("fi-FI");
  }
  function renderPubs(j) {
    var list = (j.publishes || []).filter(function (p) { return /^CMS:/.test(p.message); }).slice(0, 5);
    $("#pubs").innerHTML = list.length ? list.map(function (p) {
      var d = p.date ? new Date(p.date) : null;
      var when = d ? d.toLocaleDateString("fi-FI") + " klo " + d.toLocaleTimeString("fi-FI", { hour: "2-digit", minute: "2-digit" }) : "";
      return "<li><time>" + esc(when) + "</time><span>" + esc(pubText(p.message)) + '</span><button type="button" class="linkbtn" data-sha="' + esc(p.sha) + '">Näytä muutokset</button></li>';
    }).join("") : "<li>Ei vielä julkaisuja.</li>";
    var last = list[0] && list[0].date ? new Date(list[0].date) : null;
    $("#pubstat").textContent = last ? "Julkaistu " + dayWord(last) + " " + last.toLocaleTimeString("fi-FI", { hour: "2-digit", minute: "2-digit" }) : "";
    $("#pubs").onclick = function (e) { var b = e.target.closest("[data-sha]"); if (b) showPublish(b.getAttribute("data-sha")); };
  }

  // ---------- content: shared details and lists edited with forms (cms.config.mjs shared / collections) ----------
  var SHARED = C.shared || {}, COLLS = C.collections || {};
  var cinfo = { shared: {}, collections: {} }, cdata = {}, cbase = null, cbusy = false;
  var hasContent = Object.keys(SHARED).length + Object.keys(COLLS).length > 0;
  function loadContent() {
    if (!hasContent) return;
    $("#content").hidden = false;
    Promise.all([
      fetch("/cms/content.json", { cache: "no-cache" }).then(function (r) { return r.ok ? r.json() : {}; }).catch(function () { return {}; }),
      fetch("/api/content", { credentials: "same-origin", cache: "no-store" }).then(function (r) { return r.ok ? r.json() : null; }).catch(function () { return null; }),
    ]).then(function (r) {
      if (!r[1]) {
        $("#crows").innerHTML = '<p class="empty">Sisältöä ei saatu haettua juuri nyt. Päivitä sivu hetken päästä.</p>';
        var ta = $("#topadd"); if (ta) ta.hidden = true;
        return;
      }
      cinfo = { shared: (r[0] && r[0].shared) || {}, collections: (r[0] && r[0].collections) || {} };
      cdata = (r[1] && r[1].data) || {}; cbase = (r[1] && r[1].base) || null;
      renderContent();
      if (location.hash === "#sisalto") $("#content").scrollIntoView({ block: "start" });
    });
  }
  // current value: saved data, else what the HTML has
  function sharedVal(k) { return cdata.shared && k in cdata.shared ? cdata.shared[k] : (cinfo.shared[k] || {}).seed; }
  function items(name) { return (cdata.collections && cdata.collections[name]) || (cinfo.collections[name] || {}).seed || []; }
  function stored(name) { return !!(cdata.collections && cdata.collections[name]); }
  function titleOf(name, it) {
    var f = Object.keys(COLLS[name].fields || {}).filter(function (k) { var t = COLLS[name].fields[k].type; return !t || t === "text"; })[0];
    return (f && it[f]) || "(nimetön)";
  }
  function dateOf(name, it) {
    var f = Object.keys(COLLS[name].fields || {}).filter(function (k) { return COLLS[name].fields[k].type === "date"; })[0];
    return f && it[f] ? new Date(it[f] + "T12:00:00").toLocaleDateString("fi-FI", { weekday: "short", day: "numeric", month: "numeric", year: "numeric" }) : "";
  }
  // a choice field that is not on its first (default) option is worth showing in the list: "Muu tapahtuma"
  function choiceNote(name, it) {
    var fs = COLLS[name].fields || {};
    return Object.keys(fs).filter(function (k) { return fs[k].type === "choice" && it[k] && fs[k].options && it[k] !== fs[k].options[0]; }).map(function (k) { return it[k]; }).join(" · ");
  }
  function addMonths(iso, n) { var d = new Date(iso + "T12:00:00"); d.setMonth(d.getMonth() + n); return isoDay(d); }
  function pagesText(p) {
    var names = (p || []).map(function (u) { var x = pages.filter(function (y) { return y.url === u; })[0]; return x ? niceGroup(x.group) + (x.lang ? " (" + x.lang + ")" : "") : u; });
    return names.length ? "Näkyy: " + names.join(", ") : "Ei vielä millään sivulla";
  }
  function renderContent() {
    var rows = [];
    Object.keys(COLLS).forEach(function (n) {
      var l = items(n), hid = l.filter(function (x) { return x.hidden; }).length;
      if (COLLS[n].sort === "upcoming" && dateField(n)) {
        // events: how many are coming, how many have been held (past ones stay stored, so they can be counted)
        var df = dateField(n), today = isoDay(new Date()), year = today.slice(0, 4);
        var live = l.filter(function (x) { return !x.hidden; }), coming = live.filter(function (x) { return x[df] >= today; }).sort(function (a, b) { return a[df] < b[df] ? -1 : 1; });
        var past = live.filter(function (x) { return x[df] && x[df] < today; }), pastYear = past.filter(function (x) { return x[df].slice(0, 4) === year; }).length;
        var next = coming[0] ? dateOf(n, coming[0]) + " · " + titleOf(n, coming[0]) : "ei tulevia";
        rows.push('<div class="cevents"><div class="cev-head"><div><b>' + esc(COLLS[n].label) + "</b><span>Seuraava: " + esc(next) + "</span></div>" +
          '<button type="button" class="btn cev-add" data-c="add" data-n="' + esc(n) + '">+ Lisää ' + esc(COLLS[n].item || "uusi") + "</button></div>" +
          '<div class="cev-stats"><div><strong>' + coming.length + "</strong><span>tulossa</span></div><div><strong>" + pastYear + "</strong><span>järjestetty " + year + "</span></div><div><strong>" + past.length + "</strong><span>järjestetty yhteensä</span></div></div>" +
          '<button type="button" class="vbtn" data-c="coll" data-n="' + esc(n) + '">Näytä kaikki ja muokkaa</button></div>');
        return;
      }
      rows.push('<div class="crow"><div><b>' + esc(COLLS[n].label) + "</b><span>" + l.length + " kpl" + (hid ? " · " + hid + " piilossa" : "") + " · " + esc(pagesText((cinfo.collections[n] || {}).pages)) + "</span></div>" +
        '<button type="button" class="vbtn" data-c="coll" data-n="' + esc(n) + '">Muokkaa</button></div>');
    });
    // shared details (site colours) after the lists: events are edited far more often
    var keys = Object.keys(SHARED);
    if (keys.length) rows.push('<div class="crow"><div><b>' + sharedTitle() + "</b><span>" + esc(onlyColours() ? "Taustat, tekstit ja korostukset koko sivustolla" : keys.map(function (k) { return SHARED[k].label; }).join(", ")) + "</span></div>" +
      '<button type="button" class="vbtn" data-c="shared">Muokkaa</button></div>');
    $("#crows").innerHTML = rows.join("");
    // the green add button in the header: always one click away
    var evs = Object.keys(COLLS).filter(function (n) { return COLLS[n].sort === "upcoming"; })[0], ta = $("#topadd");
    if (ta && evs) { ta.hidden = false; ta.textContent = "+ Lisää " + (COLLS[evs].item || "uusi"); ta.onclick = function () { itemForm(evs, null); }; }
  }
  document.addEventListener("click", function (e) {
    var b = e.target.closest && e.target.closest("#crows [data-c]"); if (!b) return;
    var c = b.getAttribute("data-c");
    if (c === "shared") sharedForm(); else if (c === "add") itemForm(b.getAttribute("data-n"), null); else collList(b.getAttribute("data-n"));
  });
  // the editor asks for a form when a shared detail or list item is clicked on the page
  function openContent(o) {
    if (o.shared && SHARED[o.shared]) sharedForm(o.shared);
    else if (o.collection && COLLS[o.collection]) { var it = items(o.collection).filter(function (x) { return x.id === o.id; })[0]; if (it) itemForm(o.collection, it); else collList(o.collection); }
  }

  // ---- form fields ----
  function fieldHtml(key, f, v) {
    var id = "cf_" + key, t = f.type || "text", req = f.required ? " required" : "";
    var lab = '<label for="' + id + '">' + esc(f.label) + (f.required ? "" : ' <span class="opt">valinnainen</span>') + "</label>";
    if (t === "textarea") return lab + '<textarea id="' + id + '" name="' + key + '" rows="5"' + req + ">" + esc(v || "") + "</textarea>";
    if (t === "image") {
      var src = v && v.src ? v.src : "";
      return lab + '<div class="cimg" data-img="' + key + '"><img alt="" src="' + esc(src) + '"' + (src ? "" : " hidden") + '><div>' +
        '<button type="button" data-pick>' + (src ? "Vaihda kuva" : "Valitse kuva") + '</button> <button type="button" data-clear' + (src ? "" : " hidden") + ">Poista kuva</button>" +
        '<input type="file" accept="image/jpeg,image/png,image/webp" hidden></div></div>' +
        '<label for="' + id + '_alt">Kuvan kuvaus <span class="opt">näkövammaisille ja hakukoneille</span></label><input id="' + id + '_alt" name="' + key + '__alt" value="' + esc((v && v.alt) || "") + '">';
    }
    // a colour input always has a value, so data-set says whether one was chosen
    if (t === "color") return lab + '<div class="ccolor"><input id="' + id + '" name="' + key + '" type="color" value="' + esc(v || "#888888") + '" data-set="' + (v ? "1" : "") + '"><span>' + esc(v || "Ei väriä") + "</span>" +
      (f.required ? "" : '<button type="button" data-cclear' + (v ? "" : " hidden") + ">Poista väri</button>") + "</div>";
    // choice: one of f.options as big buttons (a card to fill, no typing)
    if (t === "choice") return lab + '<div class="cchoice" role="radiogroup">' + (f.options || []).map(function (o, i) {
      return '<label><input type="radio" name="' + key + '" value="' + esc(o) + '"' + ((v || f.options[0]) === o ? " checked" : "") + (i ? "" : ' id="' + id + '"') + "><span>" + esc(o) + "</span></label>";
    }).join("") + "</div>";
    var type = { date: "date", email: "email", phone: "tel", link: "text" }[t] || "text";
    var hint = t === "link" ? '<p class="kcms-hint">Esimerkiksi https://… , /sivu tai mailto:…</p>' : "";
    return lab + '<input id="' + id + '" name="' + key + '" type="' + type + '" value="' + esc(v || "") + '"' + req + ">" + hint;
  }
  // image picks: resized in the browser (max 2000 px) and sent with the save
  function wireImages(m, pending) {
    m.querySelectorAll(".ccolor").forEach(function (box) {
      var input = box.querySelector("input"), label = box.querySelector("span"), clear = box.querySelector("[data-cclear]");
      input.oninput = function () { input.setAttribute("data-set", "1"); label.textContent = input.value; if (clear) clear.hidden = false; };
      if (clear) clear.onclick = function () { input.setAttribute("data-set", ""); label.textContent = "Ei väriä"; clear.hidden = true; };
    });
    m.querySelectorAll("[data-img]").forEach(function (box) {
      var key = box.getAttribute("data-img"), file = box.querySelector("input[type=file]"), img = box.querySelector("img");
      box.querySelector("[data-pick]").onclick = function () { file.click(); };
      box.querySelector("[data-clear]").onclick = function () { pending[key] = null; img.hidden = true; this.hidden = true; box.querySelector("[data-pick]").textContent = "Valitse kuva"; };
      file.onchange = function () {
        if (!file.files[0]) return;
        shrink(file.files[0]).then(function (r) {
          pending[key] = r; img.src = r.url; img.hidden = false;
          box.querySelector("[data-clear]").hidden = false; box.querySelector("[data-pick]").textContent = "Vaihda kuva";
        }).catch(function () { toast("Kuvaa ei voitu lukea. Kokeile JPG- tai PNG-kuvaa."); });
      };
    });
  }
  function shrink(f) {
    return new Promise(function (ok, fail) {
      var url = URL.createObjectURL(f), im = new Image();
      im.onload = function () {
        var s = Math.min(1, 2000 / Math.max(im.width, im.height)), c = document.createElement("canvas");
        c.width = Math.round(im.width * s); c.height = Math.round(im.height * s);
        var g = c.getContext("2d"); g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height); g.drawImage(im, 0, 0, c.width, c.height);
        var data = c.toDataURL("image/jpeg", 0.86);
        ok({ url: data, data: data.split(",")[1] });
      };
      im.onerror = fail; im.src = url;
    });
  }
  function readForm(m, fields, pending, uploads) {
    var out = {};
    Object.keys(fields).forEach(function (k) {
      var f = fields[k], el = m.querySelector('[name="' + k + '"]');
      if (f.type === "image") {
        var alt = m.querySelector('[name="' + k + '__alt"]').value.trim();
        if (k in pending) { if (!pending[k]) out[k] = null; else { uploads.push({ data: pending[k].data }); out[k] = { src: "upload:" + (uploads.length - 1), alt: alt }; } }
        else { var cur = m.querySelector('[data-img="' + k + '"] img').getAttribute("src"); out[k] = cur ? { src: cur, alt: alt } : null; }
      } else if (f.type === "color") out[k] = el.getAttribute("data-set") ? el.value : null;
      else if (f.type === "choice") { var ch = m.querySelector('[name="' + k + '"]:checked'); out[k] = ch ? ch.value : null; }
      else out[k] = el.value.trim() || null;
    });
    return out;
  }
  function formModal(title, body, okText, onOk) {
    var m = modal(title, '<form class="cform" novalidate>' + body + '<p class="kcms-ask-err" role="alert" hidden></p></form>',
      '<button type="button" data-m="close">Peru</button><button type="button" class="kcms-primary" data-ok>' + esc(okText) + "</button>");
    m.setAttribute("data-keep", ""); // a form closes only from its buttons, not from a stray tap outside
    var err = m.querySelector(".kcms-ask-err");
    m.fail = function (msg) { err.textContent = msg; err.hidden = !msg; };
    m.querySelector("[data-ok]").onclick = function () { if (!cbusy) onOk(m); };
    m.querySelector("form").onsubmit = function (e) { e.preventDefault(); };
    setTimeout(function () { var f = m.querySelector("input,textarea"); if (f) f.focus(); }, 0);
    return m;
  }

  // ---- shared details ----
  function onlyColours() { var k = Object.keys(SHARED); return k.length && k.every(function (x) { return SHARED[x].type === "color"; }); }
  function sharedTitle() { return onlyColours() ? "Sivuston värit" : "Yhteiset tiedot"; }
  function sharedForm(focus) {
    var pending = {};
    var m = formModal(sharedTitle(), '<p class="kcms-hint">' + (onlyColours() ? "Muutos näkyy koko sivustolla. Poista väri palauttaa alkuperäisen." : "Muutos näkyy kaikilla sivuilla, joilla tieto on.") + "</p>" + Object.keys(SHARED).map(function (k) {
      return '<div class="cfield">' + fieldHtml(k, SHARED[k], sharedVal(k)) + '<p class="kcms-hint">' + esc(pagesText((cinfo.shared[k] || {}).pages)) + "</p></div>";
    }).join(""), "Tallenna ja julkaise", function (m) {
      var uploads = [], vals = readForm(m, SHARED, pending, uploads), ops = [];
      Object.keys(SHARED).forEach(function (k) { if (JSON.stringify(vals[k]) !== JSON.stringify(sharedVal(k) || null)) ops.push({ shared: k, value: vals[k] }); });
      if (!ops.length) { m.remove(); return; }
      saveContent({ ops: ops, uploads: uploads }, m, "Yhteiset tiedot tallennettu");
    });
    wireImages(m, pending);
    if (focus) setTimeout(function () { var f = m.querySelector('[name="' + focus + '"]'); if (f) f.focus(); }, 30);
  }

  // ---- lists ----
  var listModal = null;
  function collList(name) {
    var c = COLLS[name];
    if (listModal) listModal.remove();
    listModal = modal(c.label, '<div class="clist"></div>',
      '<button type="button" data-m="close">Sulje</button><button type="button" class="kcms-primary" data-add>+ Lisää ' + esc(c.item || "uusi") + "</button>");
    listModal.setAttribute("data-coll", name); // two lists may share a label
    listModal.querySelector("[data-add]").onclick = function () { itemForm(name, null); };
    drawList(name);
  }
  function drawList(name) {
    if (!listModal || !listModal.isConnected) return;
    var c = COLLS[name], l = items(name), up = c.sort === "upcoming", manual = c.sort !== "date" && !up, df = dateField(name), today = isoDay(new Date());
    var shown = c.sort === "date" ? l.slice().sort(function (a, b) { return String(b[df] || "").localeCompare(String(a[df] || "")); })
      : up ? l.slice().sort(function (a, b) { var pa = (a[df] || "9") < today, pb = (b[df] || "9") < today; return pa !== pb ? (pa ? 1 : -1) : pa ? String(b[df] || "").localeCompare(String(a[df] || "")) : String(a[df] || "9").localeCompare(String(b[df] || "9")); }) : l;
    var pastN = up ? shown.filter(function (x) { return x[df] && x[df] < today; }).length : 0;
    if (up && !listModal.showPast) shown = shown.filter(function (x) { return !(x[df] && x[df] < today); });
    listModal.querySelector(".clist").innerHTML = (shown.length ? shown.map(function (it, i) {
      return '<div class="citem' + (it.hidden ? " off" : "") + '" data-id="' + esc(it.id) + '"><div class="ct"><b>' + esc(titleOf(name, it)) + "</b><span>" +
        esc([dateOf(name, it), choiceNote(name, it), up && it[df] && it[df] < today ? "mennyt, ei näy sivulla" : "", up && c.showMonths && it[df] > addMonths(today, c.showMonths) ? "tulee sivun kalenteriin " + new Date(addMonths(it[df], -c.showMonths) + "T12:00:00").toLocaleDateString("fi-FI") : "", it.hidden ? "piilossa" : ""].filter(Boolean).join(" · ")) + '</span></div><div class="cb">' +
        (manual ? '<button type="button" data-do="up" title="Siirrä ylös"' + (i ? "" : " disabled") + '>↑</button><button type="button" data-do="down" title="Siirrä alas"' + (i < shown.length - 1 ? "" : " disabled") + ">↓</button>" : "") +
        '<button type="button" data-do="edit">Muokkaa</button>' + (up ? '<button type="button" data-do="copy" title="Uusi samoilla tiedoilla viikkoa myöhemmin">Kopioi</button>' : "") + '<button type="button" data-do="hide">' + (it.hidden ? "Näytä" : "Piilota") + '</button><button type="button" data-do="del" class="r-danger">Poista</button></div></div>';
    }).join("") : '<p class="empty">' + (up ? "Ei tulevia. Lisää uusi alta." : "Listalla ei ole vielä kohteita.") + "</p>") +
      (pastN ? '<p class="cpast"><button type="button" data-past>' + (listModal.showPast ? "Piilota menneet" : "Näytä menneet (" + pastN + ")") + "</button></p>" : "") +
      '<p class="kcms-hint">' + (up ? "Lähin ensin. Menneet katoavat sivulta itsestään" + (c.showMonths ? ", ja sivun kalenteri näyttää " + c.showMonths + " kuukautta eteenpäin" : "") + "." : esc(pagesText((cinfo.collections[name] || {}).pages)) + (c.sort === "date" ? ". Uusin ensin päivämäärän mukaan." : "")) + " Jokainen muutos julkaistaan sivulle noin minuutissa.</p>";
    listModal.querySelector(".clist").onclick = function (e) {
      if (e.target.closest("[data-past]")) { listModal.showPast = !listModal.showPast; drawList(name); return; }
      var b = e.target.closest("[data-do]"); if (!b || cbusy) return;
      var id = b.closest("[data-id]").getAttribute("data-id"), it = items(name).filter(function (x) { return x.id === id; })[0], what = b.getAttribute("data-do");
      if (what === "edit") itemForm(name, it);
      if (what === "copy") { var cp = Object.assign({}, it); delete cp.id; delete cp.hidden; if (cp[df]) { var t1 = isoDay(new Date()); do { cp[df] = addDays(cp[df], 7); } while (cp[df] < t1); } itemForm(name, null, cp); }
      if (what === "hide") saveContent({ ops: [{ collection: name, put: Object.assign({}, it, { hidden: !it.hidden }) }] }, null, it.hidden ? "Näytetään taas" : "Piilotettu");
      if (what === "del") ask("Poistetaanko " + (c.item || "kohde") + "?", "“" + titleOf(name, it) + "” poistetaan sivuilta. Poiston voi perua julkaisuhistoriasta.", "Poista").then(function (yes) {
        if (yes && !cbusy) saveContent({ ops: [{ collection: name, remove: id }] }, null, "Poistettu");
      });
      if (what === "up" || what === "down") {
        var ids = items(name).map(function (x) { return x.id; }), i = ids.indexOf(id), j = what === "up" ? i - 1 : i + 1;
        ids.splice(j, 0, ids.splice(i, 1)[0]);
        saveContent({ ops: [{ collection: name, order: ids }] }, null, "Järjestys tallennettu");
      }
    };
  }
  function isoDay(d) { return d.getFullYear() + "-" + ("0" + (d.getMonth() + 1)).slice(-2) + "-" + ("0" + d.getDate()).slice(-2); }
  function addDays(iso, n) { var d = new Date(iso + "T12:00:00"); d.setDate(d.getDate() + n); return isoDay(d); }
  function dateField(name) { return Object.keys(COLLS[name].fields || {}).filter(function (k) { return COLLS[name].fields[k].type === "date"; })[0]; }
  // from: prefilled values for a new item (Kopioi); field `default` fills an empty new form
  function itemForm(name, it, from) {
    var c = COLLS[name], pending = {}, isNew = !it, up = c.sort === "upcoming", df = dateField(name);
    if (isNew) {
      it = { id: Math.random().toString(36).slice(2, 10) };
      Object.keys(c.fields).forEach(function (k) { if (c.fields[k].default !== undefined) it[k] = c.fields[k].default; });
      if (df) {
        var t0 = isoDay(new Date()), cf = Object.keys(c.fields).filter(function (k) { return c.fields[k].type === "choice" && c.fields[k].default; })[0];
        var last = items(name).filter(function (x) { return !x.hidden && (!cf || !x[cf] || x[cf] === c.fields[cf].default); }).map(function (x) { return x[df] || ""; }).filter(function (d) { return d >= t0; }).sort().pop();
        it[df] = up && last ? addDays(last, 7) : t0;
      }
      if (from) Object.keys(from).forEach(function (k) { it[k] = from[k]; });
    }
    var repeat = isNew && up && df ? '<div class="cfield"><label for="cf__repeat">Toista viikoittain <span class="opt">valinnainen</span></label>' +
      '<input id="cf__repeat" name="__repeat" type="number" min="1" max="30" value="1" inputmode="numeric">' +
      '<p class="kcms-hint">Kuinka monta kertaa lisätään, viikon välein samana viikonpäivänä. 1 = vain tämä päivä.</p></div>' : "";
    var m = formModal((isNew ? "Uusi " : "Muokkaa: ") + (c.item || c.label), Object.keys(c.fields).map(function (k) {
      return '<div class="cfield">' + fieldHtml(k, c.fields[k], it[k]) + "</div>";
    }).join("") + repeat + (isNew ? "" : '<label class="ccheck"><input type="checkbox" name="__hidden"' + (it.hidden ? " checked" : "") + "> Piilossa sivuilta</label>"),
    "Tallenna ja julkaise", function (m) {
      var uploads = [], vals = readForm(m, c.fields, pending, uploads), miss = Object.keys(c.fields).filter(function (k) { return c.fields[k].required && !vals[k]; });
      if (miss.length) { m.fail(miss.map(function (k) { return c.fields[k].label; }).join(", ") + ": pakollinen tieto puuttuu."); return; }
      if (up && df && vals[df] && vals[df] < isoDay(new Date()) && !m.pastOk && (isNew || vals[df] !== it[df])) {
        m.pastOk = true; m.fail("Päivä on jo mennyt, joten tapahtuma ei näy sivulla. Tarkista päivä, tai paina Tallenna uudelleen, jos tämä on tarkoituksella.");
        return;
      }
      var item = Object.assign({ id: it.id }, vals), h = m.querySelector('[name="__hidden"]');
      if (h ? h.checked : it.hidden) item.hidden = true;
      Object.keys(item).forEach(function (k) { if (item[k] === null) delete item[k]; });
      var rep = m.querySelector('[name="__repeat"]'), times = rep ? Math.max(1, Math.min(30, parseInt(rep.value, 10) || 1)) : 1, ops = [{ collection: name, put: item }];
      for (var w = 1; w < times && item[df]; w++) ops.push({ collection: name, put: Object.assign({}, item, { id: Math.random().toString(36).slice(2, 10) }, (function () { var o = {}; o[df] = addDays(item[df], 7 * w); return o; })()) });
      if (uploads.length && times > 1) { m.fail("Kuvan kanssa voi lisätä vain yhden kerrallaan. Lisää ensin yksi, sitten kopioi."); return; }
      saveContent({ ops: ops, uploads: uploads }, m, isNew ? (times > 1 ? times + " lisätty" : "Lisätty") : "Tallennettu");
    });
    wireImages(m, pending);
  }

  // ---- publish ----
  function loadPubs() { get(30).then(renderPubs).catch(function () {}); }
  function saveContent(body, form, done) {
    var names = body.ops.map(function (o) { return o.collection; }).filter(function (n) { return n && !stored(n); });
    if (names.length) { body.seeds = {}; names.forEach(function (n) { body.seeds[n] = (cinfo.collections[n] || {}).seed || []; }); }
    if (cbase) body.base = cbase;
    cbusy = true; if (form) form.fail("");
    phase({ phase: "save" });
    fetch("/api/content", { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
      .then(function (r) { return r.json().then(function (j) { return { ok: r.ok, code: r.status, j: j }; }); })
      .then(function (o) {
        cbusy = false;
        if (o.code === 401) { phase({ phase: "error" }); return relogin().then(function (ok) { if (ok) saveContent(body, form, done); }); }
        if (o.code === 409 && o.j.conflict) {
          phase({ phase: "error" });
          var who = o.j.self ? "Sinä itse (toisessa ikkunassa)" : o.j.by || "Joku muu";
          return askAlt("Kohtaa on muutettu välillä", who + " muutti juuri saman kohdan.\n\nLataa uusin: näet hänen muutoksensa ja voit tehdä omasi uudelleen.\nTallenna silti: oma versiosi korvaa hänen muutoksensa.",
            "Lataa uusin", "Tallenna silti").then(function (v) {
            if (v === "alt") { if (form) form.remove(); refreshContent(); }
            else if (v === true) { body.force = true; saveContent(body, form, done); }
          });
        }
        if (!o.ok) { phase({ phase: "error" }); if (form) form.fail(o.j.error || "Tallennus epäonnistui."); else toast(o.j.error || "Tallennus epäonnistui."); return; }
        cdata = o.j.data || {}; cbase = o.j.commit || cbase;
        if (form) form.remove();
        renderContent(); Object.keys(COLLS).forEach(function (n) { if (listModal && listModal.isConnected && listModal.getAttribute("data-coll") === n) drawList(n); });
        phase({ phase: "deploy" });
        waitDeploy(o.j.commit, Date.now(), done + " ✓");
        loadPubs();
      })
      .catch(function () { cbusy = false; phase({ phase: "error" }); if (form) form.fail("Yhteysvirhe. Yritä uudelleen."); else toast("Yhteysvirhe. Yritä uudelleen."); });
  }
  function refreshContent() {
    fetch("/api/content", { credentials: "same-origin", cache: "no-store" }).then(function (r) { return r.json(); }).then(function (j) {
      cdata = j.data || {}; cbase = j.base || null; renderContent();
      Object.keys(COLLS).forEach(function (n) { if (listModal && listModal.isConnected && listModal.getAttribute("data-coll") === n) drawList(n); });
    });
  }
  function askAlt(title, text, alt, ok) {
    return new Promise(function (done) {
      var m = modal(title, '<p class="kcms-ask-text">' + esc(text) + "</p>",
        '<button type="button" data-m="close">Peru</button><button type="button" data-alt>' + esc(alt) + '</button><button type="button" data-m="yes" class="kcms-primary kcms-danger">' + esc(ok) + "</button>");
      m.addEventListener("click", function (e) {
        if (e.target.closest('[data-m="yes"]')) { m.remove(); done(true); }
        else if (e.target.closest("[data-alt]")) { m.remove(); done("alt"); }
      });
      new MutationObserver(function (r, o) { if (!m.isConnected) { o.disconnect(); done(false); } }).observe(document.body, { childList: true });
    });
  }
  // expired session while a form is open: sign in again in a dialog, nothing typed is lost
  function relogin(error) {
    return new Promise(function (done) {
      var m = modal("Kirjaudu uudelleen", '<form class="cform"><p class="kcms-hint">Istunto on vanhentunut. Kirjaudu, niin tallennus jatkuu.</p>' +
        '<label>Sähköposti</label><input name="email" type="email" autocomplete="username"><label>Salasana</label><input name="password" type="password" autocomplete="current-password">' +
        (error ? '<p class="kcms-ask-err" role="alert">' + esc(error) + "</p>" : "") + "</form>",
        '<button type="button" data-m="close">Peru</button><button type="button" class="kcms-primary" data-ok>Kirjaudu</button>');
      var sent = false;
      var go = function () {
        if (sent) return; sent = true;
        var f = m.querySelector("form");
        fetch("/api/login", { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: f.email.value, password: f.password.value }) })
          .then(function (r) { return r.json().then(function (j) { return { ok: r.ok, j: j }; }); })
          .then(function (o) { m.remove(); if (o.ok) done(true); else relogin(o.j.error || "Kirjautuminen epäonnistui.").then(done); })
          .catch(function () { m.remove(); relogin("Yhteysvirhe. Yritä uudelleen.").then(done); });
      };
      m.querySelector("[data-ok]").onclick = go;
      m.querySelector("form").onsubmit = function (e) { e.preventDefault(); go(); };
      new MutationObserver(function (r, o) { if (!m.isConnected) { o.disconnect(); done(false); } }).observe(document.body, { childList: true });
      setTimeout(function () { m.querySelector('[name="email"]').focus(); }, 0);
    });
  }

  // ---------- dialogs (same look as the editor's) ----------
  function modal(title, body, actions) {
    var m = document.createElement("div");
    m.className = "kcms-modal"; m.setAttribute("role", "dialog"); m.setAttribute("aria-modal", "true"); m.setAttribute("aria-label", title);
    m.innerHTML = '<div class="kcms-card"><div class="kcms-head"><b>' + esc(title) + '</b><button type="button" data-m="close" aria-label="Sulje">✕</button></div>' + body +
      (actions ? '<div class="kcms-actions">' + actions + "</div>" : "") + "</div>";
    m.addEventListener("click", function (e) { if ((e.target === m && !m.hasAttribute("data-keep")) || e.target.closest('[data-m="close"]')) m.remove(); });
    m.addEventListener("keydown", function (e) { if (e.key === "Escape") m.remove(); });
    document.body.appendChild(m);
    setTimeout(function () { var f = m.querySelector('[data-m="close"]'); if (f) f.focus(); }, 0);
    return m;
  }
  function ask(title, text, ok) {
    return new Promise(function (done) {
      var m = modal(title, '<p class="kcms-ask-text">' + esc(text) + "</p>",
        '<button type="button" data-m="close">Peru</button><button type="button" data-m="yes" class="kcms-primary kcms-danger">' + esc(ok) + "</button>");
      m.addEventListener("click", function (e) { if (e.target.closest('[data-m="yes"]')) { m.remove(); done(true); } });
      new MutationObserver(function (r, o) { if (!m.isConnected) { o.disconnect(); done(false); } }).observe(document.body, { childList: true });
    });
  }

  // one publish: what it changed, and undo
  function showPublish(sha) {
    var m = modal("Julkaisun muutokset", '<div class="hist">Haetaan…</div>');
    fetch("/api/history?sha=" + encodeURIComponent(sha), { credentials: "same-origin", cache: "no-store" })
      .then(function (r) { return r.json().then(function (j) { return { ok: r.ok, j: j }; }); })
      .then(function (o) {
        var box = m.querySelector(".hist");
        if (!o.ok) { box.textContent = o.j.error || "Haku epäonnistui."; return; }
        var d = new Date(o.j.date), byPage = {};
        o.j.changes.forEach(function (c) { var k = c.page || "@" + (c.group || ""); (byPage[k] = byPage[k] || []).push(c); });
        box.innerHTML = '<p class="kcms-hint">' + esc(pubText(o.j.message)) + " · " + esc(d.toLocaleDateString("fi-FI") + " klo " + d.toLocaleTimeString("fi-FI", { hour: "2-digit", minute: "2-digit" })) + "</p>" +
          (o.j.changes.length ? Object.keys(byPage).map(function (pg) {
            return "<h4>" + esc(pg[0] === "@" ? pg.slice(1) : fileName(pg)) + '</h4><ul class="chg">' + byPage[pg].map(function (c) {
              return "<li><b>" + esc(c.what) + "</b>" + (c.from || c.to ? '<span class="ft">' + (c.from ? '<s>' + esc(c.from) + "</s>" : "") + (c.from && c.to ? " → " : "") + (c.to ? "<ins>" + esc(c.to) + "</ins>" : "") + "</span>" : "") + "</li>";
            }).join("") + "</ul>";
          }).join("") : "<p>Ei sisältömuutoksia.</p>") +
          '<div class="kcms-actions"><button type="button" data-m="close">Sulje</button>' +
          (o.j.changes.length ? '<button type="button" class="kcms-primary kcms-danger" data-undo>Peru tämä julkaisu</button>' : "") + "</div>";
        var u = box.querySelector("[data-undo]");
        if (u) u.onclick = function () {
          m.remove();
          ask("Perutaanko julkaisu?", "Sivu palautetaan siihen, mitä se oli ennen tätä julkaisua. Myöhemmin muokattuihin kohtiin ei kosketa.", "Peru julkaisu").then(function (yes) {
            if (yes) undoPublish(sha);
          });
        };
      })
      .catch(function () { m.querySelector(".hist").textContent = "Yhteysvirhe."; });
  }
  var undoing = false;
  function undoPublish(sha) {
    if (undoing) return; undoing = true;
    phase({ phase: "save" });
    fetch("/api/history", { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ sha: sha }) })
      .then(function (r) { return r.json().then(function (j) { return { ok: r.ok, j: j }; }); })
      .then(function (o) {
        undoing = false;
        if (!o.ok) { phase({ phase: "error" }); toast(o.j.error || "Peruminen epäonnistui."); return; }
        phase({ phase: "deploy" });
        if (hasContent) refreshContent();
        waitDeploy(o.j.commit, Date.now());
      })
      .catch(function () { undoing = false; phase({ phase: "error" }); toast("Yhteysvirhe. Yritä uudelleen."); });
  }
  function waitDeploy(commit, start, msg) {
    fetch("/cms/version.json?ts=" + Date.now(), { cache: "no-store" }).then(function (r) { return r.json(); }).then(function (v) {
      if (v.sha && v.sha.indexOf(commit) === 0) { phase({ phase: "done" }); toast(msg || "Julkaisu peruttu ✓"); $("#vframe").src = view.url; }
      else if (Date.now() - start > 5 * 60 * 1000) phase({ phase: "slow" });
      else setTimeout(function () { waitDeploy(commit, start, msg); }, 5000);
    }).catch(function () { setTimeout(function () { waitDeploy(commit, start, msg); }, 5000); });
  }


  start();
})();
