// Shared details and lists edited with forms in the dashboard (cms.config.mjs `shared` / `collections`).
// GET: the saved data and the version it was read at (base).
// POST: { ops, seeds, uploads:[{data}], base, force } publishes in one commit. ops:
//   { shared: key, value }                      set a shared detail (empty = removed from the pages)
//   { collection, put: item }                   add (on top) or replace an item by its id
//   { collection, remove: id }                  delete an item
//   { collection, order: [ids] }                new order (items added by someone else meanwhile stay on top)
// seeds = { name: [items] }: a list's items as written in the HTML, used the first time the list is saved.
// Images may point at a new upload: "upload:<index>".
import config from "./_config.mjs";
import { send, sameOrigin, currentUser, readOverrides, overridesAt, recentPublishes, commitFiles, STALE, storageReady, takeUploads } from "./_lib.mjs";
import { cleanField, cleanItem, validItemId } from "./_content.mjs";

const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const bad = (res, msg) => send(res, 400, { error: msg });
// own keys only: "constructor" or "__proto__" must not count as a configured detail or list
const has = (o, k) => typeof k === "string" && Object.hasOwn(o, k);

// someone else published while this request ran: start over on their version (up to three times)
export default async function handler(req, res) {
  for (let n = 0; n < 3; n++) if ((await run(req, res)) !== STALE) return;
  return send(res, 409, { error: "Muut julkaisivat juuri samaan aikaan. Yritä hetken päästä uudelleen." });
}

async function run(req, res) {
  let user;
  try { user = currentUser(req); } catch { return send(res, 500, { error: "config" }); }
  if (!user) return send(res, 401, { error: "Kirjaudu uudelleen." });
  if (!storageReady()) return send(res, 503, { error: "Julkaisua ei ole vielä kytketty (GitHub-asetukset puuttuvat)." });

  if (req.method === "GET") {
    try {
      const [ov, last] = await Promise.all([readOverrides(), recentPublishes(1)]);
      return send(res, 200, { data: ov.data || {}, base: last[0]?.sha || null });
    } catch (e) { return send(res, 502, { error: "Sisällön luku epäonnistui.", detail: e.message }); }
  }
  if (req.method !== "POST") return send(res, 405, { error: "method" });
  if (!sameOrigin(req)) return send(res, 403, { error: "origin" });

  const b = req.body || {};
  const ops = Array.isArray(b.ops) ? b.ops : [], seeds = b.seeds && typeof b.seeds === "object" ? b.seeds : {};
  const uploads = Array.isArray(b.uploads) ? b.uploads : [];
  if (!ops.length || ops.length > 50) return bad(res, "ops");
  if (uploads.length > 6) return bad(res, "Liikaa tiedostoja kerralla (enintään 6).");
  for (const op of ops) {
    if (op?.shared !== undefined) { if (!has(config.shared, op.shared)) return bad(res, "Tuntematon tieto."); }
    else if (!has(config.collections, op?.collection)) return bad(res, "Tuntematon lista.");
  }

  const up = takeUploads(uploads);
  if (up.error) return bad(res, up.error);
  const media = (v) => { const n = Number(String(v).slice(7)); return up.kinds[n] === "image" ? up.paths[n] : null; };

  let ov;
  try { ov = await readOverrides(); } catch (e) { return send(res, 502, { error: "Sisällön luku epäonnistui.", detail: e.message }); }
  ov.version = 1; ov.pages ||= {};
  const data = (ov.data ||= {});
  data.shared ||= {}; data.collections ||= {};
  for (const [name, list] of Object.entries(data.collections)) if (!Array.isArray(list)) delete data.collections[name];

  // someone else changed the same detail or item after the form was opened -> ask the editor first
  if (typeof b.base === "string" && b.base && !b.force) {
    try {
      const at = await overridesAt(b.base), then = at ? at.data || {} : null;
      if (then) {
        const touched = ops.filter((op) => op.shared !== undefined ? !same(then.shared?.[op.shared], data.shared[op.shared]) :
          op.order ? false : (() => { const id = op.put?.id ?? op.remove, f = (l) => (l || []).find((x) => x.id === id);
            return !!then.collections?.[op.collection] !== !!data.collections[op.collection] || !same(f(then.collections?.[op.collection]), f(data.collections[op.collection])); })());
        if (touched.length) {
          const last = (await recentPublishes(10).catch(() => [])).find((p) => / päivitti sisällön/.test(p.message)) || {};
          const by = (last.message || "").replace(/^CMS: (\S+) .*$/, "$1") || null;
          return send(res, 409, { conflict: true, by, self: by === user.email, at: last.date || null, error: "Joku muu on muuttanut samaa kohtaa." });
        }
      }
    } catch (e) { console.error("base check", e.message); }
  }

  const labels = new Set();
  for (const op of ops) {
    if (op.shared !== undefined) {
      const f = config.shared[op.shared], v = cleanField(f.type, op.value, media, f);
      if (v === undefined) return bad(res, `${f.label}: arvo ei kelpaa.`);
      data.shared[op.shared] = v === null ? "" : v;
      labels.add(f.label);
      continue;
    }
    const name = op.collection, c = config.collections[name];
    let list = data.collections[name];
    if (!list) {
      // first save of this list: start from the items the HTML has
      list = [];
      for (const x of Array.isArray(seeds[name]) ? seeds[name].slice(0, 200) : []) { const r = cleanItem(name, x, media); if (r.item) list.push(r.item); }
      data.collections[name] = list;
    }
    if (op.put) {
      const r = cleanItem(name, op.put, media);
      if (r.error) return bad(res, r.error);
      const i = list.findIndex((x) => x.id === r.item.id);
      if (i >= 0) list[i] = r.item; else { if (list.length >= 200) return bad(res, "Listalla on jo 200 kohdetta."); list.unshift(r.item); }
    } else if (op.remove !== undefined) {
      if (!validItemId(op.remove)) return bad(res, "id");
      data.collections[name] = list = list.filter((x) => x.id !== op.remove);
    } else if (Array.isArray(op.order)) {
      if (op.order.length > 200 || !op.order.every(validItemId)) return bad(res, "order");
      op.order = [...new Set(op.order)];
      const byId = new Map(list.map((x) => [x.id, x]));
      const ordered = op.order.filter((id) => byId.has(id)).map((id) => byId.get(id));
      data.collections[name] = list = [...list.filter((x) => !op.order.includes(x.id)), ...ordered];
    } else return bad(res, "op");
    labels.add(c.label);
  }
  if (!Object.keys(data.shared).length) delete data.shared;
  if (!Object.keys(data.collections).length) delete data.collections;
  if (!Object.keys(data).length) delete ov.data;

  try {
    const commit = await commitFiles([...up.files, { path: "content/overrides.json", buffer: Buffer.from(JSON.stringify(ov, null, 2) + "\n") }],
      `CMS: ${user.email} päivitti sisällön: ${[...labels].join(", ")}`, ov);
    return send(res, 200, { ok: true, commit, data: ov.data || {} });
  } catch (e) {
    if (e.code === STALE) return STALE;
    return send(res, 502, { error: "Tallennus epäonnistui.", detail: e.message });
  }
}
