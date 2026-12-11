// One CMS publish: GET ?sha= lists what it changed, POST {sha} undoes it in a new commit.
// The undo only touches values that are still as that publish left them, so later edits stay.
import { send, sameOrigin, currentUser, storageReady, readOverrides, commitFiles, STALE, publishAt } from "./_lib.mjs";
import config from "./_config.mjs";
import { itemTitle } from "./_content.mjs";

const PARTS = ["t", "i", "v", "a", "h", "d", "o"];
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const text = (v) => String(v ?? "").replace(/<[^>]*>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim().slice(0, 160);
const file = (v) => (typeof v === "string" ? v.split("/").pop() : "");

// every value one publish changed: [{page, part, key, before, after}]
function diff(before, after) {
  const out = [], pages = new Set([...Object.keys(before.pages || {}), ...Object.keys(after.pages || {})]);
  for (const page of pages) {
    const b = before.pages?.[page] || {}, a = after.pages?.[page] || {};
    for (const part of PARTS) {
      const keys = new Set([...Object.keys(b[part] || {}), ...Object.keys(a[part] || {})]);
      for (const key of keys) if (!same(b[part]?.[key], a[part]?.[key])) out.push({ page, part, key, before: b[part]?.[key], after: a[part]?.[key] });
    }
    const ids = new Set([...(b.add || []).map((x) => x.id), ...(a.add || []).map((x) => x.id)]);
    for (const id of ids) {
      const x = (b.add || []).find((y) => y.id === id), y = (a.add || []).find((z) => z.id === id);
      if (!same(x, y)) out.push({ page, part: "add", key: id, before: x, after: y });
    }
    if (!same(b.m, a.m)) out.push({ page, part: "m", key: "m", before: b.m, after: a.m });
  }
  // shared details and lists (overrides.data)
  const bd = before.data || {}, ad = after.data || {};
  for (const key of new Set([...Object.keys(bd.shared || {}), ...Object.keys(ad.shared || {})]))
    if (!same(bd.shared?.[key], ad.shared?.[key])) out.push({ part: "shared", key, before: bd.shared?.[key], after: ad.shared?.[key] });
  for (const name of new Set([...Object.keys(bd.collections || {}), ...Object.keys(ad.collections || {})])) {
    const x = bd.collections?.[name], y = ad.collections?.[name];
    if (same(x, y)) continue;
    // a list saved for the first time (or given back to the HTML) is one change
    if (!x || !y) { out.push({ part: "coll", key: name, before: x, after: y }); continue; }
    for (const id of new Set([...x.map((i) => i.id), ...y.map((i) => i.id)])) {
      const p = x.find((i) => i.id === id), q = y.find((i) => i.id === id);
      if (!same(p, q)) out.push({ part: "item", key: name, id, index: x.findIndex((i) => i.id === id), before: p, after: q });
    }
    const common = (l, o) => l.map((i) => i.id).filter((id) => o.some((j) => j.id === id));
    if (!same(common(x, y), common(y, x))) out.push({ part: "corder", key: name, before: x.map((i) => i.id), after: y.map((i) => i.id) });
  }
  return out;
}
const shown = (v) => (v && typeof v === "object" ? file(v.src) : text(v));
function describe(c) {
  const was = c.before === undefined || c.before === null, gone = c.after === undefined || c.after === null;
  switch (c.part) {
    case "t": return { what: "Teksti", from: was ? "(alkuperäinen)" : text(c.before), to: gone ? "(palautettu alkuperäiseksi)" : text(c.after) };
    case "i": return { what: was ? "Kuva" : c.after?.src !== c.before?.src ? "Kuva vaihdettu" : "Kuvan kuvaus", from: was ? "" : file(c.before.src) || text(c.before.alt), to: gone ? "(alkuperäinen)" : (c.after?.src !== c.before?.src ? file(c.after.src) : text(c.after.alt)) };
    case "v": return { what: "Video", from: was ? "" : file(c.before.src || c.before.poster), to: gone ? "(alkuperäinen)" : file(c.after.src || c.after.poster) };
    case "a": return { what: "Linkki", from: was ? "(alkuperäinen)" : c.before.href, to: gone ? "(alkuperäinen)" : c.after.href };
    case "h": return { what: c.after ? "Piilotettu" : "Näytetty taas", from: "", to: "" };
    case "d": return { what: gone ? "Palautettu poistettu kohta" : "Poistettu kohta", from: "", to: text(gone ? c.before : c.after) };
    case "o": return { what: "Järjestys muutettu", from: "", to: "" };
    case "add": return { what: gone ? "Kopio poistettu" : "Kopio lisätty", from: "", to: "" };
    case "m": return { what: "Sivun tiedot (otsikko ja kuvaus)", from: text(c.before?.title), to: text(c.after?.title) };
    case "shared": return { what: (Object.hasOwn(config.shared, c.key) && config.shared[c.key].label) || c.key, from: was ? "(alkuperäinen)" : shown(c.before) || "(tyhjä)", to: gone ? "(alkuperäinen)" : shown(c.after) || "(tyhjä)" };
    case "coll": return { what: (config.collections[c.key]?.label || c.key) + (gone ? ": palautettu sivun alkuperäiseksi" : ": otettu muokattavaksi"), from: "", to: gone ? "" : c.after.length + " kohdetta" };
    case "corder": return { what: (config.collections[c.key]?.label || c.key) + ": järjestys muutettu", from: "", to: "" };
    case "item": {
      const label = config.collections[c.key]?.label || c.key;
      if (was) return { what: label + ": lisätty", from: "", to: text(itemTitle(c.key, c.after)) };
      if (gone) return { what: label + ": poistettu", from: text(itemTitle(c.key, c.before)), to: "" };
      if (!!c.before.hidden !== !!c.after.hidden) return { what: label + (c.after.hidden ? ": piilotettu" : ": näytetty taas"), from: "", to: text(itemTitle(c.key, c.after)) };
      const f = Object.keys(config.collections[c.key]?.fields || {}).find((k) => !same(c.before[k], c.after[k]));
      return { what: label + ": muokattu " + (config.collections[c.key]?.fields?.[f]?.label || "").toLowerCase(), from: shown(c.before[f]), to: shown(c.after[f]) };
    }
  }
  return { what: c.part, from: "", to: "" };
}

// someone else published while this request ran: start over on their version (up to three times)
export default async function handler(req, res) {
  for (let n = 0; n < 3; n++) if ((await run(req, res)) !== STALE) return;
  return send(res, 409, { error: "Muut julkaisivat juuri samaan aikaan. Yritä hetken päästä uudelleen." });
}

async function run(req, res) {
  let user;
  try { user = currentUser(req); } catch { return send(res, 500, { error: "config" }); }
  if (!user) return send(res, 401, { error: "Kirjaudu uudelleen." });
  if (!storageReady()) return send(res, 503, { error: "Julkaisua ei ole kytketty." });
  const sha = String((req.method === "POST" ? req.body?.sha : req.query?.sha) || "");
  if (!/^[0-9a-f]{7,40}$|^local[0-9a-f]{12}$/.test(sha)) return send(res, 400, { error: "sha" });

  let pub;
  try { pub = await publishAt(sha); } catch (e) { return send(res, 502, { error: "Julkaisun haku epäonnistui." }); }
  if (!pub || !/^CMS:/.test(pub.message)) return send(res, 404, { error: "Julkaisua ei löytynyt." });
  const changes = diff(pub.before, pub.after);

  if (req.method === "GET") {
    return send(res, 200, { sha: pub.sha, message: pub.message, date: pub.date, changes: changes.map((c) => ({ page: c.page || null, group: c.page ? undefined : "Sisältö", ...describe(c) })) });
  }
  if (req.method !== "POST") return send(res, 405, { error: "method" });
  if (!sameOrigin(req)) return send(res, 403, { error: "origin" });

  let cur;
  try { cur = await readOverrides(); } catch { return send(res, 502, { error: "Sisällön luku epäonnistui." }); }
  cur.version = 1; cur.pages ||= {};
  let undone = 0, kept = 0;
  for (const c of changes) {
    if (!c.page) { if (undoData(cur, c)) undone++; else kept++; continue; }
    const pg = (cur.pages[c.page] ||= {});
    if (c.part === "m") {
      if (same(pg.m, c.after)) { if (c.before === undefined) delete pg.m; else pg.m = c.before; undone++; } else kept++;
    } else if (c.part === "add") {
      const now = (pg.add || []).find((x) => x.id === c.key);
      if (same(now, c.after)) {
        pg.add = (pg.add || []).filter((x) => x.id !== c.key);
        if (c.before) pg.add.push(c.before);
        undone++;
      } else kept++;
    } else {
      pg[c.part] ||= {};
      if (same(pg[c.part][c.key], c.after)) { if (c.before === undefined) delete pg[c.part][c.key]; else pg[c.part][c.key] = c.before; undone++; } else kept++;
    }
  }
  for (const [name, pg] of Object.entries(cur.pages)) {
    for (const part of PARTS) if (pg[part] && !Object.keys(pg[part]).length) delete pg[part];
    if (pg.add && !pg.add.length) delete pg.add;
    if (!Object.keys(pg).length) delete cur.pages[name];
  }
  if (cur.data) {
    for (const k of ["shared", "collections"]) if (cur.data[k] && !Object.keys(cur.data[k]).length) delete cur.data[k];
    if (!Object.keys(cur.data).length) delete cur.data;
  }
  if (!undone) return send(res, 409, { error: "Näitä muutoksia on jo muokattu uudelleen, joten perumista ei tarvita." });
  try {
    const commit = await commitFiles([{ path: "content/overrides.json", buffer: Buffer.from(JSON.stringify(cur, null, 2) + "\n") }],
      `CMS: ${user.email} perui julkaisun ${sha.slice(0, 7)}`, cur);
    return send(res, 200, { ok: true, commit, undone, kept });
  } catch (e) {
    if (e.code === STALE) return STALE;
    return send(res, 502, { error: "Peruminen epäonnistui.", detail: e.message });
  }
}

// undo one change to a shared detail or list, only if it is still as that publish left it
function undoData(cur, c) {
  const data = (cur.data ||= {}), lists = (data.collections ||= {}), shared = (data.shared ||= {});
  const set = (o, k, v) => { if (v === undefined) delete o[k]; else o[k] = v; };
  if (c.part === "shared") { if (!same(shared[c.key], c.after)) return false; set(shared, c.key, c.before); return true; }
  if (c.part === "coll") { if (!same(lists[c.key], c.after)) return false; set(lists, c.key, c.before); return true; }
  const list = lists[c.key];
  if (!list) return false;
  if (c.part === "item") {
    const i = list.findIndex((x) => x.id === c.id);
    if (!same(i >= 0 ? list[i] : undefined, c.after)) return false;
    if (c.before === undefined) list.splice(i, 1);
    else if (i < 0) list.splice(Math.min(Math.max(c.index, 0), list.length), 0, c.before);
    else list[i] = c.before;
    return true;
  }
  if (c.part === "corder") {
    const now = list.map((x) => x.id).filter((id) => c.after.includes(id));
    if (!same(now, c.after.filter((id) => now.includes(id)))) return false;
    const byId = new Map(list.map((x) => [x.id, x]));
    lists[c.key] = [...list.filter((x) => !c.before.includes(x.id)), ...c.before.filter((id) => byId.has(id)).map((id) => byId.get(id))];
    return true;
  }
  return false;
}
