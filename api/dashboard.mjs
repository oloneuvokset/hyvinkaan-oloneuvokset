// Dashboard data for signed-in admins: visitor stats for a period (with the period before it for
// comparison), the latest CMS publishes and which settings are in place.
import { send, currentUser, storageReady, redis, redisConf, day, recentPublishes } from "./_lib.mjs";

export default async function handler(req, res) {
  let user = null;
  try { user = currentUser(req); } catch { return send(res, 500, { error: "config" }); }
  if (!user) return send(res, 401, { error: "login" });
  const days = [7, 30, 90].includes(Number(req.query?.days)) ? Number(req.query.days) : 30;
  const out = { email: user.email, days, storage: storageReady(), analytics: !!redisConf(), publishes: [] };

  const pubs = recentPublishes().catch(() => []);
  if (out.analytics) {
    try {
      const cur = [], prev = [];
      for (let i = days - 1; i >= 0; i--) cur.push(day(i));
      for (let i = 2 * days - 1; i >= days; i--) prev.push(day(i));
      const cmds = [];
      cur.forEach((d) => cmds.push(["HGETALL", `d:${d}`], ["PFCOUNT", `u:${d}`]));
      cmds.push(["PFCOUNT", ...cur.map((d) => `u:${d}`)], ["PFCOUNT", ...prev.map((d) => `u:${d}`)]);
      prev.forEach((d) => cmds.push(["HGETALL", `d:${d}`]));
      const r = await redis(cmds);
      const sum = { pv: {}, dev: {}, geo: {}, ref: {}, ev: {}, evp: {} };
      const toObj = (arr) => { const o = {}; for (let i = 0; i < (arr || []).length; i += 2) o[arr[i]] = Number(arr[i + 1]); return o; };
      out.series = cur.map((d, i) => {
        const h = toObj(r[i * 2]);
        let pv = 0;
        for (const [k, v] of Object.entries(h)) {
          const [kind, ...rest] = k.split("|");
          if (!sum[kind]) continue;
          const name = rest.join("|");
          sum[kind][name] = (sum[kind][name] || 0) + v;
          if (kind === "pv") pv += v;
        }
        return { d, pv, uv: Number(r[i * 2 + 1]) || 0 };
      });
      const base = cur.length * 2;
      out.uniques = Number(r[base]) || 0;
      out.prevUniques = Number(r[base + 1]) || 0;
      let prevPv = 0;
      const prevEv = {};
      r.slice(base + 2).forEach((arr) => {
        for (const [k, v] of Object.entries(toObj(arr))) {
          if (k.startsWith("pv|")) prevPv += v;
          if (k.startsWith("ev|")) prevEv[k.slice(3)] = (prevEv[k.slice(3)] || 0) + v;
        }
      });
      out.prevPv = prevPv; out.prevEv = prevEv;
      out.totals = sum;
    } catch (e) {
      out.analyticsError = "Tilastojen haku epäonnistui.";
    }
  }
  out.publishes = await pubs;
  return send(res, 200, out);
}
