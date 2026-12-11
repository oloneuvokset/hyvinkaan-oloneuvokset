// Prints a CMS_USERS entry for one admin: node cms/hash-password.mjs name@company.fi
// The password is typed twice in the terminal (hidden) and never passed on the command line.
// Prompts go to stderr, so stdout carries only the JSON entry (cms/setup.sh captures it).
import crypto from "node:crypto";

const email = process.argv[2];
if (!email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { console.error("usage: node cms/hash-password.mjs <email>"); process.exit(1); }

function ask(prompt) {
  return new Promise((resolve) => {
    process.stderr.write(prompt);
    const stdin = process.stdin;
    let buf = "";
    stdin.setRawMode?.(true); stdin.resume(); stdin.setEncoding("utf8");
    const on = (ch) => {
      for (const c of ch) {
        if (c === "\r" || c === "\n") { stdin.setRawMode?.(false); stdin.pause(); stdin.off("data", on); process.stderr.write("\n"); return resolve(buf); }
        if (c === "\u0003") { process.stderr.write("\n"); process.exit(130); }
        if (c === "\u007f" || c === "\b") buf = buf.slice(0, -1); else buf += c;
      }
    };
    stdin.on("data", on);
  });
}

const pw = await ask(`Salasana käyttäjälle ${email} (väh. 12 merkkiä, ei näy): `);
if (pw.length < 12) { console.error("Salasana on liian lyhyt."); process.exit(1); }
const again = await ask("Sama salasana uudelleen: ");
if (again !== pw) { console.error("Salasanat eivät täsmää."); process.exit(1); }
const salt = crypto.randomBytes(16);
const hash = crypto.scryptSync(pw, salt, 64, { N: 16384, r: 8, p: 1 });
process.stdout.write(JSON.stringify({ email, hash: `scrypt$${salt.toString("base64")}$${hash.toString("base64")}` }) + "\n");
