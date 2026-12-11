// Reports which CMS settings are present (never their values) so setup can be verified.
// Details only for a signed-in editor; others just see that the API answers.
import { send, currentUser } from "./_lib.mjs";

export default function handler(req, res) {
  let user = null;
  try { user = currentUser(req); } catch {}
  if (!user) return send(res, 200, { ok: true });
  let users = 0;
  try { users = JSON.parse(process.env.CMS_USERS || "[]").length; } catch { users = -1; }
  return send(res, 200, {
    ok: true,
    users,
    sessionSecret: (process.env.CMS_SESSION_SECRET || "").length >= 32,
    githubToken: !!process.env.CMS_GITHUB_TOKEN,
    githubRepo: process.env.CMS_GITHUB_REPO || null,
    githubBranch: process.env.CMS_GITHUB_BRANCH || null,
    commit: process.env.VERCEL_GIT_COMMIT_SHA || null,
  });
}
