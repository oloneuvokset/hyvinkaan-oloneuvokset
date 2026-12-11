import crypto from "node:crypto";
import { send, sameOrigin, findUser, startSession, redis, redisConf } from "./_lib.mjs";
import config from "./_config.mjs";

// failed logins per address and per account in 15 minutes (counted in the stats Redis when it is connected)
const WINDOW = 15 * 60, PER_IP = 10, PER_EMAIL = 20;
const tag = (s) => crypto.createHash("sha256").update(String(s)).digest("hex").slice(0, 16);

export default async function handler(req, res) {
  if (req.method !== "POST") return send(res, 405, { error: "method" });
  if (!sameOrigin(req)) return send(res, 403, { error: "origin" });
  const { email, password } = req.body || {};
  if (typeof email !== "string" || typeof password !== "string" || email.length > 200 || password.length > 1024) return send(res, 400, { error: "Väärä sähköposti tai salasana." });
  const ip = String(req.headers["x-forwarded-for"] || req.socket?.remoteAddress || "").split(",")[0].trim();
  const keys = [`${config.prefix}:login:ip:${tag(ip)}`, `${config.prefix}:login:em:${tag(email.toLowerCase().trim())}`];
  const limited = redisConf() ? await redis(keys.map((k) => ["GET", k])).then(([a, b]) => Number(a) >= PER_IP || Number(b) >= PER_EMAIL).catch(() => false) : false;
  if (limited) return send(res, 429, { error: "Liian monta väärää yritystä. Odota 15 minuuttia ja yritä uudelleen." });
  let user = null;
  try { user = findUser(email, password); } catch { return send(res, 500, { error: "config" }); }
  if (!user) {
    if (redisConf()) await redis(keys.flatMap((k) => [["INCR", k], ["EXPIRE", k, WINDOW]])).catch(() => {});
    await new Promise((r) => setTimeout(r, 900)); // slow down guessing
    return send(res, 401, { error: "Väärä sähköposti tai salasana." });
  }
  try { startSession(res, user); } catch { return send(res, 500, { error: "config" }); }
  return send(res, 200, { ok: true, email: user });
}
