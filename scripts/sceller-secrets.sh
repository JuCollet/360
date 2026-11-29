#!/usr/bin/env bash
# Produit les deux SealedSecret du namespace 360 dans ../homelab-deploy/prod/360/,
# scellés hors ligne avec le certificat public du contrôleur (homelab-deploy/pub-cert.pem).
# Les valeurs sont saisies au clavier sans écho et ne sont écrites nulle part en clair.
set -euo pipefail

HOMELAB="${HOMELAB:-$(cd "$(dirname "$0")/../../homelab-deploy" && pwd)}"
CERT="$HOMELAB/pub-cert.pem"
SORTIE="$HOMELAB/prod/360"
test -f "$CERT" || { echo "Certificat introuvable : $CERT" >&2; exit 1; }

demander() { # demander <libellé> <variable>
  local valeur
  read -r -s -p "$1 : " valeur
  echo
  [ -n "$valeur" ] || { echo "Valeur vide, abandon." >&2; exit 1; }
  printf -v "$2" '%s' "$valeur"
}

echo "Client OAuth Google de 360.julco.dev"
demander "GOOGLE_CLIENT_ID" GOOGLE_CLIENT_ID
demander "GOOGLE_CLIENT_SECRET" GOOGLE_CLIENT_SECRET
SESSION_SECRET="$(openssl rand -base64 48)"

kubectl create secret generic api-secrets -n 360 --dry-run=client -o yaml \
  --from-literal=GOOGLE_CLIENT_ID="$GOOGLE_CLIENT_ID" \
  --from-literal=GOOGLE_CLIENT_SECRET="$GOOGLE_CLIENT_SECRET" \
  --from-literal=SESSION_SECRET="$SESSION_SECRET" \
| kubeseal --cert "$CERT" --format yaml > "$SORTIE/api-secrets-sealed.yaml"
unset GOOGLE_CLIENT_ID GOOGLE_CLIENT_SECRET SESSION_SECRET
echo "✓ $SORTIE/api-secrets-sealed.yaml"

echo
echo "Clé d'application Backblaze B2 ayant accès au bucket 360-db"
demander "B2 keyID" B2_ID
demander "B2 applicationKey" B2_CLE

kubectl create secret generic b2-credentials -n 360 --dry-run=client -o yaml \
  --from-literal=ACCESS_KEY_ID="$B2_ID" \
  --from-literal=ACCESS_SECRET_KEY="$B2_CLE" \
| kubeseal --cert "$CERT" --format yaml > "$SORTIE/b2-credentials-sealed.yaml"
unset B2_ID B2_CLE
echo "✓ $SORTIE/b2-credentials-sealed.yaml"
