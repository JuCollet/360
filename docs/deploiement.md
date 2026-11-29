# Mise en ligne sur 360.julco.dev

Architecture : un site statique Astro servi par nginx (`360-web`), une petite API Node (`360-api`)
derrière `/api`, et une base PostgreSQL CloudNativePG (`db`) sauvegardée sur B2. Le tout est
décrit dans `homelab-deploy/prod/360` et déployé par ArgoCD (`homelab-deploy/argocd/360.yaml`).
La CI (`.github/workflows/ci.yml`) construit les deux images sur `main`, puis pointe les manifests
sur le nouveau SHA, comme pour kitchen.

## Étapes à faire une fois (à la main)

1. **Client OAuth Google** — Google Cloud Console, *API et services › Identifiants* (le projet de
   kitchen convient) : créer un « ID client OAuth », type *Application Web*.
   - Origines JavaScript : `https://360.julco.dev`, `http://localhost:4321`
   - URI de redirection : `https://360.julco.dev/api/auth/callback`, `http://localhost:4321/api/auth/callback`
   - Écran de consentement publié en production (tout compte Google peut se connecter), portées
     `openid`, `email`, `profile` uniquement.

2. **Secret de l'API**, scellé pour le namespace `360` :

   ```bash
   kubectl create secret generic api-secrets -n 360 --dry-run=client -o yaml \
     --from-literal=GOOGLE_CLIENT_ID=… \
     --from-literal=GOOGLE_CLIENT_SECRET=… \
     --from-literal=SESSION_SECRET="$(openssl rand -base64 48)" \
   | kubeseal --format yaml > ../homelab-deploy/prod/360/api-secrets-sealed.yaml
   ```

3. **Sauvegardes B2** — créer le bucket `360-db` (ou changer `destinationPath` dans `db.yaml`),
   puis sceller les identifiants pour ce namespace (un SealedSecret est lié à son namespace, celui de
   kitchen ne peut pas être réutilisé) :

   ```bash
   kubectl create secret generic b2-credentials -n 360 --dry-run=client -o yaml \
     --from-literal=ACCESS_KEY_ID=… --from-literal=ACCESS_SECRET_KEY=… \
   | kubeseal --format yaml > ../homelab-deploy/prod/360/b2-credentials-sealed.yaml
   ```

4. **Tunnel Cloudflare** — ajouter le nom d'hôte public `360.julco.dev` vers Traefik, comme
   `kitchen.julco.dev`.

5. **Dépôt GitHub** `JuCollet/360` : pousser ce projet, et ajouter le secret
   `HOMELAB_DEPLOY_KEY` (une clé de déploiement « 360-ci » avec écriture sur `homelab-deploy`, déjà en place).

6. **Activer** : commiter `prod/360/` et `argocd/360.yaml` dans `homelab-deploy`. Les
   manifests pointent sur un SHA factice (`000…`) jusqu'au premier passage de la CI sur `main`.

## Développement local

```bash
docker compose up -d          # PostgreSQL sur 127.0.0.1:5433
cp api/.env.example api/.env  # AUTH_DEV=1 : connexion factice via /api/auth/dev?email=…
npm --prefix api run dev      # API sur :8787
npm run dev                   # site sur :4321, /api est relayé vers l'API
```

## Mettre à jour le contenu du livre

```bash
npm run import          # relit ../livre-360 (ou LIVRE_DIR) : cours, parties, glossaire
npm run qcm:controle    # vérifie que chaque cours a son QCM (docs/qcm.md)
```

Un cours ou un chapitre absent de `src/data/publication.json` y est ajouté avec la date du jour et
porte le badge « Nouveau » pendant 60 jours. Un nouveau cours sans QCM affiche « quiz bientôt
disponible » et `qcm:controle` le signale.
