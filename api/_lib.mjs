// Shared helpers for the inline CMS API (Vercel Node functions). Files starting with "_" are not routes.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { parse } from "node-html-parser";
import config from "./_config.mjs";

const SESSION_COOKIE = `${config.prefix}_admin`;
const UI_COOKIE = `${config.prefix}_admin_ui`;
const SESSION_HOURS = 8;

export function send(res, status, body) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.end(JSON.stringify(body));
}

// Same-origin check for state-changing requests (cookies are SameSite=Strict as well).
export function sameOrigin(req) {
  const origin = req.headers.origin;
  const host = req.headers["x-forwarded-host"] || req.headers.host;
  if (!origin || !host) return false;
  try { return new URL(origin).host === host; } catch { return false; }
}

const b64u = (b) => Buffer.from(b).toString("base64url");
function secret() {
  const s = process.env.CMS_SESSION_SECRET;
  if (!s || s.length < 32) throw new Error("CMS_SESSION_SECRET missing or shorter than 32 characters");
  return s;
}
function sign(payload) {
  const body = b64u(JSON.stringify(payload));
  const mac = crypto.createHmac("sha256", secret()).update(body).digest("base64url");
  return `${body}.${mac}`;
}
function verify(token) {
  if (!token || !token.includes(".")) return null;
  const [body, mac] = token.split(".");
  const want = crypto.createHmac("sha256", secret()).update(body).digest("base64url");
  const a = Buffer.from(mac), b = Buffer.from(want);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const p = JSON.parse(Buffer.from(body, "base64url").toString());
    return p.exp > Date.now() ? p : null;
  } catch { return null; }
}

function cookies(req) {
  const out = {};
  for (const part of (req.headers.cookie || "").split(";")) {
    const i = part.indexOf("=");
    if (i <= 0) continue;
    try { out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim()); } catch { /* someone else's malformed cookie */ }
  }
  return out;
}
const secureFlag = () => (process.env.CMS_INSECURE_COOKIES === "1" ? "" : "; Secure");

function users() {
  try { const u = JSON.parse(process.env.CMS_USERS || "[]"); return Array.isArray(u) ? u : []; } catch { return []; }
}
// ties a session to the user's current password hash: removing the user or changing the password ends it
const fingerprint = (email) => {
  const u = users().find((x) => x.email.toLowerCase() === String(email).toLowerCase());
  return u ? crypto.createHmac("sha256", secret()).update("session|" + u.hash).digest("base64url").slice(0, 16) : null;
};
export function startSession(res, email) {
  const maxAge = SESSION_HOURS * 3600;
  const token = sign({ email, f: fingerprint(email), exp: Date.now() + maxAge * 1000 });
  res.setHeader("Set-Cookie", [
    `${SESSION_COOKIE}=${token}; Path=/; Max-Age=${maxAge}; HttpOnly; SameSite=Strict${secureFlag()}`,
    `${UI_COOKIE}=1; Path=/; Max-Age=${maxAge}; SameSite=Strict${secureFlag()}`,
  ]);
}
export function endSession(res) {
  res.setHeader("Set-Cookie", [
    `${SESSION_COOKIE}=; Path=/; Max-Age=0; HttpOnly; SameSite=Strict${secureFlag()}`,
    `${UI_COOKIE}=; Path=/; Max-Age=0; SameSite=Strict${secureFlag()}`,
  ]);
}
export function currentUser(req) {
  const p = verify(cookies(req)[SESSION_COOKIE]);
  return p && p.f && p.f === fingerprint(p.email) ? p : null;
}

// CMS_USERS = [{"email":"x@y.fi","hash":"scrypt$<saltB64>$<hashB64>"}]  (create with cms/hash-password.mjs)
export function findUser(email, password) {
  const u = users().find((x) => x.email.toLowerCase() === String(email || "").toLowerCase().trim());
  const [alg, salt, hash] = (u?.hash || "scrypt$AAAA$AAAA").split("$");
  // always run scrypt so a wrong email costs the same time as a wrong password
  const got = crypto.scryptSync(String(password || ""), Buffer.from(salt, "base64"), 64, { N: 16384, r: 8, p: 1 });
  const want = Buffer.from(hash, "base64");
  const ok = alg === "scrypt" && want.length === got.length && crypto.timingSafeEqual(got, want);
  return u && ok ? u.email : null;
}

// Whitelist sanitizer: rebuilds the fragment from scratch, so only these tags/attributes can survive.
const ALLOWED = { b: [], strong: [], em: [], i: [], u: [], br: [], sup: [], sub: [], small: [], span: ["class", "aria-hidden"], a: ["href", "target"] };
const DROP = new Set(["script", "style", "iframe", "object", "embed", "template", "svg", "math", "noscript", "textarea", "select", "button", "form", "input", "link", "meta"]);
const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const escAttr = (s) => esc(s).replace(/"/g, "&quot;");
function attrOk(name, v) {
  v = String(v || "").replace(/[\u0000-\u001F\u007F\s]+/g, (m) => (/\s/.test(m) && name === "class" ? " " : "")).trim();
  if (name === "href") return cleanHref(v);
  if (name === "class") return /^[a-z0-9 _-]{1,80}$/i.test(v) ? v : null;
  if (name === "aria-hidden") return v === "true" ? v : null;
  if (name === "target") return v === "_blank" ? v : null;
  return null;
}
function cleanNode(node) {
  let out = "";
  for (const ch of node.childNodes) {
    if (ch.nodeType === 3) { out += esc(ch.text); continue; }
    if (ch.nodeType !== 1) continue;
    const tag = (ch.rawTagName || "").toLowerCase();
    if (DROP.has(tag)) continue;
    if (!ALLOWED[tag]) { out += cleanNode(ch); continue; } // unknown wrappers are unwrapped, their text kept
    if (tag === "br") { out += "<br>"; continue; }
    let attrs = "";
    for (const name of ALLOWED[tag]) {
      const v = attrOk(name, ch.getAttribute(name));
      if (v != null) attrs += ` ${name}="${escAttr(v)}"`;
    }
    if (tag === "a" && attrs.includes('target="_blank"')) attrs += ' rel="noopener"';
    out += `<${tag}${attrs}>${cleanNode(ch)}</${tag}>`;
  }
  return out;
}
export function cleanHtml(html) {
  return cleanNode(parse(String(html), { comment: false, blockTextElements: { script: true, style: true, noscript: true } })).trim();
}
export const validPage = (p) => typeof p === "string" && /^[a-z0-9][a-z0-9/_.-]*\.html$/i.test(p) && !p.includes("..");
export const validKey = (k) => /^[ticavl][0-9a-f]{10}$/.test(k);
export const validCopyId = (id) => /^n[0-9a-f]{8}$/.test(id);
// Link targets: http(s), mailto, tel, site-relative paths and #anchors only; no quotes/spaces/brackets.
export function cleanHref(v) {
  const h = String(v || "").trim();
  if (!h || h.length > 500 || /[\s"'<>`\\]/.test(h)) return null;
  return /^(https?:\/\/[^/]|mailto:|tel:|\/(?!\/)|#)/i.test(h) ? h : null;
}
export const plainText = (v, max) => String(v || "").replace(/<[^>]*>/g, "").replace(/[\u0000-\u001F\u007F]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max);

// ---- storage: GitHub (production) or a local folder (CMS_LOCAL_ROOT, for testing) ----
const GH = "https://api.github.com";
function ghConf() {
  const token = process.env.CMS_GITHUB_TOKEN, repo = process.env.CMS_GITHUB_REPO, branch = process.env.CMS_GITHUB_BRANCH || "main";
  if (!token || !repo) return null;
  return { token, repo, branch };
}
export const storageReady = () => !!(process.env.CMS_LOCAL_ROOT || ghConf());

async function gh(conf, method, url, body) {
  const r = await fetch(`${GH}/repos/${conf.repo}${url}`, {
    method,
    headers: { Authorization: `Bearer ${conf.token}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "paneeli-cms" },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!r.ok) { const t = await r.text(); const e = new Error(`GitHub ${method} ${url} -> ${r.status}: ${t.slice(0, 200)}`); e.status = r.status; throw e; }
  return r.json();
}

export async function readOverrides() {
  const local = process.env.CMS_LOCAL_ROOT;
  if (local) {
    const p = path.join(local, "content", "overrides.json");
    const raw = fs.existsSync(p) ? fs.readFileSync(p, "utf8") : null;
    return readAt(raw ? JSON.parse(raw) : { version: 1, pages: {} }, raw && localSha(raw));
  }
  const conf = ghConf();
  try {
    // read at the branch's commit, not the branch name: the name can be served from a cache for a while
    const ref = await gh(conf, "GET", `/git/ref/heads/${conf.branch}`);
    const f = await gh(conf, "GET", `/contents/content/overrides.json?ref=${ref.object.sha}`);
    return readAt(JSON.parse(Buffer.from(f.content, "base64").toString("utf8")), f.sha);
  } catch (e) { if (e.status === 404) return readAt({ version: 1, pages: {} }, null); throw e; }
}
const localSha = (raw) => crypto.createHash("sha1").update(raw).digest("hex");
const READ_AT = Symbol("readAt");
const readAt = (ov, sha) => { Object.defineProperty(ov, READ_AT, { value: sha }); return ov; };
// thrown by commitFiles when overrides.json changed after it was read; the handler starts over
export const STALE = "stale";
function stale() { const e = new Error("overrides.json changed meanwhile"); e.code = STALE; return e; }

const MAX_IMAGE = 2.5 * 1024 * 1024, MAX_VIDEO = 3 * 1024 * 1024;
const SNIFF = [
  { type: "jpg", kind: "image", test: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  { type: "png", kind: "image", test: (b) => b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 },
  { type: "webp", kind: "image", test: (b) => b.slice(0, 4).toString() === "RIFF" && b.slice(8, 12).toString() === "WEBP" },
  { type: "mp4", kind: "video", test: (b) => b.slice(4, 8).toString() === "ftyp" },
  { type: "webm", kind: "video", test: (b) => b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3 },
];
// Uploaded files (base64) checked by their own bytes; saved under img/uploads/ in the publish commit.
export function takeUploads(uploads) {
  const files = [], paths = [], kinds = [];
  const stamp = new Date().toISOString().slice(0, 19).replace(/[-:T]/g, "");
  for (const [n, u] of uploads.entries()) {
    const buf = Buffer.from(String(u?.data || ""), "base64");
    const f = SNIFF.find((s) => buf.length > 12 && s.test(buf));
    if (!f) return { error: "Tiedosto ei kelpaa (kuva: JPG, PNG, WebP; video: MP4, WebM)." };
    if (buf.length > (f.kind === "video" ? MAX_VIDEO : MAX_IMAGE)) return { error: f.kind === "video" ? "Video on liian suuri (enintään 3 Mt)." : "Kuva on liian suuri (enintään 2,5 Mt)." };
    const p = `img/uploads/${stamp}-${crypto.randomBytes(3).toString("hex")}-${n}.${f.type}`;
    files.push({ path: p, buffer: buf });
    paths.push("/" + p); kinds.push(f.kind);
  }
  return { files, paths, kinds };
}

// Writes several files in ONE commit (overrides.json + uploaded images) so each publish is one deploy.
// `base` is the overrides object the change was made on (from readOverrides): if someone else published in
// between, nothing is written and a STALE error is thrown, so their publish is never overwritten.
export async function commitFiles(files, message, base) {
  const local = process.env.CMS_LOCAL_ROOT;
  const check = base && READ_AT in base;
  if (local) {
    if (check) { const p = path.join(local, "content", "overrides.json"); const now = fs.existsSync(p) ? localSha(fs.readFileSync(p, "utf8")) : null; if (now !== base[READ_AT]) throw stale(); }
    for (const f of files) { const p = path.join(local, f.path); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, f.buffer); }
    // a local "history" so the publish list and revert can be tested without GitHub
    const sha = "local" + Date.now().toString(16).padStart(12, "0");
    const hist = path.join(local, "content", ".history");
    fs.mkdirSync(hist, { recursive: true });
    const ov = files.find((f) => f.path === "content/overrides.json");
    fs.writeFileSync(path.join(hist, sha + ".json"), JSON.stringify({ sha, message, date: new Date().toISOString(), overrides: ov ? JSON.parse(ov.buffer.toString("utf8")) : null }));
    return sha;
  }
  const conf = ghConf();
  for (let attempt = 0; attempt < 2; attempt++) {
    const ref = await gh(conf, "GET", `/git/ref/heads/${conf.branch}`);
    const parent = await gh(conf, "GET", `/git/commits/${ref.object.sha}`);
    if (check) {
      let now = null;
      try { now = (await gh(conf, "GET", `/contents/content/overrides.json?ref=${ref.object.sha}`)).sha; } catch (e) { if (e.status !== 404) throw e; }
      if (now !== base[READ_AT]) throw stale();
    }
    const tree = [];
    for (const f of files) {
      const blob = await gh(conf, "POST", "/git/blobs", { content: f.buffer.toString("base64"), encoding: "base64" });
      tree.push({ path: f.path, mode: "100644", type: "blob", sha: blob.sha });
    }
    const t = await gh(conf, "POST", "/git/trees", { base_tree: parent.tree.sha, tree });
    const c = await gh(conf, "POST", "/git/commits", { message, tree: t.sha, parents: [ref.object.sha] });
    try { await gh(conf, "PATCH", `/git/refs/heads/${conf.branch}`, { sha: c.sha }); return c.sha; }
    catch (e) { if (attempt === 0 && (e.status === 422 || e.status === 409)) continue; throw e; }
  }
}

// Last publishes made through the CMS (commits touching content/overrides.json).
export async function recentPublishes(n = 8) {
  const local = localHistory();
  if (local) return local.slice(-n).reverse().map((h) => ({ sha: h.sha, date: h.date, message: h.message }));
  const conf = ghConf();
  if (!conf) return [];
  const list = await gh(conf, "GET", `/commits?sha=${encodeURIComponent(conf.branch)}&path=content/overrides.json&per_page=${n}`);
  return list.map((c) => ({ sha: c.sha, date: c.commit.author?.date, message: c.commit.message.split("\n")[0] }));
}
function localHistory() {
  const local = process.env.CMS_LOCAL_ROOT;
  if (!local) return null;
  const dir = path.join(local, "content", ".history");
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter((f) => f.endsWith(".json")).sort().map((f) => JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")));
}
// overrides.json as it was at one commit; null when that commit is unknown (e.g. a local build sha)
export async function overridesAt(sha) {
  const local = localHistory();
  if (local) { const h = local.find((x) => x.sha === sha); return h ? h.overrides || { version: 1, pages: {} } : null; }
  const conf = ghConf();
  if (!conf || !/^[0-9a-f]{7,40}$/.test(sha)) return null;
  try { const f = await gh(conf, "GET", `/contents/content/overrides.json?ref=${sha}`); return JSON.parse(Buffer.from(f.content, "base64").toString("utf8")); }
  catch (e) { if (e.status === 404) return { version: 1, pages: {} }; if (e.status === 422) return null; throw e; }
}
// Items of one page that differ between two overrides snapshots: item keys, "m" (page info), "lists" (order/copies).
export function changedItems(before = {}, after = {}) {
  const out = new Set(), same = (x, y) => JSON.stringify(x ?? null) === JSON.stringify(y ?? null);
  for (const part of ["t", "i", "v", "a", "h", "d"]) {
    const x = before[part] || {}, y = after[part] || {};
    for (const k of new Set([...Object.keys(x), ...Object.keys(y)])) if (!same(x[k], y[k])) out.add(k);
  }
  if (!same(before.m, after.m)) out.add("m");
  if (!same(before.o || {}, after.o || {}) || !same(before.add || [], after.add || [])) out.add("lists");
  return out;
}

// One publish: its message, date and overrides.json before and after it.
export async function publishAt(sha) {
  const local = localHistory();
  if (local) {
    const i = local.findIndex((h) => h.sha === sha);
    if (i < 0) return null;
    return { sha, message: local[i].message, date: local[i].date, after: local[i].overrides || { pages: {} }, before: i ? local[i - 1].overrides || { pages: {} } : { version: 1, pages: {} } };
  }
  const conf = ghConf();
  const c = await gh(conf, "GET", `/commits/${encodeURIComponent(sha)}`);
  const at = async (ref) => {
    if (!ref) return { version: 1, pages: {} };
    try { const f = await gh(conf, "GET", `/contents/content/overrides.json?ref=${ref}`); return JSON.parse(Buffer.from(f.content, "base64").toString("utf8")); }
    catch (e) { if (e.status === 404) return { version: 1, pages: {} }; throw e; }
  };
  const [after, before] = await Promise.all([at(c.sha), at(c.parents[0]?.sha)]);
  return { sha: c.sha, message: c.commit.message.split("\n")[0], date: c.commit.author?.date, after, before };
}

// ---- visitor stats: Upstash Redis over its REST API (env from the Vercel Marketplace integration) ----
export function redisConf() {
  const url = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
  return url && token ? { url: url.replace(/\/$/, ""), token } : null;
}
// Runs several commands in one request; returns their results in order.
export async function redis(commands) {
  const conf = redisConf();
  if (!conf) throw new Error("redis not configured");
  const r = await fetch(`${conf.url}/pipeline`, {
    method: "POST",
    headers: { Authorization: `Bearer ${conf.token}`, "Content-Type": "application/json" },
    body: JSON.stringify(commands),
  });
  if (!r.ok) throw new Error(`redis ${r.status}`);
  return (await r.json()).map((x) => x.result);
}
// Calendar day in Finland, YYYY-MM-DD, n days back from now.
export function day(back = 0) {
  return new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Helsinki" }).format(new Date(Date.now() - back * 864e5));
}
