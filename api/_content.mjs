// Shared details and lists (cms.config.mjs `shared` and `collections`): validating what the dashboard sends.
// Stored in content/overrides.json under data: { shared: { key: value }, collections: { name: [item] } }.
import config from "./_config.mjs";
import { cleanHref, plainText } from "./_lib.mjs";

export const validItemId = (id) => typeof id === "string" && /^[a-z0-9]{1,12}$/.test(id);
const multiline = (v, max) => String(v ?? "").replace(/<[^>]*>/g, "").replace(/\r\n?/g, "\n")
  .replace(/[\u0000-\u0009\u000B-\u001F\u007F]+/g, " ").replace(/[ \t]+/g, " ").replace(/ *\n */g, "\n").replace(/\n{3,}/g, "\n\n").trim().slice(0, max);
// an image path from the site (as written in its HTML) or a fresh upload
const imagePath = (v) => typeof v === "string" && v.length < 500 && !v.includes("..") && (/^\/?[a-z0-9][a-z0-9/_.-]*$/i.test(v) || /^https:\/\/[^\s"'<>]+$/.test(v));

// One field value: the cleaned value, null for empty, or undefined when it is not valid.
export function cleanField(type, v, media, f) {
  if (v === null || v === undefined || v === "") return null;
  switch (type) {
    case "choice": { const s = plainText(v, 300); return !f?.options || f.options.includes(s) ? s : undefined; }
    case "textarea": return multiline(v, 5000) || null;
    case "phone": { const s = plainText(v, 40); return /^[+0-9][0-9 ()\-–]{2,39}$/.test(s) ? s : undefined; }
    case "email": { const s = plainText(v, 120); return /^[^@\s<>]+@[^@\s<>]+\.[^@\s<>]+$/.test(s) ? s : undefined; }
    case "link": return cleanHref(v) || undefined;
    case "color": return typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v) ? v.toLowerCase() : undefined;
    // the date must exist: 2026-02-31 would quietly turn into 3 March
    case "date": return typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && !isNaN(Date.parse(v)) && new Date(v).toISOString().slice(0, 10) === v ? v : undefined;
    case "image": {
      if (!v || typeof v !== "object") return undefined;
      if (!v.src) return null;
      const src = typeof v.src === "string" && v.src.startsWith("upload:") ? media(v.src) : imagePath(v.src) ? v.src : null;
      return src ? { src, alt: plainText(v.alt, 300) } : undefined;
    }
    default: return plainText(v, 300) || null;
  }
}

// One list item: { item } or { error } in Finnish for the editor.
export function cleanItem(name, x, media, lenient) {
  const c = config.collections[name];
  if (!x || typeof x !== "object" || !validItemId(x.id)) return { error: "Kohteen tunniste puuttuu." };
  const item = { id: x.id };
  if (x.hidden) item.hidden = true;
  for (const [key, f] of Object.entries(c.fields || {})) {
    // lenient (build): a choice value no longer in the options is kept as plain text, so renaming an option never drops events
    const v = cleanField(f.type, x[key], media, lenient && f.type === "choice" ? { ...f, options: undefined } : f);
    if (v === undefined) return { error: `${f.label}: arvo ei kelpaa.` };
    if (v === null) { if (f.required) return { error: `${f.label} puuttuu.` }; continue; }
    item[key] = v;
  }
  return { item };
}

// the label shown for an item (its first text field) and the field lists are sorted by
export const itemTitle = (name, item) => {
  const f = Object.entries(config.collections[name]?.fields || {}).find(([, x]) => !x.type || x.type === "text");
  return (f && item?.[f[0]]) || "";
};
export const dateKey = (name) => Object.entries(config.collections[name]?.fields || {}).find(([, x]) => x.type === "date")?.[0] || null;
