// Paneeli: builds the deployable site into dist/. Site settings come from cms.config.mjs (via api/_config.mjs).
// The HTML files in the repo are the templates. Every page gets stable content keys
// (text blocks, images, videos, links, containers, lists), then the edits saved by the
// inline CMS (content/overrides.json) are applied on top: copied list items, deletions,
// order, texts, images, videos, links, hidden elements and the page title/description. Keys are derived from the template's
// original content, so an override whose original was later changed in code is reported
// instead of landing on the wrong element.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { parse } from "node-html-parser";
import config, { publicConfig, VERSION } from "../api/_config.mjs";
import { cleanHtml, cleanHref, plainText, validKey, validCopyId } from "../api/_lib.mjs";
import { cleanField, cleanItem } from "../api/_content.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT = path.join(ROOT, "dist");
const SKIP_DIRS = new Set(["node_modules", "dist", "cms", "api", "content", ".git", ".vercel", ".claude", ...config.build.skipDirs]);
const SKIP_FILES = new Set(["package.json", "package-lock.json", "vercel.json", "cms.config.mjs", ".gitignore", ".vercelignore", "README.md", ".DS_Store", ...config.build.skipFiles]);

// Elements whose subtree is never editable.
const SKIP_TAGS = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE", "HEAD", "SVG", "SELECT", "TEXTAREA", "BUTTON", "VIDEO", "PICTURE", "TABLE_CAPTION_NONE"]);
const SKIP_CLASSES = ["kcms-bar", ...config.build.skipClasses];
// Inline tags allowed inside a text block.
const INLINE = new Set(["A", "B", "STRONG", "EM", "I", "U", "SPAN", "SUP", "SUB", "BR", "SMALL", "ABBR"]);
// Containers that can be hidden as a whole.
const CONTAINER_CLASSES = config.build.containerClasses;
const CONTAINER_PARENTS = config.build.containerParents;
// Texts matching config.lock.pattern are shown but never edited inline (figures from a report and so on).
const LOCK_RE = config.lock?.pattern || null;

const sha = (s) => crypto.createHash("sha1").update(s).digest("hex").slice(0, 10);
const norm = (s) => s.replace(/\s+/g, " ").trim();
const classes = (el) => (el.getAttribute && el.getAttribute("class") ? el.getAttribute("class").split(/\s+/) : []);
const isEl = (n) => n.nodeType === 1;
const atomic = (el) => el.tagName === "SVG" || el.getAttribute("aria-hidden") === "true";

function skipped(el) {
  if (SKIP_TAGS.has(el.tagName)) return true;
  // shared details and form-edited lists are filled from content data, not edited inline
  if (el.hasAttribute && (el.hasAttribute("data-shared") || el.hasAttribute("data-collection"))) return true;
  const c = classes(el);
  return SKIP_CLASSES.some((k) => c.includes(k));
}
function inlineOnly(el) {
  for (const ch of el.childNodes) {
    if (!isEl(ch)) continue;
    if (atomic(ch)) continue;
    if (!INLINE.has(ch.tagName) || !inlineOnly(ch)) return false;
  }
  return true;
}
// An inline-tag element (a, span, b…) is only a block of its own when it has no structured inline children.
function structured(el) {
  return el.childNodes.some((ch) => isEl(ch) && !atomic(ch) && ["SPAN", "A", "U", "SMALL"].includes(ch.tagName));
}
// Nested structure inside inline elements (cards made of <a><span><b>…) is not one text block:
// descend instead, so each card and each of its texts get their own keys.
function hasStructure(el) {
  return el.childNodes.some((ch) => isEl(ch) && !atomic(ch) &&
    ((INLINE.has(ch.tagName) && structured(ch)) || CONTAINER_CLASSES.some((k) => classes(ch).includes(k)) || hasStructure(ch)));
}
function isTextBlock(el) {
  if (!norm(el.text)) return false;
  // a shared detail or list inside must stay fillable: editing the block as text would freeze it
  if (el.querySelector("[data-shared], [data-collection]")) return false;
  if (!inlineOnly(el)) return false;
  if (INLINE.has(el.tagName) && structured(el)) return false;
  if (hasStructure(el)) return false;
  return true;
}
function isContainer(el) {
  if (["SECTION", "FIGURE", "LI"].includes(el.tagName)) return true;
  const c = classes(el);
  if (CONTAINER_CLASSES.some((k) => c.includes(k))) return true;
  const p = el.parentNode;
  return !!(p && isEl(p) && CONTAINER_PARENTS.some((k) => classes(p).includes(k)));
}

function keyPage(rel, root) {
  const seen = new Map();
  const occ = (s) => { const n = (seen.get(s) || 0) + 1; seen.set(s, n); return n; };
  const keys = { t: new Map(), i: new Map(), c: new Map(), a: new Map(), v: new Map(), l: new Map(), sig: new Map() };
  const body = root.querySelector("body");
  if (!body) return keys;
  const walk = (node) => {
    for (const ch of node.childNodes) {
      if (isEl(ch) && ch.tagName === "VIDEO") {
        const src = ch.getAttribute("src") || ch.querySelector("source")?.getAttribute("src") || "";
        const base = `v|${src}`;
        const k = "v" + sha(`${rel}|${base}|${occ(base)}`);
        ch.setAttribute("data-cms", k); ch.setAttribute("data-cms-k", "v");
        keys.v.set(k, ch);
        continue;
      }
      if (!isEl(ch) || skipped(ch)) {
        if (isEl(ch) && ch.tagName === "PICTURE") walk(ch); // images live inside <picture>
        continue;
      }
      if (ch.tagName === "A" && ch.getAttribute("href")) {
        const base = `a|${ch.getAttribute("href")}|${norm(ch.text).slice(0, 60)}`;
        const k = "a" + sha(`${rel}|${base}|${occ(base)}`);
        ch.setAttribute("data-cms-a", k);
        keys.a.set(k, ch);
      }
      if (ch.tagName === "IMG") {
        const c = classes(ch);
        if (c.includes("brand") || c.includes("flogo")) continue; // logos stay fixed
        const base = `i|${ch.getAttribute("src") || ""}`;
        const k = "i" + sha(`${rel}|${base}|${occ(base)}`);
        ch.setAttribute("data-cms", k); ch.setAttribute("data-cms-k", "i");
        keys.i.set(k, ch);
        continue;
      }
      if (isContainer(ch)) {
        const label = ch.getAttribute("id") || norm(ch.text).slice(0, 80) || ch.tagName;
        const base = `c|${ch.tagName}|${label}`;
        const k = "c" + sha(`${rel}|${base}|${occ(base)}`);
        ch.setAttribute("data-cms-c", k);
        keys.c.set(k, ch);
      }
      if (isTextBlock(ch)) {
        const base = `t|${norm(ch.innerHTML)}`;
        const k = "t" + sha(`${rel}|${base}|${occ(base)}`);
        ch.setAttribute("data-cms", k); ch.setAttribute("data-cms-k", "t");
        if (LOCK_RE && LOCK_RE.test(ch.text)) ch.setAttribute("data-cms-lock", "");
        keys.t.set(k, ch);
        continue;
      }
      walk(ch);
    }
  };
  walk(body);
  // lists: parents of repeated containers (same tag + class; any <section> siblings; any <li>)
  const groups = new Map();
  for (const [k, el] of keys.c) {
    const p = el.parentNode;
    if (!p || !isEl(p)) continue;
    const g = groups.get(p) || new Map();
    const sig = signature(el);
    g.set(sig, [...(g.get(sig) || []), k]);
    groups.set(p, g);
  }
  for (const [p, g] of groups) {
    for (const [sig, ks] of g) {
      if (ks.length < 2 && sig !== "LI") continue;
      if (p.hasAttribute("data-cms-list")) continue; // one list per parent: the first repeated group wins
      const k = "l" + sha(`${rel}|list|${sig}|${ks.join(",")}`);
      p.setAttribute("data-cms-list", k);
      keys.l.set(k, p); keys.sig.set(k, sig);
    }
  }
  return keys;
}
function signature(el) {
  return el.tagName === "SECTION" || el.tagName === "LI" ? el.tagName : `${el.tagName}.${classes(el).filter((c) => !c.startsWith("kcms")).sort().join(".")}`;
}

// ---- copies of list items: keys inside a copy are derived from the copy id + the original key ----
const KEY_ATTRS = ["data-cms", "data-cms-c", "data-cms-a", "data-cms-list"];
const cloneKey = (id, k) => k[0] + sha(`${id}|${k}`);
function eachEl(node, fn) { fn(node); for (const ch of node.childNodes) if (isEl(ch)) eachEl(ch, fn); }
function rekey(node, id) {
  eachEl(node, (el) => {
    for (const a of KEY_ATTRS) if (el.hasAttribute(a)) el.setAttribute(a, cloneKey(id, el.getAttribute(a)));
    if (el.hasAttribute("id")) el.setAttribute("id", `${el.getAttribute("id")}-${id}`);
    el.removeAttribute("data-cms-hidden"); el.removeAttribute("hidden");
  });
  node.setAttribute("data-cms-clone", id);
}
function register(node, keys) {
  eachEl(node, (el) => {
    const k = el.getAttribute("data-cms");
    if (k) keys[el.getAttribute("data-cms-k")]?.set(k, el);
    if (el.hasAttribute("data-cms-c")) keys.c.set(el.getAttribute("data-cms-c"), el);
    if (el.hasAttribute("data-cms-a")) keys.a.set(el.getAttribute("data-cms-a"), el);
  });
}
const escAttr = (s) => String(s).replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
const escText = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

function applyOverrides(rel, root, keys, ov, report) {
  if (!ov) return;
  // 1) copies (before deletions, so a copy can still be anchored after a deleted original)
  for (const add of ov.add || []) {
    const src = keys.c.get(add.from), after = keys.c.get(add.after) || src;
    if (!src || !after || !after.parentNode) { report.orphans.push(`${rel} add ${add.id}`); continue; }
    const copy = parse(src.outerHTML, { comment: true }).childNodes.find(isEl);
    rekey(copy, add.id);
    const parent = after.parentNode;
    parent.childNodes.splice(parent.childNodes.indexOf(after) + 1, 0, copy);
    copy.parentNode = parent;
    register(copy, keys);
  }
  // 2) deletions
  for (const k of Object.keys(ov.d || {})) {
    const el = keys.c.get(k);
    if (!el) { report.orphans.push(`${rel} ${k}`); continue; }
    el.remove();
  }
  // 3) order of list items
  for (const [lk, order] of Object.entries(ov.o || {})) {
    const list = keys.l.get(lk);
    if (!list) { report.orphans.push(`${rel} ${lk}`); continue; }
    const sig = keys.sig.get(lk);
    const items = list.childNodes.filter((n) => isEl(n) && n.hasAttribute("data-cms-c") && signature(n) === sig);
    const slots = items.map((n) => list.childNodes.indexOf(n));
    const byKey = new Map(items.map((n) => [n.getAttribute("data-cms-c"), n]));
    const sorted = [...order.map((k) => byKey.get(k)).filter(Boolean), ...items.filter((n) => !order.includes(n.getAttribute("data-cms-c")))];
    slots.forEach((slot, i) => { list.childNodes[slot] = sorted[i]; });
  }
  for (const [k, html] of Object.entries(ov.t || {})) {
    const el = keys.t.get(k);
    if (!el) { report.orphans.push(`${rel} ${k}`); continue; }
    if (el.hasAttribute("data-cms-lock")) { report.locked.push(`${rel} ${k}`); continue; }
    el.set_content(html);
  }
  for (const [k, v] of Object.entries(ov.i || {})) {
    const img = keys.i.get(k);
    if (!img) { report.orphans.push(`${rel} ${k}`); continue; }
    if (v.src) {
      img.setAttribute("src", v.src);
      img.removeAttribute("srcset"); img.removeAttribute("sizes");
      const pic = img.parentNode;
      if (pic && pic.tagName === "PICTURE") pic.childNodes.filter((n) => isEl(n) && n.tagName === "SOURCE").forEach((s) => s.remove());
    }
    if (typeof v.alt === "string") img.setAttribute("alt", v.alt);
  }
  for (const [k, v] of Object.entries(ov.v || {})) {
    const vid = keys.v.get(k);
    if (!vid) { report.orphans.push(`${rel} ${k}`); continue; }
    if (v.src) {
      const srcs = vid.childNodes.filter((n) => isEl(n) && n.tagName === "SOURCE");
      if (srcs.length) { srcs[0].setAttribute("src", v.src); srcs[0].setAttribute("type", v.src.endsWith(".webm") ? "video/webm" : "video/mp4"); srcs.slice(1).forEach((n) => n.remove()); }
      else vid.setAttribute("src", v.src);
    }
    if (v.poster) vid.setAttribute("poster", v.poster);
  }
  for (const [k, v] of Object.entries(ov.a || {})) {
    const a = keys.a.get(k);
    if (!a) { report.orphans.push(`${rel} ${k}`); continue; }
    if (v.href) a.setAttribute("href", v.href);
  }
  if (ov.m) {
    const head = root.querySelector("head");
    if (ov.m.title) {
      root.querySelector("title")?.set_content(escText(ov.m.title));
      head?.querySelectorAll('meta[property="og:title"]').forEach((m) => m.setAttribute("content", escAttr(ov.m.title)));
    }
    if (ov.m.description) {
      head?.querySelectorAll('meta[name="description"], meta[property="og:description"]').forEach((m) => m.setAttribute("content", escAttr(ov.m.description)));
    }
  }
  for (const [k, hide] of Object.entries(ov.h || {})) {
    if (!hide) continue;
    let el = keys.t.get(k) || keys.c.get(k) || keys.i.get(k) || keys.v.get(k);
    if (!el) { report.orphans.push(`${rel} ${k}`); continue; }
    if (k.startsWith("i")) {
      let p = el;
      while (p.parentNode && isEl(p.parentNode) && ["PICTURE", "FIGURE"].includes(p.parentNode.tagName)) p = p.parentNode;
      el = p;
    }
    el.setAttribute("hidden", "");
    el.setAttribute("data-cms-hidden", "");
  }
}

// ---- shared details and lists (cms.config.mjs `shared` / `collections`, data in overrides.data) ----
// What the dashboard needs besides the settings: each one's content as written in the HTML (used until it is
// first edited) and the pages it appears on. Written to dist/cms/content.json.
const contentInfo = { shared: {}, collections: {} };
const LOCALES = { fi: "fi-FI", en: "en-GB", sv: "sv-FI" };
const paras = (v) => String(v).split(/\n{2,}/).map((p) => escText(p.trim()).replace(/\n/g, "<br>")).filter(Boolean);
function readField(el, type) {
  if (type === "image") return { src: el.getAttribute("src") || "", alt: el.getAttribute("alt") || "" };
  if (type === "link") return el.getAttribute("href") || "";
  if (type === "date") return el.getAttribute("datetime") || "";
  if (type === "color") { const m = (el.getAttribute("style") || "").match(/background(?:-color)?\s*:\s*(#[0-9a-f]{6})\b/i); return m ? m[1].toLowerCase() : ""; }
  if (type === "textarea") return parse(el.innerHTML.replace(/<br\s*\/?>/gi, "\n").replace(/<\/(p|div|li)>/gi, "\n\n")).text.replace(/[ \t]+/g, " ").replace(/ *\n */g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  return norm(el.text);
}
// value undefined = keep what the HTML has; empty = remove the element (a colour just goes back to the stylesheet's)
function fill(el, type, v, lang) {
  if (v === undefined) return;
  if (type === "color") {
    const rest = (el.getAttribute("style") || "").replace(/background(?:-color)?\s*:[^;]*;?/gi, "").trim();
    const style = (v ? `background:${v}` : "") + (v && rest ? ";" : "") + rest;
    if (style) el.setAttribute("style", style); else el.removeAttribute("style");
    return;
  }
  if (v === null || v === "" || (type === "image" && !v?.src)) { el.remove(); return; }
  const tag = el.tagName;
  switch (type) {
    case "textarea": { const ps = paras(v); el.set_content(/^(DIV|SECTION|ARTICLE|BLOCKQUOTE|LI|TD|ASIDE)$/.test(tag) ? ps.map((p) => `<p>${p}</p>`).join("") : ps.join("<br><br>")); break; }
    case "phone": el.set_content(escText(v)); if (tag === "A") el.setAttribute("href", "tel:" + v.replace(/[^+0-9]/g, "")); break;
    case "email": el.set_content(escText(v)); if (tag === "A") el.setAttribute("href", "mailto:" + v); break;
    case "link": if (tag === "A") el.setAttribute("href", v); else el.set_content(escText(v)); break;
    case "date": {
      if (tag === "TIME") el.setAttribute("datetime", v);
      el.set_content(escText(new Date(v + "T12:00:00Z").toLocaleDateString(LOCALES[lang] || lang, { dateStyle: "medium", timeZone: "UTC" })));
      break;
    }
    case "image": if (tag === "IMG") { el.setAttribute("src", v.src); el.setAttribute("alt", v.alt || ""); } break;
    default: el.set_content(escText(v));
  }
}
const dateKeyOf = (c) => Object.entries(c.fields || {}).find(([, f]) => f.type === "date")?.[0] || null;
// build day in Finland (the sites are Finnish; the browser script uses the visitor's own date)
const TODAY = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Helsinki" });
const upcomingPages = new Set();
// In the visitor's browser: drop past items from [data-upcoming] lists, apply data-limit, show data-empty,
// then fire "cms:upcoming" so the site's own script can group or decorate the list.
const UPCOMING = `<script>/*cms-upcoming*/document.addEventListener("DOMContentLoaded",function(){var d=new Date(),t=d.getFullYear()+"-"+("0"+(d.getMonth()+1)).slice(-2)+"-"+("0"+d.getDate()).slice(-2);document.querySelectorAll("[data-upcoming]").forEach(function(b){var k=b.getAttribute("data-upcoming"),n=parseInt(b.getAttribute("data-limit"),10),left=0;Array.prototype.slice.call(b.querySelectorAll("[data-item-id]")).filter(function(it){return it.parentNode.closest("[data-item-id]")===null||!b.contains(it.parentNode.closest("[data-item-id]"));}).forEach(function(it){var e=it.querySelector('[data-field~="'+k+'"]'),v=e&&(e.getAttribute("datetime")||e.getAttribute("data-date"));if(v&&v<t){it.remove();return;}left++;if(n>0&&left>n)it.remove();});if(!left&&b.getAttribute("data-empty")&&!b.querySelector(".cms-empty")){var p=document.createElement("p");p.className="cms-empty";p.textContent=b.getAttribute("data-empty");b.appendChild(p);}});document.dispatchEvent(new Event("cms:upcoming"));});</script>`;
const field = (c, k) => (c.fields && Object.hasOwn(c.fields, k) ? c.fields[k] : null);
// [element, field key] pairs in an item; one element may carry several fields: data-field="mark colour"
const fieldsIn = (node) => [node, ...node.querySelectorAll("[data-field]")].filter((x) => x.getAttribute("data-field"))
  .flatMap((x) => x.getAttribute("data-field").trim().split(/\s+/).map((k) => [x, k]));
function renderContent(rel, root, data, report) {
  const lang = (root.querySelector("html")?.getAttribute("lang") || config.defaultLang).slice(0, 2).toLowerCase();
  const url = urlOf(rel);
  for (const el of root.querySelectorAll("[data-shared]")) {
    const key = el.getAttribute("data-shared"), f = Object.hasOwn(config.shared, key) ? config.shared[key] : null;
    if (!f) { report.content.push(`${rel}: data-shared="${key}" puuttuu asetuksista (shared)`); continue; }
    const info = (contentInfo.shared[key] ||= { pages: [] });
    if (!("seed" in info)) info.seed = readField(el, f.type);
    if (!info.pages.includes(url)) info.pages.push(url);
    fill(el, f.type, data.shared?.[key], lang);
  }
  for (const box of root.querySelectorAll("[data-collection]")) {
    const name = box.getAttribute("data-collection"), c = Object.hasOwn(config.collections, name) ? config.collections[name] : null;
    if (!c) { report.content.push(`${rel}: data-collection="${name}" puuttuu asetuksista (collections)`); continue; }
    // items = [data-item] elements not nested in another item; the first one is the template
    const items = box.querySelectorAll("[data-item]").filter((it) => { for (let p = it.parentNode; p && p !== box; p = p.parentNode) if (p.hasAttribute?.("data-item")) return false; return true; });
    if (!items.length) { report.content.push(`${rel}: data-collection="${name}" ilman data-item-pohjaa`); continue; }
    const info = (contentInfo.collections[name] ||= { pages: [] });
    if (!info.pages.includes(url)) info.pages.push(url);
    // the longest placement gives the starting items (a front page may show only the first few)
    if (!info.seed || items.length > info.seed.length) info.seed = items.map((it, n) => {
      const out = { id: "s" + (n + 1) };
      for (const [fe, k] of fieldsIn(it)) { const f = field(c, k); if (f && !(k in out)) { const v = readField(fe, f.type); if (v && (f.type !== "image" || v.src)) out[k] = v; } }
      return out;
    });
    // sort "upcoming" (events): nearest first, past ones dropped here and again in the visitor's browser
    // (UPCOMING script), because the page is only rebuilt on publish; the limit is applied there too
    const up = c.sort === "upcoming" ? dateKeyOf(c) : null;
    if (up) { box.setAttribute("data-upcoming", up); upcomingPages.add(rel); }
    const stored = data.collections?.[name];
    if (!stored) { items.forEach((it, n) => it.setAttribute("data-item-id", "s" + (n + 1))); continue; }
    let list = stored.filter((x) => !x.hidden);
    const dk = c.sort === "date" ? dateKeyOf(c) : null;
    if (dk) list = [...list].sort((a, b) => String(b[dk] || "").localeCompare(String(a[dk] || "")));
    if (up) list = list.filter((x) => !x[up] || x[up] >= TODAY).sort((a, b) => String(a[up] || "9").localeCompare(String(b[up] || "9")));
    const limit = parseInt(box.getAttribute("data-limit"), 10);
    if (limit > 0 && !up) list = list.slice(0, limit);
    const tpl = items[0].toString();
    const html = list.map((item) => {
      const node = parse(tpl).childNodes.find(isEl);
      node.setAttribute("data-item-id", item.id);
      // colours first: a field that empties the element removes it, and the colour must not land on a removed node
      const pairs = fieldsIn(node).sort((a, b) => (field(c, b[1])?.type === "color") - (field(c, a[1])?.type === "color"));
      for (const [fe, k] of pairs) { const f = field(c, k); if (f) fill(fe, f.type, item[k] ?? null, lang); }
      return node.toString();
    }).join("") || (box.getAttribute("data-empty") ? `<p class="cms-empty">${escText(box.getAttribute("data-empty"))}</p>` : "");
    items[0].insertAdjacentHTML("beforebegin", html);
    items.forEach((it) => it.remove());
  }
}

// Site colours: shared fields of type "color" with cssVar: "--name" set a CSS variable on every page
// (after the stylesheet, so they win). Unedited, the value shown in the dashboard is the stylesheet's own.
const THEME = Object.entries(config.shared).filter(([, f]) => f.type === "color" && /^--[a-z0-9-]+$/i.test(f.cssVar || ""));
function themeCss(data, rel) {
  const url = urlOf(rel);
  for (const [k, f] of THEME) {
    const info = (contentInfo.shared[k] ||= { pages: [] });
    if (!("seed" in info)) info.seed = stylesheetVar(f.cssVar);
    if (!info.pages.includes(url)) info.pages.push(url);
  }
  const set = THEME.filter(([k]) => data.shared?.[k]).map(([k, f]) => `${f.cssVar}:${data.shared[k]}`);
  return set.length ? `<style>/*cms-theme*/:root{${set.join(";")}}</style>` : "";
}
let cssCache = null;
function stylesheetVar(name) {
  // the site's stylesheet or the front page's own <style> block
  cssCache ??= ["style.css", "css/style.css", "index.html"].map((f) => path.join(ROOT, f)).filter((f) => fs.existsSync(f)).map((f) => fs.readFileSync(f, "utf8")).join("\n");
  const m = cssCache.match(new RegExp(name.replace(/[-]/g, "\\-") + "\\s*:\\s*(#[0-9a-f]{6})\\b", "i"));
  return m ? m[1].toLowerCase() : "";
}

// Visitor stats: one beacon per page view and per outbound/PDF click; nothing is stored in the browser.
// Admins (<prefix>_admin_ui cookie) and automated browsers are not counted. See api/hit.mjs.
const UI = `${config.prefix}_admin_ui`;
const STATS = `<script>/*cms-stats*/(function(){if(/(^|;\\s*)${UI}=1/.test(document.cookie)||navigator.webdriver||!navigator.sendBeacon)return;var p=location.pathname,s=function(o){o.p=p;try{navigator.sendBeacon("/api/hit",JSON.stringify(o));}catch(e){}};s({r:document.referrer,w:window.innerWidth});document.addEventListener("click",function(e){var a=e.target.closest&&e.target.closest("a[href]");if(!a)return;var h=a.getAttribute("href")||"";if(/^(mailto|tel):/i.test(h)||(a.host&&a.host!==location.host)||/\\.pdf($|[?#])/i.test(a.pathname||""))s({e:a.href});},true);})();</script>`;
const LOADER = (rel) => `<meta name="cms-page" content="${rel}"><style>[hidden]{display:none!important}</style><script>if(/(^|;\\s*)${UI}=1/.test(document.cookie)){var s=document.createElement("script");s.src="/cms/admin.js?v=${VERSION}";s.defer=true;document.head.appendChild(s);}</script>${STATS}`;

// Pages offered in the admin page switcher and dashboard; hidden demos and backups are left out.
const pageList = [];
const urlOf = (rel) => "/" + rel.replace(/(^|\/)index\.html$/, "").replace(/\.html$/, "");
function processHtml(rel, src, overrides, report) {
  const root = parse(src, { comment: true, blockTextElements: { script: true, noscript: true, style: true, pre: true } });
  const keys = keyPage(rel, root);
  applyOverrides(rel, root, keys, overrides.pages?.[rel], report);
  renderContent(rel, root, overrides.data || {}, report);
  const head = root.querySelector("head");
  if (head) head.insertAdjacentHTML("beforeend", themeCss(overrides.data || {}, rel) + LOADER(rel) + (upcomingPages.has(rel) ? UPCOMING : ""));
  const title = (root.querySelector("title")?.text || rel).trim(), info = config.pages(rel, { title });
  if (info) pageList.push({ file: rel, url: urlOf(rel), title, order: 1, ...info });
  report.pages++; report.texts += keys.t.size; report.images += keys.i.size; report.containers += keys.c.size; report.links += keys.a.size; report.videos += keys.v.size; report.lists += keys.l.size;
  return root.toString();
}

function copyTree(dir, overrides, report) {
  for (const name of fs.readdirSync(path.join(ROOT, dir))) {
    const rel = dir ? `${dir}/${name}` : name;
    const abs = path.join(ROOT, rel);
    const st = fs.statSync(abs);
    if (st.isDirectory()) { if (!dir && SKIP_DIRS.has(name)) continue; if (name === ".DS_Store") continue; copyTree(rel, overrides, report); continue; }
    if (!dir && SKIP_FILES.has(name)) continue;
    if (name === ".DS_Store" || name.startsWith(".probe_")) continue;
    const dest = path.join(OUT, rel);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    if (name.endsWith(".html")) fs.writeFileSync(dest, processHtml(rel, fs.readFileSync(abs, "utf8"), overrides, report));
    else fs.copyFileSync(abs, dest);
  }
}

// overrides.json is checked again here with the API's own rules: the file can also be edited by hand, come from
// an older CMS version or be restored by an undo, and nothing in it may reach the pages unchecked.
const obj = (x) => (x && typeof x === "object" && !Array.isArray(x) ? x : {});
const MEDIA = /^\/img\/[a-z0-9/_.-]+$/i;
function safeOverrides(raw, report) {
  const drop = (what) => report.content.push(`overrides.json: ohitettu kelpaamaton ${what}`);
  const out = { version: 1, pages: {}, data: { shared: {}, collections: {} } };
  for (const [rel, pgRaw] of Object.entries(obj(raw?.pages))) {
    const p = obj(pgRaw), pg = {};
    const part = (name, fn) => { const o = {}; for (const [k, v] of Object.entries(obj(p[name]))) { const c = validKey(k) ? fn(v) : undefined; if (c === undefined) drop(`${rel} ${name}.${k}`); else o[k] = c; } if (Object.keys(o).length) pg[name] = o; };
    part("t", (v) => (typeof v === "string" ? cleanHtml(v) : undefined));
    part("i", (v) => { v = obj(v); const o = {}; if (typeof v.src === "string") { if (!MEDIA.test(v.src) || v.src.includes("..")) return undefined; o.src = v.src; } if (typeof v.alt === "string") o.alt = plainText(v.alt, 300); return o; });
    part("v", (v) => { v = obj(v); const o = {}; for (const f of ["src", "poster"]) if (typeof v[f] === "string") { if (!MEDIA.test(v[f]) || v[f].includes("..")) return undefined; o[f] = v[f]; } return o; });
    part("a", (v) => { const h = cleanHref(obj(v).href); return h ? { href: h } : undefined; });
    part("h", (v) => (v ? true : undefined));
    part("d", (v) => (v ? true : undefined));
    part("o", (v) => (Array.isArray(v) && v.every((k) => typeof k === "string" && validKey(k)) ? [...new Set(v)] : undefined));
    const add = (Array.isArray(p.add) ? p.add : []).filter((x) => x && validCopyId(x.id) && validKey(String(x.from)) && (x.after === undefined || validKey(String(x.after))));
    if (add.length) pg.add = add;
    if (p.m && typeof p.m === "object") { const m = {}; if (p.m.title) m.title = plainText(p.m.title, 120); if (p.m.description) m.description = plainText(p.m.description, 300); pg.m = m; }
    out.pages[rel] = pg;
  }
  const data = obj(raw?.data);
  for (const [key, v] of Object.entries(obj(data.shared))) {
    if (!Object.hasOwn(config.shared, key)) { drop(`shared.${key}`); continue; }
    const c = cleanField(config.shared[key].type, v, () => null);
    if (c === undefined) drop(`shared.${key}`); else out.data.shared[key] = c === null ? "" : c;
  }
  for (const [name, list] of Object.entries(obj(data.collections))) {
    if (!Object.hasOwn(config.collections, name) || !Array.isArray(list)) { drop(`collections.${name}`); continue; }
    out.data.collections[name] = list.flatMap((x) => { const r = cleanItem(name, x, () => null, true); if (r.error) { drop(`${name}: ${r.error}`); return []; } return [r.item]; });
  }
  return out;
}

const ovPath = path.join(ROOT, "content", "overrides.json");
const report = { pages: 0, texts: 0, images: 0, containers: 0, links: 0, videos: 0, lists: 0, orphans: [], locked: [], content: [] };
const overrides = safeOverrides(fs.existsSync(ovPath) ? JSON.parse(fs.readFileSync(ovPath, "utf8")) : {}, report);
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });
copyTree("", overrides, report);
// admin assets: login page at /admin, editor script + styles under /cms/
fs.mkdirSync(path.join(OUT, "cms"), { recursive: true });
// the site's settings go into the scripts, its colours into the styles and its name and logo into the login page
const pub = JSON.stringify(publicConfig()).replace(/</g, "\\u003c");
const b = config.brand;
// text on accent buttons: the brand's dark ink or white, whichever reads better on the accent (WCAG contrast)
const lum = (hex) => {
  const h = String(hex).replace("#", ""), f = h.length === 3 ? h.replace(/./g, "$&$&") : h;
  const [r, g, bl] = [0, 2, 4].map((i) => { const c = parseInt(f.slice(i, i + 2), 16) / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
};
const contrast = (a, c) => { const [x, y] = [lum(a), lum(c)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
const onAccent = contrast(b.accent, b.ink) >= contrast(b.accent, "#ffffff") ? b.ink : "#ffffff";
const vars = `:root{--cms-accent:${b.accent};--cms-accent-dark:${b.accentDark};--cms-ink:${b.ink};--cms-cream:${b.cream};--cms-on-accent:${onAccent}}\n`;
const read = (f) => fs.readFileSync(path.join(ROOT, "cms", f), "utf8");
for (const f of ["admin.js", "dashboard.js"]) fs.writeFileSync(path.join(OUT, "cms", f), `window.CMS_CONFIG=${pub};\n` + read(f));
for (const f of ["admin.css", "dashboard.css"]) fs.writeFileSync(path.join(OUT, "cms", f), vars + read(f));
const esc = (v) => String(v).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");
fs.writeFileSync(path.join(OUT, "admin.html"), read("admin.html").replaceAll("{{NAME}}", esc(b.name)).replaceAll("{{LOGO}}", esc(b.logo || "/cms/logo.svg")).replaceAll("{{VERSION}}", VERSION));
if (!b.logo) fs.writeFileSync(path.join(OUT, "cms", "logo.svg"), `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><circle cx="32" cy="32" r="32" fill="${esc(b.accent)}"/><text x="32" y="42" font-family="system-ui,sans-serif" font-size="28" font-weight="800" text-anchor="middle" fill="${esc(b.ink)}">${esc(b.name.slice(0, 1).toUpperCase())}</text></svg>`);
const LANG_ORDER = Object.keys(config.languages);
pageList.sort((a, b) => a.order - b.order || a.group.localeCompare(b.group) || LANG_ORDER.indexOf(a.lang) - LANG_ORDER.indexOf(b.lang));
fs.writeFileSync(path.join(OUT, "cms", "pages.json"), JSON.stringify(pageList.map(({ order, ...p }) => p)));
fs.writeFileSync(path.join(OUT, "cms", "content.json"), JSON.stringify(contentInfo));
fs.writeFileSync(path.join(OUT, "cms", "version.json"), JSON.stringify({ sha: process.env.VERCEL_GIT_COMMIT_SHA || null, built: new Date().toISOString(), cms: VERSION }));
console.log(`cms build: ${report.pages} pages, ${report.texts} text blocks, ${report.images} images, ${report.videos} videos, ${report.links} links, ${report.containers} containers, ${report.lists} lists`);
if (report.orphans.length) console.warn(`cms build: ${report.orphans.length} override(s) no longer match the template:\n  ` + report.orphans.join("\n  "));
if (report.content.length) console.warn("cms build: sisältö:\n  " + report.content.join("\n  "));
if (report.locked.length) console.warn(`cms build: ignored ${report.locked.length} override(s) on locked texts`);
