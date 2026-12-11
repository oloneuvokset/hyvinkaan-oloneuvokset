import { send, currentUser, storageReady } from "./_lib.mjs";

export default function handler(req, res) {
  let user = null;
  try { user = currentUser(req); } catch { return send(res, 500, { error: "config" }); }
  if (!user) return send(res, 401, { error: "login" });
  return send(res, 200, { email: user.email, storage: storageReady() });
}
