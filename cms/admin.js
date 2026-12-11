/* Paneeli inline editor. Loaded only when the <prefix>_admin_ui cookie is set (see cms/build.mjs).
   Site settings (name, languages, storage prefix…) arrive as window.CMS_CONFIG, added by the build.
   Edit mode: click any text to edit it; the popover on a selected element offers the tools
   that fit it: links, images, videos, hide/show, and for list items move/copy/delete.
   "Sivun tiedot" edits the page title and search description, "Poistetut" restores deleted items.
   "Kumoa" / "Tee uudelleen" step back and forth through every change (also Cmd/Ctrl+Z, Cmd/Ctrl+Shift+Z, Ctrl+Y).
   "Julkaise" saves everything in one commit and waits for the new deploy.
   The page menu jumps to another page or language version (edit mode stays on); "Hallintapaneeli" opens /admin.
   Inside the dashboard preview frame (/admin) the toolbar stays hidden: the dashboard draws the buttons
   and drives this file over postMessage ("kcms" commands in, "kcms-state" out).
   Unpublished changes are kept as a draft in this browser (texts and settings in localStorage, new files in
   IndexedDB) and offered back when the page is opened again; an expired session asks to sign in again.
   The API re-checks the session and validates every value; this file only drives the UI. */
(function () {
  if (window.__paneeli) return;
  window.__paneeli = true;
  var C = window.CMS_CONFIG || { brand: { name: "" }, prefix: "cms", languages: {}, v: "1" };
  var meta = document.querySelector('meta[name="cms-page"]');
  if (!meta) return;
  var PAGE = meta.content;
  var EMBED = false;
  try { EMBED = window.parent !== window && window.parent.location.pathname === "/admin"; } catch (e) {}
  function tell(msg) { if (EMBED) { msg.type = "kcms-state"; window.parent.postMessage(msg, location.origin); } }
  // dialogs and file pickers open in the dashboard when embedded, so they are full size and get the click
  var HOST = EMBED ? window.parent.document : document;
  var css = document.createElement("link");
  css.rel = "stylesheet"; css.href = "/cms/admin.css?v=" + C.v;
  document.head.appendChild(css);

  var state = blank();
  state.on = false; state.sel = null; state.link = null; state.busy = false; state.removed = {};
  // the published version this view shows; on publish the server checks nobody has changed the same items since
  var base = null, draftBase = null;
  fetch("/cms/version.json?ts=" + Date.now(), { cache: "no-store" }).then(function (r) { return r.json(); }).then(function (v) { base = v.sha || null; }).catch(function () {});
  function blank() { return { t: {}, i: {}, v: {}, a: {}, h: {}, d: {}, o: {}, m: null, add: [], addRemove: [], uploads: [] }; }
  function resetChanges() { var b = blank(); for (var k in b) state[k] = b[k]; state.removed = {}; }
  // true when this page also exists in other languages (from the page list), for the publish reminder
  var multiLang = false;

  function h(tag, attrs, html) {
    var e = document.createElement(tag);
    for (var k in attrs || {}) e.setAttribute(k, attrs[k]);
    if (html != null) e.innerHTML = html;
    return e;
  }
  function esc(s) { return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"); }
  function n(o) { return Object.keys(o).length; }
  function dirtyCount() {
    return n(state.t) + n(state.i) + n(state.v) + n(state.a) + n(state.h) + n(state.d) + n(state.o) +
      state.add.length + state.addRemove.length + (state.m ? 1 : 0);
  }
  function sha10(s) {
    return crypto.subtle.digest("SHA-1", new TextEncoder().encode(s)).then(function (buf) {
      return Array.prototype.map.call(new Uint8Array(buf), function (x) { return ("0" + x.toString(16)).slice(-2); }).join("").slice(0, 10);
    });
  }

  // ---------- toolbar ----------
  var bar = h("div", { class: "kcms-bar", role: "toolbar", "aria-label": "Sisällönhallinta" },
    '<span class="kcms-brand"><i aria-hidden="true"></i>' + esc(C.brand.name) + ' ylläpito</span>' +
    '<button type="button" data-a="home">← Hallintapaneeli</button>' +
    '<label class="kcms-pagesel"><span>Sivu</span><select aria-label="Vaihda muokattava sivu tai kieli"></select></label>' +
    '<span class="kcms-mode">Esikatselu</span>' +
    '<button type="button" data-a="edit" role="switch" aria-checked="false">Muokkaus</button>' +
    '<span class="kcms-pair"><button type="button" data-a="undo" disabled aria-label="Kumoa" title="Kumoa">↶</button>' +
    '<button type="button" data-a="redo" disabled aria-label="Tee uudelleen" title="Tee uudelleen">↷</button></span>' +
    '<button type="button" data-a="meta">Sivun tiedot</button>' +
    '<button type="button" data-a="trash">Poistetut</button>' +
    '<button type="button" data-a="publish" class="kcms-primary" disabled>Julkaise</button>' +
    '<button type="button" data-a="discard" class="kcms-link" disabled>Peru muutokset</button>' +
    '<span class="kcms-status" aria-live="polite"></span>');
  var statusEl = bar.querySelector(".kcms-status");
  function status(msg, kind) { statusEl.textContent = msg || ""; statusEl.className = "kcms-status" + (kind ? " " + kind : ""); tell({ status: msg || "", kind: kind || "" }); }
  function refreshBar() {
    var c = dirtyCount();
    bar.querySelector('[data-a="publish"]').disabled = !c || state.busy;
    bar.querySelector('[data-a="discard"]').disabled = !c || state.busy;
    bar.querySelector('[data-a="publish"]').textContent = c ? "Julkaise (" + c + ")" : "Julkaise";
    bar.querySelector('[data-a="edit"]').classList.toggle("kcms-active", state.on);
    bar.querySelector('[data-a="edit"]').setAttribute("aria-checked", state.on ? "true" : "false");
    bar.querySelector('[data-a="undo"]').disabled = (!past.length && !typing) || state.busy;
    bar.querySelector('[data-a="redo"]').disabled = !future.length || state.busy;
    var mode = bar.querySelector(".kcms-mode");
    mode.textContent = state.on ? "Muokkaustila" : (c ? "Julkaisematta" : "Esikatselu");
    mode.title = state.on ? "Klikkaa tekstiä tai kuvaa muokataksesi" : (c ? "Sivulla on julkaisemattomia muutoksia" : "Kytke Muokkaus päälle aloittaaksesi");
    bar.classList.toggle("kcms-editing", state.on);
    saveDraft();
    tell({ page: location.pathname, count: c, on: state.on, busy: state.busy,
      undo: !bar.querySelector('[data-a="undo"]').disabled, redo: !bar.querySelector('[data-a="redo"]').disabled });
  }

  // ---------- helpers on elements ----------
  function kindOf(el) {
    if (el.hasAttribute("data-cms-k")) return el.getAttribute("data-cms-k");
    return el.hasAttribute("data-cms-c") ? "c" : null;
  }
  function keyOf(el) { return el.getAttribute("data-cms") || el.getAttribute("data-cms-c"); }
  function cKey(el) { return el.getAttribute("data-cms-c"); }
  function hideKey(el) { return keyOf(el); }
  function hideTarget(el) {
    if (kindOf(el) !== "i") return el;
    var p = el;
    while (p.parentElement && /^(PICTURE|FIGURE)$/.test(p.parentElement.tagName)) p = p.parentElement;
    return p;
  }
  function parentTarget(el) {
    var p = el.parentElement;
    while (p && p !== document.body) { if (p.hasAttribute("data-cms-c") || p.hasAttribute("data-cms")) return p; p = p.parentElement; }
    return null;
  }
  function sig(el) {
    if (el.tagName === "SECTION" || el.tagName === "LI") return el.tagName;
    var c = (el.getAttribute("class") || "").split(/\s+/).filter(function (x) { return x && x.indexOf("kcms") !== 0; }).sort();
    return el.tagName + "." + c.join(".");
  }
  function listOf(el) {
    if (!el || !el.hasAttribute("data-cms-c")) return null;
    var p = el.parentElement;
    if (!p || !p.hasAttribute("data-cms-list")) return null;
    var s = sig(el);
    var items = Array.prototype.filter.call(p.children, function (c) { return c.hasAttribute("data-cms-c") && sig(c) === s; });
    return items.length && items.indexOf(el) >= 0 ? { parent: p, key: p.getAttribute("data-cms-list"), items: items } : null;
  }
  function recordOrder(list) {
    var fresh = listOf(list.items[0]) || list;
    state.o[fresh.key] = fresh.items.map(cKey);
  }
  function editableLink(el) {
    var a = state.link;
    if (a && (el === a || el.contains(a) || a.contains(el))) return a;
    if (el.tagName === "A") return el;
    return el.closest ? el.closest("a") : null;
  }

  // ---------- selection popover ----------
  var pop = h("div", { class: "kcms-pop", role: "dialog", "aria-label": "Valitun kohdan työkalut" });
  pop.hidden = true;
  function select(el) {
    if (state.sel) state.sel.classList.remove("kcms-sel");
    state.sel = el;
    if (!el) { pop.hidden = true; state.link = null; tell({ sel: null }); return; }
    el.classList.add("kcms-sel");
    var k = kindOf(el), locked = el.hasAttribute("data-cms-lock");
    var hidden = hideTarget(el).classList.contains("kcms-hidden");
    var list = listOf(el), link = editableLink(el);
    var label = { t: "Teksti", i: "Kuva", v: "Video", c: el.tagName === "SECTION" ? "Osio" : (list ? "Listan kohta" : "Lohko") }[k] || "Kohta";
    var tools = [];
    var b = function (act, txt, title) { tools.push({ p: act, txt: txt }); return '<button type="button" data-p="' + act + '"' + (title ? ' title="' + title + '"' : "") + ">" + txt + "</button>"; };
    var html = '<span class="kcms-kind">' + label + (locked ? " · lukittu" : "") + "</span>";
    if (locked) html += '<span class="kcms-note">' + esc(C.lockNote || "Tätä kohtaa ei voi muokata täällä.") + "</span>";
    if (link && !locked) html += b("link", "Muokkaa linkkiä");
    if (k === "i") html += b("img", "Vaihda kuva") + b("alt", "Kuvan kuvaus");
    if (k === "v") html += b("video", "Vaihda video") + b("poster", "Vaihda kansikuva");
    if (list) {
      var idx = list.items.indexOf(el);
      if (idx > 0) html += b("up1", "↑ Siirrä");
      if (idx < list.items.length - 1) html += b("down1", "↓ Siirrä");
      html += b("copy", "+ Kopioi") + b("delete", "Poista");
    }
    if (!locked) html += b("hide", hidden ? "Näytä" : "Piilota");
    if (k === "t" && !locked && state.t[keyOf(el)] !== undefined) html += b("revert", "Palauta teksti");
    if (parentTarget(el)) html += b("parent", "↑ Ylempi taso", "Valitse ympäröivä lohko");
    if (EMBED) { pop.hidden = true; tell({ sel: { label: label + (locked ? " · lukittu" : ""), locked: locked, tools: tools } }); return; }
    pop.innerHTML = html;
    pop.hidden = false;
    var r = el.getBoundingClientRect();
    var top = window.scrollY + r.top - pop.offsetHeight - 8;
    if (top < window.scrollY + 70) top = window.scrollY + r.bottom + 8;
    pop.style.top = top + "px";
    pop.style.left = Math.max(8, Math.min(window.scrollX + r.left, window.scrollX + document.documentElement.clientWidth - pop.offsetWidth - 8)) + "px";
  }

  // ---------- edit mode ----------
  function makeEditable(root, on) {
    var els = root.querySelectorAll ? Array.prototype.slice.call(root.querySelectorAll('[data-cms-k="t"]')) : [];
    if (root.matches && root.matches('[data-cms-k="t"]')) els.push(root);
    els.forEach(function (el) {
      if (el.hasAttribute("data-cms-lock")) return;
      if (on) { el.setAttribute("contenteditable", "true"); el.setAttribute("spellcheck", "true"); }
      else el.removeAttribute("contenteditable");
    });
  }
  function setEdit(on) {
    state.on = on;
    document.documentElement.classList.toggle("kcms-on", on);
    makeEditable(document.body, on);
    // elements hidden by an earlier publish are shown faded while editing so they can be restored
    document.querySelectorAll("[data-cms-hidden]").forEach(function (el) {
      if (on) { el.hidden = false; el.classList.add("kcms-hidden"); }
      else if (el.classList.contains("kcms-hidden")) el.hidden = true;
    });
    // videos must not swallow clicks while editing
    document.querySelectorAll('[data-cms-k="v"]').forEach(function (v) { if (on) v.pause(); });
    if (!on) select(null);
    refreshBar();
  }
  function markDirty(el, dirty) { el.classList.toggle("kcms-dirty", !!dirty); refreshBar(); }

  // ---------- undo / redo ----------
  // One history step per change: the change maps plus the touched elements, before and after.
  // A scope {el, html:true} keeps the element's inner HTML (texts); {el} keeps its attributes and
  // its child nodes themselves, so moved, copied and deleted items come back as the same elements.
  var past = [], future = [], typing = null;
  var MAPS = ["t", "i", "v", "a", "h", "d", "o", "m", "add", "addRemove"];
  var MAC = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
  bar.querySelector('[data-a="undo"]').title = "Kumoa (" + (MAC ? "⌘Z" : "Ctrl+Z") + ")";
  bar.querySelector('[data-a="redo"]').title = "Tee uudelleen (" + (MAC ? "⌘⇧Z" : "Ctrl+Y") + ")";
  function descMeta() { return document.querySelector('meta[name="description"]'); }
  function attrsOf(el) {
    var o = {};
    Array.prototype.forEach.call(el.attributes, function (a) {
      if (a.name === "contenteditable" || a.name === "spellcheck") return;
      o[a.name] = a.name === "class" ? a.value.replace(/(^|\s)kcms-sel(?=\s|$)/g, " ").trim() : a.value;
    });
    return o;
  }
  function snap(scopes) {
    var d = descMeta(), st = JSON.parse(JSON.stringify(MAPS.reduce(function (o, k) { o[k] = state[k]; return o; }, {})));
    st.removed = Object.assign({}, state.removed);
    return {
      state: st, title: document.title, desc: d ? d.getAttribute("content") : null,
      dom: scopes.map(function (s) {
        return { el: s.el, attrs: attrsOf(s.el), html: s.html ? s.el.innerHTML : null, kids: s.html ? null : Array.prototype.slice.call(s.el.childNodes) };
      })
    };
  }
  function restore(sn) {
    MAPS.forEach(function (k) { state[k] = JSON.parse(JSON.stringify(sn.state[k])); });
    state.removed = Object.assign({}, sn.state.removed);
    sn.dom.forEach(function (d) {
      var el = d.el;
      Array.prototype.slice.call(el.attributes).forEach(function (a) {
        if (a.name !== "contenteditable" && a.name !== "spellcheck" && !(a.name in d.attrs)) el.removeAttribute(a.name);
      });
      for (var n in d.attrs) if (el.getAttribute(n) !== d.attrs[n]) el.setAttribute(n, d.attrs[n]);
      if (d.html != null) { if (el.innerHTML !== d.html) el.innerHTML = d.html; }
      else el.replaceChildren.apply(el, d.kids);
      if (el.tagName === "VIDEO") el.load();
    });
    document.title = sn.title;
    if (descMeta() && sn.desc != null) descMeta().setAttribute("content", sn.desc);
    closeModal(); select(null);
    makeEditable(document.body, state.on);
    refreshBar();
  }
  function begin(scopes, label) {
    finishTyping();
    return { scopes: scopes, label: label, before: snap(scopes) };
  }
  function commit(step) {
    step.after = snap(step.scopes);
    past.push(step); if (past.length > 200) past.shift();
    future = [];
    refreshBar();
  }
  function finishTyping() {
    var t = typing; typing = null;
    if (t && t.el.innerHTML !== t.before.dom[0].html) commit(t); else refreshBar();
  }
  function undo() {
    finishTyping();
    var s = past.pop(); if (!s) return;
    restore(s.before); future.push(s); refreshBar();
    status("Kumottu: " + s.label + ".");
  }
  function redo() {
    finishTyping();
    var s = future.pop(); if (!s) return;
    restore(s.after); past.push(s); refreshBar();
    status("Tehty uudelleen: " + s.label + ".");
  }
  // typing in one text is one step: it starts on the first keystroke and ends when the text loses focus
  document.addEventListener("beforeinput", function (e) {
    var el = state.on && e.target.closest && e.target.closest('[data-cms-k="t"]');
    if (!el || (typing && typing.el === el)) return;
    typing = begin([{ el: el, html: true }], "tekstin muokkaus");
    typing.el = el;
    refreshBar();
  });
  document.addEventListener("focusout", function (e) {
    if (typing && !typing.el.contains(e.relatedTarget)) finishTyping();
  });
  document.addEventListener("keydown", function (e) {
    if (!(e.metaKey || e.ctrlKey) || e.altKey) return;
    var key = (e.key || "").toLowerCase();
    var isRedo = (key === "z" && e.shiftKey) || (key === "y" && e.ctrlKey && !e.metaKey);
    if (key !== "z" && !isRedo) return;
    var t = e.target;
    if (t && t.closest && t.closest("input,textarea,.kcms-modal")) return;
    // while a text is being typed, the browser's own undo steps through the keystrokes
    if (typing && typing.el.contains(t) && (isRedo || typing.el.innerHTML !== typing.before.dom[0].html)) return;
    if (!past.length && !future.length && !typing) return;
    e.preventDefault();
    if (isRedo) redo(); else undo();
  });

  // shared details and list items are filled from content data: they open their form in the dashboard
  function contentOf(el) {
    var s = el.closest("[data-shared]");
    if (s) return { shared: s.getAttribute("data-shared"), label: ((C.shared || {})[s.getAttribute("data-shared")] || {}).label || "Yhteinen tieto" };
    var it = el.closest("[data-collection] [data-item-id]");
    if (!it) return null;
    var name = it.closest("[data-collection]").getAttribute("data-collection");
    return { collection: name, id: it.getAttribute("data-item-id"), label: ((C.collections || {})[name] || {}).label || "Lista" };
  }
  document.querySelectorAll("[data-shared],[data-collection] [data-item-id]").forEach(function (el) {
    var o = contentOf(el); if (o && !el.title) el.title = "Muokkaa lomakkeella: " + o.label;
  });
  document.addEventListener("click", function (e) {
    if (!state.on) return;
    if (e.target.closest(".kcms-bar,.kcms-pop,.kcms-modal")) return;
    if (state.busy) { e.preventDefault(); return; } // publishing: the page is about to reload
    var co = contentOf(e.target);
    if (co) {
      e.preventDefault(); e.stopPropagation(); select(null);
      if (EMBED) tell({ open: { shared: co.shared, collection: co.collection, id: co.id } });
      else dialog({ title: co.label, text: "Tätä muokataan hallintapaneelin Sisältö-osiossa, ja muutos näkyy kaikilla sivuilla, joilla se on.", ok: "Avaa hallintapaneeli" })
        .then(function (ok) { if (ok) leave("/admin#sisalto"); });
      return;
    }
    var a = e.target.closest("a");
    if (a) e.preventDefault(); // links don't navigate while editing
    var el = e.target.closest("[data-cms],[data-cms-c]");
    if (el) { state.link = a || null; select(el); }
  }, true);
  document.addEventListener("input", function (e) {
    var el = e.target.closest && e.target.closest('[data-cms-k="t"]');
    if (!el || !state.on) return;
    state.t[keyOf(el)] = el.innerHTML;
    markDirty(el, true);
  });
  document.addEventListener("paste", function (e) {
    if (!state.on || !e.target.closest || !e.target.closest('[contenteditable="true"]')) return;
    e.preventDefault();
    document.execCommand("insertText", false, (e.clipboardData || window.clipboardData).getData("text/plain"));
  });
  document.addEventListener("keydown", function (e) {
    if (!state.on) return;
    var el = e.target.closest && e.target.closest('[contenteditable="true"]');
    if (el && e.key === "Enter" && !e.shiftKey && !/^(P|LI|DD|TD)$/.test(el.tagName)) e.preventDefault();
    if (e.key === "Escape") { select(null); closeModal(); }
  });
  window.addEventListener("resize", function () { if (state.sel) select(state.sel); });
  var originals = {};
  document.addEventListener("focusin", function (e) {
    var el = e.target.closest && e.target.closest('[data-cms-k="t"]');
    if (el && originals[keyOf(el)] == null) originals[keyOf(el)] = el.innerHTML;
  });

  // ---------- popover actions ----------
  pop.addEventListener("click", function (e) {
    var b = e.target.closest("button"); if (b) popAct(b.getAttribute("data-p"));
  });
  // file: already chosen in the dashboard (its click opens the picker, so every browser allows it)
  function popAct(act, file) {
    if (!state.sel || state.busy) return;
    var el = state.sel, k = keyOf(el);
    var pickFile = function (accept, cb) { if (file) cb(file); else chooseFile(accept, cb); };
    if (act === "parent") { var p = parentTarget(el); state.link = p && (p.tagName === "A" ? p : p.closest("a")); select(p); return; }
    if (act === "hide") {
      var t = hideTarget(el), now = !t.classList.contains("kcms-hidden"), hk = hideKey(el);
      var hs = begin([{ el: t }], now ? "piilotus" : "näyttäminen");
      t.classList.toggle("kcms-hidden", now);
      var was = t.hasAttribute("data-cms-hidden");
      if (now === was) delete state.h[hk]; else state.h[hk] = now;
      markDirty(t, state.h.hasOwnProperty(hk));
      commit(hs); select(el); return;
    }
    if (act === "revert") {
      var rs = begin([{ el: el, html: true }], "tekstin palautus");
      if (originals[k] != null) el.innerHTML = originals[k];
      delete state.t[k]; markDirty(el, false); commit(rs); select(el); return;
    }
    if (act === "alt") {
      return dialog({ title: "Kuvan kuvaus", text: "Kerro lyhyesti, mitä kuvassa on. Kuvaus auttaa näkövammaisia ja hakukoneita.",
        fields: [{ name: "v", value: el.getAttribute("alt") || "" }], ok: "Tallenna" }).then(function (r) {
        if (!r) return;
        var as = begin([{ el: el }], "kuvan kuvaus");
        el.setAttribute("alt", r.v);
        state.i[k] = Object.assign({}, state.i[k] || {}, { alt: r.v });
        markDirty(el, true); commit(as);
      });
    }
    if (act === "img") return pickFile("image/jpeg,image/png,image/webp", function (f) { prepareImage(f, function (idx, url) {
      var pic = el.parentElement;
      var is = begin(pic && pic.tagName === "PICTURE" ? [{ el: pic }, { el: el }] : [{ el: el }], "kuvan vaihto");
      state.i[k] = Object.assign({}, state.i[k] || {}, { src: "upload:" + idx });
      if (pic && pic.tagName === "PICTURE") pic.querySelectorAll("source").forEach(function (s) { s.remove(); });
      el.removeAttribute("srcset"); el.removeAttribute("sizes"); el.src = url;
      markDirty(el, true); commit(is); status("Kuva vaihdettu. Julkaise, kun olet valmis.");
    }); });
    if (act === "poster") return pickFile("image/jpeg,image/png,image/webp", function (f) { prepareImage(f, function (idx, url) {
      var ps = begin([{ el: el }], "kansikuvan vaihto");
      state.v[k] = Object.assign({}, state.v[k] || {}, { poster: "upload:" + idx });
      el.setAttribute("poster", url); markDirty(el, true); commit(ps); status("Kansikuva vaihdettu.");
    }); });
    if (act === "video") return pickFile("video/mp4,video/webm", function (f) {
      if (f.size > 3 * 1024 * 1024) { status("Video on liian suuri (enintään 3 Mt). Pakkaa video ensin.", "err"); return; }
      readB64(f, function (data) {
        var idx = addUpload(data);
        var vs = begin([{ el: el }], "videon vaihto");
        state.v[k] = Object.assign({}, state.v[k] || {}, { src: "upload:" + idx });
        el.querySelectorAll("source").forEach(function (s) { s.remove(); });
        el.src = URL.createObjectURL(f); el.load();
        markDirty(el, true); commit(vs); status("Video vaihdettu. Julkaise, kun olet valmis.");
      });
    });
    if (act === "link") return editLink(el);
    if (act === "up1" || act === "down1") return move(el, act === "up1" ? -1 : 1);
    if (act === "copy") return copyItem(el);
    if (act === "delete") return deleteItem(el);
  }

  function chooseFile(accept, cb) {
    var input = HOST.createElement("input");
    input.type = "file"; input.accept = accept;
    input.onchange = function () { if (input.files[0]) cb(input.files[0]); };
    input.click();
  }
  function readB64(blob, cb) {
    var rd = new FileReader();
    rd.onload = function () { cb(String(rd.result).split(",")[1]); };
    rd.readAsDataURL(blob);
  }
  function prepareImage(file, done) {
    status("Valmistellaan kuvaa…");
    var im = new Image();
    im.onload = function () {
      var s = Math.min(1, 2000 / Math.max(im.width, im.height));
      var c = document.createElement("canvas");
      c.width = Math.round(im.width * s); c.height = Math.round(im.height * s);
      c.getContext("2d").drawImage(im, 0, 0, c.width, c.height);
      var type = file.type === "image/png" ? "image/png" : "image/jpeg";
      c.toBlob(function (blob) {
        if (!blob || blob.size > 2.4 * 1024 * 1024) { status("Kuva on liian suuri. Käytä pienempää kuvaa.", "err"); return; }
        readB64(blob, function (data) { done(addUpload(data), URL.createObjectURL(blob)); });
      }, type, 0.85);
    };
    im.onerror = function () { status("Kuvaa ei voitu avata.", "err"); };
    im.src = URL.createObjectURL(file);
  }

  // ---------- links ----------
  var HREF_OK = /^(https?:\/\/[^/\s]|mailto:|tel:|\/(?!\/)|#)[^\s"'<>`\\]*$/i;
  function editLink(el) {
    var a = editableLink(el);
    if (!a) return;
    dialog({ title: "Linkin osoite", text: "Esimerkiksi https://kauppa.fi/sivu, /fi, mailto:nimi@yritys.fi tai tel:+358…",
      fields: [{ name: "v", value: a.getAttribute("href") || "" }], ok: "Tallenna" }).then(function (r) { if (r) setLink(el, a, r.v.trim()); });
  }
  function setLink(el, a, href) {
    if (!HREF_OK.test(href)) { status("Linkin osoite ei kelpaa. Käytä muotoa https://…, /sivu, mailto: tai tel:.", "err"); return; }
    var block = a.closest('[data-cms-k="t"]');
    var inText = block && block !== a;
    if (!inText && !a.hasAttribute("data-cms-a")) { status("Tämän linkin osoitetta ei voi muokata.", "err"); return; }
    var ls = begin([inText ? { el: block, html: true } : { el: a }], "linkin muutos");
    a.setAttribute("href", href);
    if (inText) { state.t[keyOf(block)] = block.innerHTML; markDirty(block, true); }
    else { state.a[a.getAttribute("data-cms-a")] = { href: href }; markDirty(a, true); }
    commit(ls); status("Linkki päivitetty.");
  }

  // ---------- list items: move, copy, delete ----------
  function move(el, dir) {
    var list = listOf(el); if (!list) return;
    var i = list.items.indexOf(el), other = list.items[i + dir];
    if (!other) return;
    var ms = begin([{ el: list.parent }], "siirto");
    if (dir < 0) list.parent.insertBefore(el, other); else list.parent.insertBefore(el, other.nextSibling);
    recordOrder(list); markDirty(el, true); commit(ms); select(el);
    el.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }
  function cloneFor(el, id) {
    var copy = el.cloneNode(true);
    copy.classList.remove("kcms-sel", "kcms-dirty");
    var all = [copy].concat(Array.prototype.slice.call(copy.querySelectorAll("*")));
    var jobs = [];
    all.forEach(function (node) {
      node.classList.remove("kcms-sel", "kcms-dirty");
      node.removeAttribute("contenteditable"); node.removeAttribute("spellcheck");
      if (node.id) node.id = node.id + "-" + id;
      ["data-cms", "data-cms-c", "data-cms-a", "data-cms-list"].forEach(function (attr) {
        var old = node.getAttribute(attr); if (!old) return;
        jobs.push(sha10(id + "|" + old).then(function (hash) { node.setAttribute(attr, old.charAt(0) + hash); }));
      });
    });
    return Promise.all(jobs).then(function () { copy.setAttribute("data-cms-clone", id); return copy; });
  }
  function copyItem(el) {
    var list = listOf(el); if (!list) return;
    var id = "n" + Array.prototype.map.call(crypto.getRandomValues(new Uint8Array(4)), function (x) { return ("0" + x.toString(16)).slice(-2); }).join("");
    var from = cKey(el);
    cloneFor(el, id).then(function (copy) {
      var cs = begin([{ el: el.parentNode }], "kopiointi");
      el.parentNode.insertBefore(copy, el.nextSibling);
      // the copy is built from the template, so keep what is shown now: texts, images, links
      copy.querySelectorAll('[data-cms-k="t"]').forEach(function (t) { if (!t.hasAttribute("data-cms-lock")) state.t[keyOf(t)] = t.innerHTML; });
      if (copy.matches('[data-cms-k="t"]')) state.t[keyOf(copy)] = copy.innerHTML;
      copy.querySelectorAll('[data-cms-k="i"]').forEach(function (img) {
        var src = img.getAttribute("src") || "";
        if (/^\/img\//.test(src)) state.i[keyOf(img)] = { src: src, alt: img.getAttribute("alt") || "" };
      });
      [copy].concat(Array.prototype.slice.call(copy.querySelectorAll("[data-cms-a]"))).forEach(function (a) {
        if (a.hasAttribute("data-cms-a") && HREF_OK.test(a.getAttribute("href") || "")) state.a[a.getAttribute("data-cms-a")] = { href: a.getAttribute("href") };
      });
      state.add.push({ id: id, from: from, after: from });
      recordOrder(listOf(copy));
      makeEditable(copy, true);
      markDirty(copy, true); commit(cs); select(copy);
      status("Kopio lisätty. Muokkaa sen tekstit ja julkaise.");
    });
  }
  function deleteItem(el) {
    var list = listOf(el); if (!list) return;
    var label = (el.innerText || el.textContent || "").replace(/\s+/g, " ").trim().slice(0, 60) || el.tagName.toLowerCase();
    dialog({ title: "Poistetaanko tämä kohta?", text: label, ok: "Poista", danger: true }).then(function (ok) { if (ok) removeItem(el, list, label); });
  }
  function removeItem(el, list, label) {
    var ds = begin([{ el: list.parent }], "poisto");
    var clone = el.getAttribute("data-cms-clone"), k = cKey(el);
    if (clone) {
      var local = state.add.filter(function (x) { return x.id === clone; }).length;
      state.add = state.add.filter(function (x) { return x.id !== clone; });
      if (!local) state.addRemove.push(clone);
      // drop the copy's own edits too, so nothing orphaned stays in content/overrides.json
      [el].concat(Array.prototype.slice.call(el.querySelectorAll("[data-cms],[data-cms-a]"))).forEach(function (node) {
        [[node.getAttribute("data-cms"), null], [node.getAttribute("data-cms-a"), "a"]].forEach(function (pair) {
          var key = pair[0]; if (!key) return;
          var part = pair[1] || { t: "t", i: "i", v: "v" }[key.charAt(0)]; if (!part) return;
          if (local) delete state[part][key]; else state[part][key] = null;
        });
      });
    } else {
      state.d[k] = label;
      state.removed[k] = { el: el, parent: el.parentNode, next: el.nextSibling, label: label };
    }
    var rest = list.items.filter(function (x) { return x !== el; });
    el.remove(); select(null);
    if (rest.length) recordOrder({ parent: list.parent, key: list.key, items: rest });
    commit(ds); status("Kohta poistettu. Kumoa palauttaa sen heti, Poistetut myös julkaisun jälkeen.");
  }

  // ---------- modal dialogs: page info (SEO) and deleted items ----------
  var modal = null;
  function closeModal() { if (modal) { modal.remove(); modal = null; } }
  function openModal(title, body) {
    closeModal();
    modal = HOST.createElement("div");
    modal.className = "kcms-modal"; modal.setAttribute("role", "dialog"); modal.setAttribute("aria-modal", "true"); modal.setAttribute("aria-label", title);
    modal.innerHTML = '<div class="kcms-card"><div class="kcms-head"><b>' + esc(title) + '</b><button type="button" data-m="close" aria-label="Sulje">✕</button></div>' + body + "</div>";
    modal.addEventListener("click", function (e) { if (e.target === modal || e.target.closest('[data-m="close"]')) closeModal(); });
    modal.addEventListener("keydown", function (e) { if (e.key === "Escape") closeModal(); });
    HOST.body.appendChild(modal);
    setTimeout(function () { var f = modal && modal.querySelector("input,textarea,button"); if (f) f.focus(); }, 0);
    return modal;
  }
  // confirm()/prompt() replacement: resolves true/false, or the field values ({name: value}) / null
  function dialog(o) {
    return new Promise(function (done) {
      var d = HOST.createElement("div"), fields = o.fields || [];
      d.className = "kcms-modal kcms-ask"; d.setAttribute("role", "alertdialog"); d.setAttribute("aria-modal", "true"); d.setAttribute("aria-label", o.title);
      d.innerHTML = '<div class="kcms-card"><div class="kcms-head"><b>' + esc(o.title) + "</b></div>" +
        (o.text ? '<p class="kcms-ask-text">' + esc(o.text) + "</p>" : "") +
        fields.map(function (f) {
          return (f.label ? "<label>" + esc(f.label) + "</label>" : "") + '<input name="' + f.name + '" type="' + (f.type || "text") + '"' +
            (f.auto ? ' autocomplete="' + f.auto + '"' : "") + ' value="' + esc(f.value || "") + '">';
        }).join("") +
        (o.error ? '<p class="kcms-ask-err" role="alert">' + esc(o.error) + "</p>" : "") +
        '<div class="kcms-actions"><button type="button" data-m="no">' + esc(o.cancel || "Peru") + '</button>' +
        (o.alt ? '<button type="button" data-m="alt">' + esc(o.alt) + "</button>" : "") +
        '<button type="button" data-m="yes" class="kcms-primary' + (o.danger ? " kcms-danger" : "") + '">' + esc(o.ok || "OK") + "</button></div></div>";
      function close(yes) {
        var v = !yes ? (fields.length ? null : false) : !fields.length ? true :
          fields.reduce(function (r, f) { r[f.name] = d.querySelector('[name="' + f.name + '"]').value; return r; }, {});
        d.remove(); done(v);
      }
      d.addEventListener("click", function (e) {
        if (e.target === d || e.target.closest('[data-m="no"]')) close(false);
        else if (e.target.closest('[data-m="yes"]')) close(true);
        else if (e.target.closest('[data-m="alt"]')) { d.remove(); done("alt"); }
      });
      d.addEventListener("keydown", function (e) {
        if (e.key === "Escape") { e.preventDefault(); close(false); }
        if (e.key === "Enter" && e.target.tagName === "INPUT") { e.preventDefault(); close(true); }
      });
      HOST.body.appendChild(d);
      var first = d.querySelector("input") || d.querySelector('[data-m="yes"]');
      setTimeout(function () { first.focus(); if (first.select) first.select(); }, 0);
    });
  }

  function openMeta() {
    var descEl = document.querySelector('meta[name="description"]');
    var cur = { title: (state.m && state.m.title) || document.title, description: (state.m && state.m.description) || (descEl ? descEl.getAttribute("content") : "") };
    var m = openModal("Sivun tiedot hakukoneille",
      '<label>Otsikko <span class="kcms-count" data-for="title"></span></label><input name="title" maxlength="120" value="' + esc(cur.title) + '">' +
      '<p class="kcms-hint">Näkyy selaimen välilehdessä ja Googlen hakutuloksissa. Suositus enintään 60 merkkiä.</p>' +
      '<label>Kuvaus <span class="kcms-count" data-for="description"></span></label><textarea name="description" rows="4" maxlength="300">' + esc(cur.description) + "</textarea>" +
      '<p class="kcms-hint">Googlen hakutuloksen teksti. Suositus 120–160 merkkiä.</p>' +
      '<div class="kcms-actions"><button type="button" data-m="close">Peru</button><button type="button" class="kcms-primary" data-m="save">Tallenna</button></div>');
    var count = function () {
      m.querySelector('[data-for="title"]').textContent = m.querySelector('[name="title"]').value.length + " / 60";
      m.querySelector('[data-for="description"]').textContent = m.querySelector('[name="description"]').value.length + " / 160";
    };
    m.addEventListener("input", count); count();
    m.querySelector('[data-m="save"]').addEventListener("click", function () {
      var t = m.querySelector('[name="title"]').value.trim(), d = m.querySelector('[name="description"]').value.trim();
      var es = begin([], "sivun tiedot");
      state.m = { title: t, description: d };
      document.title = t; if (descEl) descEl.setAttribute("content", d);
      commit(es); closeModal(); status("Sivun tiedot päivitetty. Julkaise, kun olet valmis.");
    });
  }
  function openTrash() {
    var m = openModal("Poistetut kohdat", '<div class="kcms-list">Haetaan…</div>');
    fetch("/api/page?page=" + encodeURIComponent(PAGE), { credentials: "same-origin", cache: "no-store" })
      .then(function (r) { return r.ok ? r.json() : { deleted: {} }; })
      .catch(function () { return { deleted: {} }; })
      .then(function (j) {
        var rows = [];
        Object.keys(state.removed).forEach(function (k) { rows.push({ k: k, label: state.removed[k].label, local: true }); });
        Object.keys(j.deleted || {}).forEach(function (k) { if (!state.removed[k] && state.d[k] !== null) rows.push({ k: k, label: j.deleted[k], local: false }); });
        var box = m.querySelector(".kcms-list");
        if (!rows.length) { box.innerHTML = "<p>Tällä sivulla ei ole poistettuja kohtia.</p>"; return; }
        box.innerHTML = rows.map(function (r) {
          return '<div class="kcms-row"><span>' + esc(r.label) + (r.local ? " <em>(julkaisematon)</em>" : "") + '</span><button type="button" data-k="' + esc(r.k) + '">Palauta</button></div>';
        }).join("") + '<p class="kcms-hint">Julkaistut poistot palautuvat näkyviin seuraavan julkaisun jälkeen.</p>';
        box.addEventListener("click", function (e) {
          var b = e.target.closest("[data-k]"); if (!b) return;
          var k = b.getAttribute("data-k"), r = state.removed[k];
          var ts = begin(r ? [{ el: r.parent }] : [], "palautus");
          if (r) { r.parent.insertBefore(r.el, r.next && r.next.parentNode === r.parent ? r.next : null); delete state.removed[k]; delete state.d[k]; }
          else state.d[k] = null;
          b.closest(".kcms-row").remove(); commit(ts); status("Kohta palautetaan." + (r ? "" : " Julkaise, niin se näkyy taas."));
        });
      });
  }

  // ---------- publish ----------
  function publish(force) {
    force = force === true;
    finishTyping();
    if (!dirtyCount() || state.busy) return;
    // send only the uploads still in use: an undone image or video swap leaves its file behind
    var used = [], at = {};
    function remap(val) {
      if (typeof val !== "string" || !/^upload:\d+$/.test(val)) return val;
      var n = +val.slice(7);
      if (!(n in at)) { at[n] = used.length; used.push(state.uploads[n]); }
      return "upload:" + at[n];
    }
    function media(map, fields) {
      var out = {};
      Object.keys(map).forEach(function (key) {
        var x = map[key];
        if (x && typeof x === "object") { x = Object.assign({}, x); fields.forEach(function (f) { if (f in x) x[f] = remap(x[f]); }); }
        out[key] = x;
      });
      return out;
    }
    var images = media(state.i, ["src"]), videos = media(state.v, ["src", "poster"]);
    var payload = { page: PAGE, t: state.t, i: images, v: videos, a: state.a, h: state.h, d: state.d, o: state.o, add: state.add, addRemove: state.addRemove, uploads: used };
    if (state.m) payload.m = state.m;
    if (draftBase || base) payload.base = draftBase || base;
    if (force) payload.force = true;
    var body = JSON.stringify(payload);
    if (body.length > 4.2 * 1024 * 1024) { status("Liian paljon kuvia tai videoita kerralla. Julkaise osissa.", "err"); return; }
    state.busy = true; makeEditable(document, false); refreshBar(); status("Tallennetaan…"); tell({ phase: "save" });
    fetch("/api/save", { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: body })
      .then(function (r) { return r.json().then(function (j) { return { ok: r.ok, code: r.status, j: j }; }); })
      .then(function (o) {
        if (!o.ok) {
          state.busy = false; makeEditable(document, state.on); refreshBar();
          if (o.code === 401) { tell({ phase: "login" }); status("Istunto vanheni. Kirjaudu, niin julkaisu jatkuu."); return relogin().then(function (ok) { if (ok) publish(); else { status("Muutokset ovat tallessa luonnoksena. Kirjaudu ja julkaise uudelleen.", "err"); tell({ phase: "error" }); } }); }
          if (o.code === 409 && o.j.conflict) { tell({ phase: "error" }); return conflict(o.j); }
          status(o.j.error || "Tallennus epäonnistui.", "err"); tell({ phase: "error" }); return;
        }
        resetChanges(); dropDraft(); past.length = 0; future.length = 0;
        base = o.j.commit || base; draftBase = null;
        var multi = multiLang ? " Muista päivittää myös muut kieliversiot." : "";
        if (o.j.others) multi = " " + who(o.j.others) + " teki tälle sivulle muutoksia samaan aikaan; nekin säilyivät." + multi;
        status("Tallennettu. Julkaistaan, noin minuutti…" + multi);
        tell({ phase: "deploy", multi: !!multi });
        waitForDeploy(o.j.commit, Date.now(), multi);
      })
      .catch(function () { state.busy = false; makeEditable(document, state.on); refreshBar(); tell({ phase: "error" }); status("Yhteysvirhe. Muutokset ovat yhä tallessa tällä sivulla.", "err"); });
  }
  function who(x) {
    var t = x.at ? new Date(x.at) : null;
    return (x.self ? "Sinä itse (toisessa ikkunassa)" : x.by || "Joku muu") + (t ? " (klo " + t.toLocaleTimeString("fi-FI", { hour: "2-digit", minute: "2-digit" }) + ")" : "");
  }
  // someone else published the same items of this page after it was opened
  function conflict(j) {
    status("Ei julkaistu: " + who(j) + " muutti samoja kohtia. Muutoksesi ovat tallessa.", "err");
    return dialog({
      title: "Sivua on muutettu välillä",
      text: who(j) + " julkaisi tämän sivun sen jälkeen, kun avasit sen, ja muutti " + (j.count > 1 ? j.count + " samaa kohtaa" : "saman kohdan") + " kuin sinä.\n\n" +
        "Lataa uusin versio: näet toisen muutokset, ja paneeli tarjoaa omasi luonnoksena niiden päälle.\n" +
        "Julkaise silti: omat muutoksesi korvaavat toisen muutokset näissä kohdissa.",
      alt: "Lataa uusin versio", ok: "Julkaise silti", danger: true,
    }).then(function (v) {
      if (v === "alt") latest(j.sha, Date.now());
      else if (v === true) publish(true);
    });
  }
  // reload once the other publish is on the site (it may still be deploying)
  function latest(sha, start) {
    state.busy = true; refreshBar(); status("Haetaan uusinta versiota…");
    fetch("/cms/version.json?ts=" + Date.now(), { cache: "no-store" }).then(function (r) { return r.json(); }).then(function (v) {
      if (!sha || (v.sha && v.sha.indexOf(sha) === 0) || Date.now() - start > 3 * 60 * 1000) { rebaseDraft(v.sha); location.reload(); }
      else { status("Toisen tekemä julkaisu on vielä tulossa sivulle, hetki…"); setTimeout(function () { latest(sha, start); }, 5000); }
    }).catch(function () { setTimeout(function () { latest(sha, start); }, 5000); });
  }
  function waitForDeploy(commit, start, note) {
    fetch("/cms/version.json?ts=" + Date.now(), { cache: "no-store" }).then(function (r) { return r.json(); }).then(function (v) {
      if (v.sha && commit && v.sha.indexOf(commit) === 0) {
        status("Julkaistu ✓" + note, "ok"); tell({ phase: "done" });
        setTimeout(function () { location.reload(); }, 1500);
      } else if (Date.now() - start > 5 * 60 * 1000) {
        state.busy = false; makeEditable(document, state.on); refreshBar();
        status("Muutokset on tallennettu, mutta julkaisu ei näy vielä. Päivitä sivu hetken päästä.", "err"); tell({ phase: "slow" });
      } else setTimeout(function () { waitForDeploy(commit, start, note); }, 5000);
    }).catch(function () { setTimeout(function () { waitForDeploy(commit, start, note); }, 5000); });
  }

  // ---------- expired session: sign in again without losing anything ----------
  var email = "";
  function relogin(error) {
    return dialog({ title: "Kirjaudu uudelleen", text: "Istunto on vanhentunut. Muutoksesi ovat tallessa: kirjaudu, niin julkaisu jatkuu.",
      fields: [{ name: "email", label: "Sähköposti", type: "email", auto: "username", value: email }, { name: "password", label: "Salasana", type: "password", auto: "current-password" }],
      ok: "Kirjaudu", error: error }).then(function (r) {
      if (!r) return false;
      return fetch("/api/login", { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: r.email, password: r.password }) })
        .then(function (x) { return x.json().then(function (j) { return { ok: x.ok, j: j }; }); })
        .then(function (o) { if (o.ok) { email = r.email; return true; } return relogin(o.j.error || "Kirjautuminen epäonnistui."); })
        .catch(function () { return relogin("Yhteysvirhe. Yritä uudelleen."); });
    });
  }

  // ---------- draft: unpublished changes survive a reload, a crash or switching pages ----------
  // "restoring" stays on until the saved draft has been offered, so the empty start does not overwrite it
  var DKEY = C.prefix + "_draft:" + PAGE, restoring = true, draftOk = false;
  function saveDraft() {
    if (restoring) return;
    try {
      if (!dirtyCount()) { if (localStorage.getItem(DKEY)) localStorage.removeItem(DKEY); draftOk = true; return; }
      localStorage.setItem(DKEY, JSON.stringify({ at: Date.now(), n: dirtyCount(), base: draftBase || base, s: MAPS.reduce(function (o, k) { o[k] = state[k]; return o; }, {}) }));
      draftOk = true;
    } catch (e) { draftOk = false; }
  }
  function idb(mode, fn) {
    return new Promise(function (ok, no) {
      try {
        var r = indexedDB.open(C.prefix + "-cms", 1);
        r.onupgradeneeded = function () { r.result.createObjectStore("uploads"); };
        r.onsuccess = function () { var tx = r.result.transaction("uploads", mode), q = fn(tx.objectStore("uploads")); tx.oncomplete = function () { ok(q && q.result); }; tx.onerror = function () { no(tx.error); }; };
        r.onerror = function () { no(r.error); };
      } catch (e) { no(e); }
    });
  }
  function addUpload(data) {
    var n = state.uploads.push({ data: data }) - 1;
    var all = state.uploads.map(function (u) { return u.data; });
    idb("readwrite", function (st) { return st.put(all, PAGE); }).catch(function () {});
    return n;
  }
  function rebaseDraft(sha) {
    try { var d = JSON.parse(localStorage.getItem(DKEY) || "null"); if (d && sha) { d.base = sha; localStorage.setItem(DKEY, JSON.stringify(d)); } } catch (e) {}
  }
  function dropDraft() {
    try { localStorage.removeItem(DKEY); } catch (e) {}
    idb("readwrite", function (st) { return st.delete(PAGE); }).catch(function () {});
  }
  function readDraft() {
    try { var d = JSON.parse(localStorage.getItem(DKEY) || "null"); return d && d.s ? d : null; } catch (e) { return null; }
  }
  function b64url(data) {
    var bin = atob(data), u = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
    return URL.createObjectURL(new Blob([u]));
  }
  function byKey(k) { return document.querySelector('[data-cms="' + k + '"],[data-cms-c="' + k + '"]'); }
  function restoreDraft(d, files) {
    restoring = true;
    if (d.base) draftBase = d.base;
    var s = d.s, chain = Promise.resolve();
    state.uploads = (files || []).map(function (x) { return { data: x }; });
    var media = function (v) { if (typeof v === "string" && /^upload:\d+$/.test(v)) { var u = state.uploads[+v.slice(7)]; return u ? b64url(u.data) : null; } return v; };
    // copies first: they are rebuilt from their template item with the same id, so their keys match the draft
    (s.add || []).forEach(function (x) {
      chain = chain.then(function () {
        var src = document.querySelector('[data-cms-c="' + x.from + '"]'); if (!src) return;
        var after = document.querySelector('[data-cms-c="' + x.after + '"]') || src;
        return cloneFor(src, x.id).then(function (copy) { after.parentNode.insertBefore(copy, after.nextSibling); });
      });
    });
    return chain.then(function () {
      MAPS.forEach(function (k) { if (k in s) state[k] = s[k]; });
      Object.keys(state.t).forEach(function (k) {
        var el = byKey(k); if (!el || state.t[k] == null) return;
        if (originals[k] == null) originals[k] = el.innerHTML;
        el.innerHTML = state.t[k]; el.classList.add("kcms-dirty");
      });
      Object.keys(state.i).forEach(function (k) {
        var el = byKey(k), v = state.i[k]; if (!el || !v) return;
        if (v.src) {
          var url = media(v.src), pic = el.parentElement;
          if (url) { if (pic && pic.tagName === "PICTURE") pic.querySelectorAll("source").forEach(function (x) { x.remove(); }); el.removeAttribute("srcset"); el.removeAttribute("sizes"); el.src = url; }
        }
        if (typeof v.alt === "string") el.setAttribute("alt", v.alt);
        el.classList.add("kcms-dirty");
      });
      Object.keys(state.v).forEach(function (k) {
        var el = byKey(k), v = state.v[k]; if (!el || !v) return;
        if (v.src && media(v.src)) { el.querySelectorAll("source").forEach(function (x) { x.remove(); }); el.src = media(v.src); el.load(); }
        if (v.poster && media(v.poster)) el.setAttribute("poster", media(v.poster));
        el.classList.add("kcms-dirty");
      });
      Object.keys(state.a).forEach(function (k) {
        if (state.a[k] && !HREF_OK.test(state.a[k].href || "")) { delete state.a[k]; return; }
        var el = document.querySelector('[data-cms-a="' + k + '"]'); if (el && state.a[k]) { el.setAttribute("href", state.a[k].href); el.classList.add("kcms-dirty"); }
      });
      Object.keys(state.h).forEach(function (k) {
        var el = byKey(k); if (!el) return;
        var t = hideTarget(el); t.classList.toggle("kcms-hidden", !!state.h[k]); if (!state.h[k]) t.hidden = false; t.classList.add("kcms-dirty");
      });
      Object.keys(state.d).forEach(function (k) {
        var el = byKey(k); if (!el || typeof state.d[k] !== "string") return;
        state.removed[k] = { el: el, parent: el.parentNode, next: el.nextSibling, label: state.d[k] };
        el.remove();
      });
      Object.keys(state.o).forEach(function (k) {
        var parent = document.querySelector('[data-cms-list="' + k + '"]'); if (!parent || !state.o[k]) return;
        var els = state.o[k].map(function (c) { return parent.querySelector(':scope > [data-cms-c="' + c + '"]'); }).filter(Boolean);
        var marks = els.map(function (el) { var m = document.createComment(""); parent.replaceChild(m, el); return m; });
        // the items go back into the same places, in the draft's order
        marks.sort(function (a, b) { return a.compareDocumentPosition(b) & 4 ? -1 : 1; });
        marks.forEach(function (m, i) { parent.replaceChild(els[i], m); });
      });
      if (state.m) { document.title = state.m.title || document.title; if (descMeta() && state.m.description != null) descMeta().setAttribute("content", state.m.description); }
      restoring = false;
      makeEditable(document.body, state.on);
      refreshBar();
      status("Keskeneräiset muutokset palautettu (" + dirtyCount() + "). Jatka muokkausta tai julkaise.", "ok");
    }).catch(function () { restoring = false; refreshBar(); status("Luonnoksen palautus epäonnistui.", "err"); });
  }
  function offerDraft() {
    var d = readDraft(); if (!d) { restoring = false; return Promise.resolve(); }
    var at = new Date(d.at), when = at.toLocaleDateString("fi-FI") + " klo " + at.toLocaleTimeString("fi-FI", { hour: "2-digit", minute: "2-digit" });
    return dialog({ title: "Jatketaanko keskeneräisiä muutoksia?", text: "Tällä sivulla on " + d.n + " julkaisematonta muutosta (tallennettu " + when + ").",
      ok: "Jatka muutoksia", cancel: "Hylkää muutokset" }).then(function (yes) {
      if (!yes) { restoring = false; dropDraft(); return; }
      return idb("readonly", function (st) { return st.get(PAGE); }).catch(function () { return null; })
        .then(function (files) { return restoreDraft(d, files); });
    });
  }

  // ---------- page / language switcher ----------
  var LANG_NAME = C.languages;
  var pageSel = bar.querySelector(".kcms-pagesel select");
  function loadPages() {
    fetch("/cms/pages.json", { cache: "no-cache" }).then(function (r) { return r.json(); }).then(function (pages) {
      var groups = {}, html = "";
      pages.forEach(function (p) { (groups[p.group] = groups[p.group] || []).push(p); });
      var mine = pages.filter(function (p) { return p.file === PAGE; })[0];
      multiLang = !!(mine && groups[mine.group].length > 1);
      Object.keys(groups).forEach(function (g) {
        html += '<optgroup label="' + esc(g) + '">' + groups[g].map(function (p) {
          return '<option value="' + esc(p.url) + '"' + (p.file === PAGE ? " selected" : "") + ">" + esc(g + " · " + (LANG_NAME[p.lang] || p.lang)) + "</option>";
        }).join("") + "</optgroup>";
      });
      pageSel.innerHTML = html;
      if (!pages.some(function (p) { return p.file === PAGE; })) pageSel.insertAdjacentHTML("afterbegin", '<option value="" selected>Tämä sivu</option>');
    }).catch(function () { bar.querySelector(".kcms-pagesel").hidden = true; });
  }
  // unpublished changes stay as this page's draft, so switching pages loses nothing
  function leave(url) {
    finishTyping(); saveDraft();
    if (dirtyCount() && !draftOk) {
      return dialog({ title: "Muutokset menetetään", text: "Tämä selain ei salli luonnoksen tallennusta, joten julkaisemattomat muutokset menetetään.", ok: "Poistu silti", danger: true })
        .then(function (ok) { if (ok) { resetChanges(); location.href = url; } else loadPages(); });
    }
    location.href = url;
  }
  pageSel.addEventListener("change", function () {
    var url = pageSel.value;
    if (!url) return;
    leave(url + (state.on ? "?edit=1" : ""));
  });

  bar.addEventListener("click", function (e) {
    var b = e.target.closest("button"); if (b) act(b.getAttribute("data-a"));
  });
  function act(a, url, file) {
    if (a === "edit-on") setEdit(true);
    if (a === "edit-off") setEdit(false);
    // the dashboard has already asked about unpublished changes before it sends "go"
    if (a === "go") { finishTyping(); saveDraft(); location.href = url; }
    if (a === "pop") popAct(url, file);
    if (a === "edit") setEdit(!state.on);
    if (a === "home") leave("/admin");
    if (a === "undo") undo();
    if (a === "redo") redo();
    if (a === "meta") openMeta();
    if (a === "trash") openTrash();
    if (a === "publish") publish();
    if (a === "discard") dialog({ title: "Perutaanko muutokset?", text: "Kaikki " + dirtyCount() + " julkaisematonta muutosta tällä sivulla poistetaan.", ok: "Peru muutokset", danger: true })
      .then(function (ok) { if (ok) { resetChanges(); dropDraft(); location.reload(); } });
  }
  if (EMBED) window.addEventListener("message", function (e) {
    if (e.origin !== location.origin || e.source !== window.parent || !e.data || e.data.type !== "kcms") return;
    if (e.data.a === "go" && !(typeof e.data.url === "string" && e.data.url.charAt(0) === "/" && e.data.url.charAt(1) !== "/")) return;
    if (e.data.a === "pop" && typeof e.data.url !== "string") return;
    act(e.data.a, e.data.url, e.data.file && typeof e.data.file.size === "number" ? e.data.file : null);
  });
  window.addEventListener("beforeunload", function (e) { saveDraft(); if (dirtyCount() && !draftOk && !EMBED) { e.preventDefault(); e.returnValue = ""; } });

  // only show the tools when the session is really valid
  fetch("/api/me", { credentials: "same-origin", cache: "no-store" })
    .then(function (r) { return r.ok ? r.json() : Promise.reject(r); })
    .then(function (me) {
      // the toolbar sits right under the site's sticky nav bar, so it scrolls with it and covers nothing
      var nav = document.querySelector("header.topnav");
      if (EMBED) { /* the dashboard shows the buttons */ }
      else if (nav) nav.appendChild(bar); else { bar.classList.add("kcms-float"); document.body.insertBefore(bar, document.body.firstChild); }
      document.body.appendChild(pop);
      bar.querySelector(".kcms-brand").title = me.email; email = me.email;
      if (!me.storage) status("Julkaisua ei ole vielä kytketty.", "err");
      loadPages();
      // links from the dashboard and the page menu open straight in edit mode
      var editNow = /[?&]edit=1(&|$)/.test(location.search);
      if (editNow) history.replaceState(null, "", location.pathname + location.hash);
      refreshBar();
      tell({ ready: true, page: location.pathname, storage: !!me.storage });
      offerDraft().then(function () { if (editNow || readDraft()) setEdit(true); });
    })
    .catch(function () { document.cookie = C.prefix + "_admin_ui=; Max-Age=0; Path=/; SameSite=Strict"; });
})();
