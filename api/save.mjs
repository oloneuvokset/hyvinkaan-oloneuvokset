// Publishes inline edits for one page in one commit. Body:
// { page, t:{key:html|null}, i:{key:{src,alt}|null}, v:{key:{src,poster}|null}, a:{key:{href}|null},
//   h:{key:bool}, m:{title,description}|null, add:[{id,from,after}], addRemove:[id], d:{key:label|null},
//   o:{listKey:[keys]|null}, uploads:[{data}], base, force }   Media values may point at a new upload: "upload:<index>".
// base = the published version (commit sha) the editor was looking at. If someone else has changed the same
// items of this page since then, nothing is saved and the answer is 409, unless force is set.
import { send, sameOrigin, currentUser, cleanHtml, cleanHref, plainText, validPage, validKey, validCopyId, readOverrides, overridesAt, changedItems, recentPublishes, commitFiles, STALE, storageReady, takeUploads } from "./_lib.mjs";

const bad = (res, msg) => send(res, 400, { error: msg });

// someone else published while this request ran: start over on their version (up to three times)
export default async function handler(req, res) {
  for (let n = 0; n < 3; n++) if ((await run(req, res)) !== STALE) return;
  return send(res, 409, { error: "Muut julkaisivat juuri samaan aikaan. Yritä hetken päästä uudelleen." });
}

async function run(req, res) {
  if (req.method !== "POST") return send(res, 405, { error: "method" });
  if (!sameOrigin(req)) return send(res, 403, { error: "origin" });
  let user;
  try { user = currentUser(req); } catch { return send(res, 500, { error: "config" }); }
  if (!user) return send(res, 401, { error: "Kirjaudu uudelleen." });
  if (!storageReady()) return send(res, 503, { error: "Julkaisua ei ole vielä kytketty (GitHub-asetukset puuttuvat)." });

  const b = req.body || {};
  const { page } = b;
  const t = b.t || {}, i = b.i || {}, v = b.v || {}, a = b.a || {}, h = b.h || {}, d = b.d || {}, o = b.o || {};
  const add = Array.isArray(b.add) ? b.add : [], addRemove = Array.isArray(b.addRemove) ? b.addRemove : [];
  const uploads = Array.isArray(b.uploads) ? b.uploads : [];
  if (!validPage(page)) return bad(res, "page");
  for (const k of [...Object.keys(t), ...Object.keys(i), ...Object.keys(v), ...Object.keys(a), ...Object.keys(h), ...Object.keys(d), ...Object.keys(o)])
    if (!validKey(k)) return bad(res, `key ${k}`);
  if (uploads.length > 6) return bad(res, "Liikaa tiedostoja kerralla (enintään 6).");
  if (add.length > 30 || addRemove.length > 30) return bad(res, "Liikaa kopioita kerralla.");
  for (const x of add) if (!validCopyId(x?.id) || !validKey(x?.from) || !validKey(x?.after) || x.from[0] !== "c" || x.after[0] !== "c") return bad(res, "copy");
  for (const id of addRemove) if (!validCopyId(id)) return bad(res, "copy id");

  // media: type comes from the file's own bytes, not from the browser
  const up = takeUploads(uploads);
  if (up.error) return bad(res, up.error);
  const { files, paths: uploadPaths, kinds: uploadKinds } = up;
  const media = (val, kind) => {
    if (typeof val !== "string") return undefined;
    if (val.startsWith("upload:")) { const n = Number(val.slice(7)); return uploadKinds[n] === kind ? uploadPaths[n] : null; }
    return /^\/img\/[a-z0-9/_.-]+$/i.test(val) ? val : null;
  };

  let ov;
  try { ov = await readOverrides(); } catch (e) { return send(res, 502, { error: "Sisällön luku epäonnistui.", detail: e.message }); }
  ov.version = 1; ov.pages ||= {};

  // publishes by others in between: same items -> stop and ask; other items -> merged, and the editor is told
  let others = null;
  if (typeof b.base === "string" && b.base) {
    try {
      const then = await overridesAt(b.base);
      const theirs = then ? changedItems(then.pages?.[page], ov.pages[page]) : new Set();
      if (theirs.size) {
        const mine = new Set([t, i, v, a, h, d].flatMap(Object.keys));
        if (b.m !== undefined) mine.add("m");
        if (Object.keys(o).length || add.length || addRemove.length) mine.add("lists");
        const overlap = [...mine].filter((k) => theirs.has(k)).length;
        const list = await recentPublishes(20).catch(() => []);
        const last = list.find((p) => p.message.endsWith(" " + page)) || {};
        others = { by: (last.message || "").replace(/^CMS: (\S+) .*$/, "$1") || null, at: last.date || null, sha: list[0]?.sha || null };
        others.self = others.by === user.email;
        if (overlap && !b.force) return send(res, 409, { conflict: true, count: overlap, ...others, error: "Joku muu on muuttanut samoja kohtia." });
      }
    } catch (e) { console.error("base check", e.message); } // the check never blocks a publish on its own failure
  }
  const pg = (ov.pages[page] ||= {});
  for (const part of ["t", "i", "v", "a", "h", "d", "o"]) pg[part] ||= {};
  pg.add ||= [];

  for (const [k, val] of Object.entries(t)) {
    if (val === null) { delete pg.t[k]; continue; }
    const c = cleanHtml(val); if (c.length > 8000) return bad(res, "Teksti on liian pitkä."); pg.t[k] = c;
  }
  for (const [k, val] of Object.entries(i)) {
    if (val === null) { delete pg.i[k]; continue; }
    const cur = pg.i[k] || {}, next = {};
    const src = val.src !== undefined ? media(val.src, "image") : cur.src;
    if (val.src !== undefined && !src) return bad(res, "image src");
    if (src) next.src = src;
    const alt = typeof val.alt === "string" ? plainText(val.alt, 300) : cur.alt;
    if (typeof alt === "string") next.alt = alt;
    pg.i[k] = next;
  }
  for (const [k, val] of Object.entries(v)) {
    if (val === null) { delete pg.v[k]; continue; }
    const cur = pg.v[k] || {}, next = { ...cur };
    if (val.src !== undefined) { const s = media(val.src, "video"); if (!s) return bad(res, "video src"); next.src = s; }
    if (val.poster !== undefined) { const s = media(val.poster, "image"); if (!s) return bad(res, "poster"); next.poster = s; }
    pg.v[k] = next;
  }
  for (const [k, val] of Object.entries(a)) {
    if (val === null) { delete pg.a[k]; continue; }
    const href = cleanHref(val.href); if (!href) return bad(res, "Linkin osoite ei kelpaa."); pg.a[k] = { href };
  }
  for (const [k, val] of Object.entries(h)) { if (val) pg.h[k] = true; else delete pg.h[k]; }
  for (const [k, val] of Object.entries(d)) { if (val === null || val === false) delete pg.d[k]; else pg.d[k] = plainText(val, 80) || "poistettu kohta"; }
  for (const [k, val] of Object.entries(o)) {
    if (val === null) { delete pg.o[k]; continue; }
    if (!Array.isArray(val) || val.length > 200 || !val.every(validKey)) return bad(res, "order");
    pg.o[k] = [...new Set(val)]; // a key twice would show one block twice and drop another
  }
  pg.add = pg.add.filter((x) => !addRemove.includes(x.id));
  for (const x of add) if (!pg.add.some((y) => y.id === x.id)) pg.add.push({ id: x.id, from: x.from, after: x.after });
  if (b.m === null) delete pg.m;
  else if (b.m) {
    const m = { ...(pg.m || {}) };
    if (b.m.title !== undefined) { const s = plainText(b.m.title, 120); if (s) m.title = s; else delete m.title; }
    if (b.m.description !== undefined) { const s = plainText(b.m.description, 300); if (s) m.description = s; else delete m.description; }
    if (Object.keys(m).length) pg.m = m; else delete pg.m;
  }
  for (const part of ["t", "i", "v", "a", "h", "d", "o"]) if (!Object.keys(pg[part]).length) delete pg[part];
  if (!pg.add.length) delete pg.add;
  if (!Object.keys(pg).length) delete ov.pages[page];

  files.push({ path: "content/overrides.json", buffer: Buffer.from(JSON.stringify(ov, null, 2) + "\n") });
  try {
    const commit = await commitFiles(files, `CMS: ${user.email} päivitti ${page}`, ov);
    return send(res, 200, { ok: true, commit, uploads: uploadPaths, others });
  } catch (e) {
    if (e.code === STALE) return STALE;
    return send(res, 502, { error: "Tallennus epäonnistui.", detail: e.message });
  }
}
