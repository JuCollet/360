#!/usr/bin/env bash
# Writes the two SealedSecrets of the "360" namespace into ../homelab-deploy/prod/360/, sealed
# offline with the controller's public certificate (homelab-deploy/pub-cert.pem).
# Values are typed without echo and never written anywhere in clear text.
set -euo pipefail

HOMELAB="${HOMELAB:-$(cd "$(dirname "$0")/../../homelab-deploy" && pwd)}"
CERT="$HOMELAB/pub-cert.pem"
OUT="$HOMELAB/prod/360"
test -f "$CERT" || { echo "Certificate not found: $CERT" >&2; exit 1; }

ask() { # ask <label> <variable>
  local value
  read -r -s -p "$1: " value
  echo
  [ -n "$value" ] || { echo "Empty value, aborting." >&2; exit 1; }
  printf -v "$2" '%s' "$value"
}

echo "Google OAuth client for 360.julco.dev"
ask "GOOGLE_CLIENT_ID" GOOGLE_CLIENT_ID
ask "GOOGLE_CLIENT_SECRET" GOOGLE_CLIENT_SECRET
SESSION_SECRET="$(openssl rand -base64 48)"

kubectl create secret generic api-secrets -n 360 --dry-run=client -o yaml \
  --from-literal=GOOGLE_CLIENT_ID="$GOOGLE_CLIENT_ID" \
  --from-literal=GOOGLE_CLIENT_SECRET="$GOOGLE_CLIENT_SECRET" \
  --from-literal=SESSION_SECRET="$SESSION_SECRET" \
| kubeseal --cert "$CERT" --format yaml > "$OUT/api-secrets-sealed.yaml"
unset GOOGLE_CLIENT_ID GOOGLE_CLIENT_SECRET SESSION_SECRET
echo "✓ $OUT/api-secrets-sealed.yaml"

echo
echo "Backblaze B2 application key with access to the 360-db bucket"
ask "B2 keyID" B2_KEY_ID
ask "B2 applicationKey" B2_APPLICATION_KEY

kubectl create secret generic b2-credentials -n 360 --dry-run=client -o yaml \
  --from-literal=ACCESS_KEY_ID="$B2_KEY_ID" \
  --from-literal=ACCESS_SECRET_KEY="$B2_APPLICATION_KEY" \
| kubeseal --cert "$CERT" --format yaml > "$OUT/b2-credentials-sealed.yaml"
unset B2_KEY_ID B2_APPLICATION_KEY
echo "✓ $OUT/b2-credentials-sealed.yaml"
