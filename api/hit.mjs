// Counts one page view or one outbound/PDF click. Cookieless: no IP address or identifier is stored.
// Daily unique visitors use a HyperLogLog of hash(daily secret + IP + browser), which cannot be reversed
// or linked across days. Everything for a day lives under d:<date> (counters) and u:<date> (uniques).
import crypto from "node:crypto";
import { redis, redisConf, day } from "./_lib.mjs";
import config from "./_config.mjs";

const BOT = /bot|crawl|spider|slurp|preview|fetch|monitor|lighthouse|headless|python|curl|wget|axios|node-fetch|go-http/i;
const KEEP = 60 * 60 * 24 * 400;
// anyone can post here: a day holds at most this many different counters, so junk cannot grow it without end
const MAX_FIELDS = 3000;

function event(href) {
  if (/^mailto:/i.test(href)) return "mailto";
  if (/^tel:/i.test(href)) return "tel";
  let u;
  try { u = new URL(href); } catch { return null; }
  if (/\.pdf$/i.test(u.pathname)) return "pdf:" + decodeURIComponent(u.pathname.split("/").pop()).slice(0, 60);
  const host = u.hostname.replace(/^www\./, "");
  const rule = config.analytics.rules.find((r) => r.host === host && u.pathname.startsWith(r.pathPrefix || "/"));
  if (rule) return String(rule.event).slice(0, 60);
  return host.slice(0, 60);
}

export default async function handler(req, res) {
  res.statusCode = 204;
  try {
    if (req.method !== "POST" || !redisConf()) return res.end();
    const ua = String(req.headers["user-agent"] || "");
    if (!ua || BOT.test(ua) || new RegExp(`(^|;\\s*)${config.prefix}_admin_ui=1`).test(req.headers.cookie || "")) return res.end();
    let b = req.body;
    if (typeof b === "string") b = JSON.parse(b);
    if (Buffer.isBuffer(b)) b = JSON.parse(b.toString());
    if (!b || typeof b !== "object") return res.end();
    const page = String(b.p || "").replace(/\/+$/, "") || "/";
    if (!/^\/[a-z0-9/_-]{0,80}$/i.test(page)) return res.end();

    const d = day(), dk = `d:${d}`, f = [];
    if (b.e) {
      const ev = event(String(b.e).slice(0, 500));
      if (!ev) return res.end();
      f.push(`ev|${ev}`, `evp|${page}|${ev}`);
    } else {
      const w = Number(b.w) || 0;
      f.push(`pv|${page}`, `dev|${w && w < 768 ? "mobile" : w && w < 1100 ? "tablet" : "desktop"}`);
      const cc = String(req.headers["x-vercel-ip-country"] || "").toUpperCase();
      f.push(`geo|${/^[A-Z]{2}$/.test(cc) ? cc : "??"}`);
      let ref = "";
      try { ref = new URL(String(b.r || "")).hostname.replace(/^www\./, ""); } catch {}
      const self = String(req.headers["x-forwarded-host"] || req.headers.host || "").replace(/^www\./, "");
      f.push(`ref|${ref && ref !== self ? ref.slice(0, 60) : "(suora)"}`);
    }
    const [count] = await redis([["HLEN", dk]]);
    if (Number(count) >= MAX_FIELDS) {
      const known = await redis(f.map((x) => ["HEXISTS", dk, x]));
      for (let n = f.length - 1; n >= 0; n--) if (!Number(known[n])) f.splice(n, 1);
      if (!f.length) return res.end();
    }
    const cmds = f.map((x) => ["HINCRBY", dk, x, 1]);
    cmds.push(["EXPIRE", dk, KEEP]);
    if (!b.e && process.env.CMS_SESSION_SECRET) {
      const ip = String(req.headers["x-forwarded-for"] || req.socket?.remoteAddress || "").split(",")[0].trim();
      const salt = crypto.createHmac("sha256", process.env.CMS_SESSION_SECRET).update("visitors|" + d).digest();
      const id = crypto.createHmac("sha256", salt).update(ip + "|" + ua).digest("hex").slice(0, 20);
      cmds.push(["PFADD", `u:${d}`, id], ["EXPIRE", `u:${d}`, KEEP]);
    }
    await redis(cmds);
  } catch { /* stats must never break the page */ }
  res.end();
}
