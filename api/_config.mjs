// Site settings: the defaults below, overridden by the site's own cms.config.mjs (one per client).
// Imported by the API functions and by cms/build.mjs, so both see the same settings.
import site from "../cms.config.mjs";

const DEFAULTS = {
  // name and look of the admin (login page, dashboard, editor toolbar)
  brand: { name: "Sivusto", logo: "", accent: "#EF825C", accentDark: "#C95530", ink: "#1A130F", cream: "#F6EFE6" },
  // public address and the page the dashboard opens first
  site: { url: "", home: "/" },
  // prefix of cookie and browser storage names (<prefix>_admin, <prefix>_admin_ui, <prefix>_draft:…)
  prefix: "cms",
  // language codes used in page paths (/fi/…, /sv/…) and their names in the admin
  languages: { fi: "Suomi", en: "English", sv: "Svenska", es: "Español", fr: "Français", de: "Deutsch" },
  defaultLang: "fi",
  build: {
    skipDirs: [],          // extra top-level folders not published (on top of node_modules, cms, api, content…)
    skipFiles: [],         // extra top-level files not published
    skipClasses: [],       // elements with these classes (and their content) are never editable: menus, language pickers…
    containerClasses: [],  // elements with these classes are blocks that can be hidden, moved, copied as a whole
    containerParents: [],  // children of elements with these classes are such blocks too
  },
  // content shown but never edited inline: { pattern: /regex on the text/, note: "shown to the editor" }
  lock: null,
  // which pages the admin lists, under which name: (file, { title }) => { group, lang, order } | null
  pages: null,
  analytics: {
    labels: {},            // event name -> label in the dashboard ("k-ruoka.fi": "K-Kaupat")
    highlight: [],         // events summed into the headline "clicks" number
    highlightLabel: "Klikkaukset kauppoihin",
    rules: [],             // [{ host, pathPrefix, event }]: name some outbound links by host + path
  },
  // shared details shown on many pages and edited once in the dashboard (phone, address, opening hours…):
  //   { key: { label, type } }; in the HTML <span data-shared="key">…</span>
  // field types: text, textarea, phone, email, link, date, image, color (background colour)
  shared: {},
  // lists edited with a form (news, menu, events):
  //   { name: { label, item, sort: "date" | "manual" | "upcoming", fields: { key: { label, type, required, default } } } }
  //   in the HTML <div data-collection="name" data-limit="3"><article data-item>… data-field="key" …</article></div>
  collections: {},
  // used by cms/setup.sh
  deploy: { vercelScope: "", repo: "", branch: "main" },
};

// settings are merged field by field, except these maps, which the site gives whole
const WHOLE = new Set(["languages", "labels"]);
const merge = (a, b) => {
  if (!b || typeof b !== "object" || Array.isArray(b) || b instanceof RegExp) return b === undefined ? a : b;
  const out = { ...a };
  for (const k of Object.keys(b)) out[k] = !WHOLE.has(k) && a && typeof a[k] === "object" && !Array.isArray(a[k]) && a[k] !== null && !(a[k] instanceof RegExp) ? merge(a[k], b[k]) : b[k];
  return out;
};
const config = merge(DEFAULTS, site);

// default page list: every page, grouped by its path without the language folder
config.pages ||= (file, { title }) => {
  if (/(^|\/)(404|_[^/]*)\.html$/.test(file)) return null;
  const m = file.match(/^([a-z]{2})\/(.*)$/);
  const lang = m && config.languages[m[1]] ? m[1] : config.defaultLang;
  const rest = m && config.languages[m[1]] ? m[2] : file;
  const group = rest === "index.html" ? "Etusivu" : (title || rest).split(/\s[|–-]\s/)[0];
  return { group, lang, order: rest === "index.html" ? 0 : 1 };
};

// what the browser side gets (no deploy settings, no functions)
export const publicConfig = () => ({
  brand: config.brand, home: config.site.home, prefix: config.prefix, languages: config.languages, defaultLang: config.defaultLang,
  shared: config.shared, collections: config.collections,
  v: VERSION, lockNote: config.lock?.note || "", analytics: { labels: config.analytics.labels, highlight: config.analytics.highlight, highlightLabel: config.analytics.highlightLabel },
});
export const VERSION = "1.5.0";
export default config;
