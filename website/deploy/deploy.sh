#!/usr/bin/env bash
# Puts kutip.dev live: builds the package and the site, uploads the static
# pages to /var/www/kutip and the checker to /opt/kutip, restarts the checker,
# and checks both answer. Run it from anywhere:
#
#   website/deploy/deploy.sh                 build, upload, restart, check
#   SKIP_BUILD=1 website/deploy/deploy.sh    upload what's already built
#
# DEPLOY_HOST and DEPLOY_KEY override the server and the SSH key. The server's
# one-time setup is in website/README.md.
set -euo pipefail

HOST="${DEPLOY_HOST:-deploy@54.254.124.121}"
KEY="${DEPLOY_KEY:-$HOME/.ssh/id_ed25519_personal}"
SITE_URL="${SITE_URL:-https://kutip.dev}"
SSH=(ssh -i "$KEY" -o IdentitiesOnly=yes -o BatchMode=yes)
RSYNC=(rsync -rlt --chmod=D755,F644 -e "${SSH[*]}")
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$ROOT"

if [[ -z "${SKIP_BUILD:-}" ]]; then
  npm run build
  npm --prefix website run build
fi
[[ -f website/dist/client/index.html ]] || { echo "website/dist is empty: build first" >&2; exit 1; }
[[ -f dist/check.js ]] || { echo "the kutip package isn't built: npm run build" >&2; exit 1; }

# The checker: its server, the module it shares with the site, and kutip itself (no other dependencies).
BUNDLE="$(mktemp -d)"
trap 'rm -rf "$BUNDLE"' EXIT
mkdir -p "$BUNDLE/server" "$BUNDLE/src/lib" "$BUNDLE/node_modules/kutip"
cp website/server/api.mjs "$BUNDLE/server/"
cp website/src/lib/checker.mjs website/src/lib/site.mjs "$BUNDLE/src/lib/"
cp package.json "$BUNDLE/node_modules/kutip/"
cp -R dist "$BUNDLE/node_modules/kutip/dist"
echo '{ "type": "module", "private": true }' > "$BUNDLE/package.json"

# New hashed assets go up first and old ones stay a while, so a page that's
# already open can still load what it asks for; then the pages themselves.
"${RSYNC[@]}" website/dist/client/_astro/ "$HOST:/var/www/kutip/_astro/"
"${RSYNC[@]}" --delete --exclude '_astro/' website/dist/client/ "$HOST:/var/www/kutip/"
"${RSYNC[@]}" --delete "$BUNDLE/" "$HOST:/opt/kutip/"
"${SSH[@]}" "$HOST" 'sudo /usr/bin/systemctl restart kutip-checker && find /var/www/kutip/_astro -type f -mtime +14 -delete'

# Does it answer?
sleep 2
curl -fsS -o /dev/null -w "home %{http_code}\n" "$SITE_URL/"
curl -fsS -o /dev/null -w "llms.txt %{http_code}\n" "$SITE_URL/llms.txt"
curl -fsS "$SITE_URL/api/check?url=example.com" | head -c 120 && echo
echo "kutip.dev is live."
