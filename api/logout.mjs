import { send, sameOrigin, endSession } from "./_lib.mjs";

export default function handler(req, res) {
  if (req.method !== "POST") return send(res, 405, { error: "method" });
  if (!sameOrigin(req)) return send(res, 403, { error: "origin" });
  endSession(res);
  return send(res, 200, { ok: true });
}
