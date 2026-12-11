// Admin-only: the saved state of one page that the page itself no longer shows (deleted items).
import { send, currentUser, validPage, readOverrides, storageReady } from "./_lib.mjs";

export default async function handler(req, res) {
  let user;
  try { user = currentUser(req); } catch { return send(res, 500, { error: "config" }); }
  if (!user) return send(res, 401, { error: "login" });
  const page = new URL(req.url, "http://x").searchParams.get("page");
  if (!validPage(page)) return send(res, 400, { error: "page" });
  if (!storageReady()) return send(res, 200, { deleted: {} });
  try {
    const ov = await readOverrides();
    const pg = ov.pages?.[page] || {};
    return send(res, 200, { deleted: pg.d || {}, meta: pg.m || null });
  } catch (e) { return send(res, 502, { error: "read", detail: e.message }); }
}
