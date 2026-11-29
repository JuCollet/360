# 360°

Site du livre 360° : 125 sessions pour faire le tour de l'IT, chacune validée par un quiz à choix
multiple. Déployé sur https://360.julco.dev.

- `src/` : site statique Astro (contenu importé de `livre-360` par `npm run import`)
- `src/data/qcm/` : les QCM, un fichier par cours (règles dans `docs/qcm.md`)
- `api/` : API Node (connexion Google, progression en base PostgreSQL)
- `docs/deploiement.md` : déploiement sur le homelab (ArgoCD) et développement local
