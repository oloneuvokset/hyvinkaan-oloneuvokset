#!/usr/bin/env bash
# Paneeli-ylläpidon käyttöönotto: asettaa CMS_*-ympäristömuuttujat Verceliin (production) ja julkaisee.
# Asiakkaan tiedot (nimi, osoite, GitHub-repo, Vercel-tiimi) luetaan tiedostosta cms.config.mjs.
# Salasanat ja GitHub-avain kirjoitetaan tähän terminaaliin piilotettuina ja lähetetään suoraan
# Vercelille. Mitään ei tallenneta levylle eikä tulosteta.
set -euo pipefail
cd "$(dirname "$0")/.."
conf() { node --input-type=module -e "const c=(await import('./api/_config.mjs')).default; console.log($1 ?? '')"; }
NAME="$(conf c.brand.name)"
URL="$(conf c.site.url)"
SCOPE="$(conf c.deploy.vercelScope)"
REPO="$(conf c.deploy.repo)"
BRANCH="$(conf c.deploy.branch)"
[ -z "$REPO" ] && { echo "Aseta deploy.repo (esim. omistaja/repo) tiedostoon cms.config.mjs."; exit 1; }
SC=(); [ -n "$SCOPE" ] && SC=(--scope "$SCOPE")
OWNER="${REPO%%/*}"

echo
echo "== $NAME: ylläpidon käyttöönotto =="
command -v vercel >/dev/null || { echo "Vercel CLI puuttuu (npm i -g vercel)."; exit 1; }
command -v node >/dev/null || { echo "Node.js puuttuu."; exit 1; }

# 1) admins
users=""
echo
echo "1/3 Ylläpitäjät. Anna sähköposti ja salasana jokaiselle. Jätä sähköposti tyhjäksi, kun valmis."
while true; do
  read -r -p "  Sähköposti: " email
  [ -z "$email" ] && break
  entry="$(node cms/hash-password.mjs "$email")" || { echo "  Ei lisätty, yritä uudelleen."; continue; }
  users="${users:+$users,}$entry"
  echo "  ✓ $email lisätty"
done
[ -z "$users" ] && { echo "Vähintään yksi ylläpitäjä tarvitaan."; exit 1; }
users="[$users]"

# 2) GitHub token
echo
echo "2/3 GitHub-avain. Selaimeen avautuu avaimen luontisivu. Valitse siellä:"
echo "    - Repository access: Only select repositories -> $REPO"
echo "    - Permissions -> Repository permissions -> Contents: Read and write"
echo "    - Expiration: 1 vuosi"
echo "    ja paina Generate token. Kopioi avain ja liitä se tähän."
TOKEN_NAME="$(node -e 'console.log(encodeURIComponent(process.argv[1]))' "$NAME CMS")"
open "https://github.com/settings/personal-access-tokens/new?name=$TOKEN_NAME&description=admin%20saves&target_name=$OWNER&expires_in=366&contents=write" 2>/dev/null || true
while true; do
  read -r -s -p "  GitHub-avain (ei näy): " token; echo
  [ -z "$token" ] && continue
  info="$(curl -s -H "Authorization: Bearer $token" -H "Accept: application/vnd.github+json" "https://api.github.com/repos/$REPO")"
  if printf '%s' "$info" | grep -q '"push": *true'; then echo "  ✓ Avain toimii ja sillä on kirjoitusoikeus repoon $REPO"; break; fi
  echo "  ✗ Avaimella ei ole kirjoitusoikeutta repoon $REPO (tarkista Repository access ja Contents: Read and write)."
done

# 3) Vercel env + deploy
echo
echo "3/3 Tallennetaan asetukset Verceliin…"
secret="$(openssl rand -hex 32)"
set_env() {
  vercel env rm "$1" production --yes ${SC[@]+"${SC[@]}"} >/dev/null 2>&1 || true
  printf '%s' "$2" | vercel env add "$1" production ${SC[@]+"${SC[@]}"} >/dev/null 2>&1
  echo "  ✓ $1"
}
set_env CMS_USERS "$users"
set_env CMS_SESSION_SECRET "$secret"
set_env CMS_GITHUB_TOKEN "$token"
set_env CMS_GITHUB_REPO "$REPO"
set_env CMS_GITHUB_BRANCH "$BRANCH"
unset token secret users

echo
echo "Julkaistaan, jotta asetukset tulevat voimaan…"
vercel --prod --yes ${SC[@]+"${SC[@]}"} >/dev/null 2>&1 && echo "  ✓ Julkaistu"
echo
echo "Valmis. Kirjaudu: ${URL:-<sivuston osoite>}/admin"
