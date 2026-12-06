# Deployment to 360.julco.dev

Architecture: a static Astro site served by nginx (`web`), a small Node API (`api`) behind `/api`,
and a CloudNativePG PostgreSQL cluster (`db`) backed up to Backblaze B2. Everything lives in the
`360` namespace, described in `homelab-deploy/prod/360` and deployed by ArgoCD
(`homelab-deploy/argocd/360.yaml`). On `main`, CI (`.github/workflows/ci.yml`) builds both images,
then points the manifests at the new SHA, like for kitchen.

## One-time setup (already done)

1. **Google OAuth client** (type "Web application"):
   - Authorized JavaScript origins: `https://360.julco.dev`, `http://localhost:4321`
   - Redirect URIs: `https://360.julco.dev/api/auth/callback`, `http://localhost:4321/api/auth/callback`
   - Consent screen published in production, scopes `openid`, `email`, `profile` only.
2. **Sealed secrets** for the `360` namespace: run `scripts/seal-secrets.sh`, which asks for the
   Google client ID and secret and a B2 application key (hidden input), generates the session key,
   and writes `api-secrets-sealed.yaml` and `b2-credentials-sealed.yaml` in `homelab-deploy/prod/360/`.
   A SealedSecret is bound to its namespace: re-run the script if the namespace changes.
3. **Backups**: B2 bucket `360-db` (private, server-side encryption), 30-day retention.
4. **Cloudflare tunnel**: public hostname `360.julco.dev` → `HTTP` `traefik.kube-system.svc.cluster.local:80`.
5. **GitHub**: repository `JuCollet/360`, secret `HOMELAB_DEPLOY_KEY` (dedicated "360-ci" deploy
   key with write access to `homelab-deploy`; deploy keys bypass the pull request rule on `main`).

## Local development

```bash
docker compose up -d          # PostgreSQL on 127.0.0.1:5433
cp api/.env.example api/.env  # AUTH_DEV=1: fake sign-in at /api/auth/dev?email=…
npm --prefix api run dev      # API on :8787
npm run dev                   # site on :4321, /api is proxied to the API
```

## Addresses and redirects

Every book has the same addresses, built from `src/data/slugs.json` (`src/lib/slugs.mjs`,
`src/lib/library.ts`): `/<book>/<chapter>/` for a chapter, `/<book>/<chapter>/<NNN-lesson>/` for a
lesson (3 digits in `/it/`, 2 in `/java/` and `/spring-boot/`), `…/quiz/` for its quiz and
`/<book>/glossary/` for the glossary. The Markdown files keep their French names; they are matched to
the lessons by number. Progress keys ("12", "java:12") do not depend on addresses.

`npm run build` also runs `scripts/legacy-redirects.mjs`, which writes `legacy-redirects.conf` (not
committed): a `map` of every former French address (`/reseau/`, `/cours/<slug>/`, `/glossaire/`,
`/java/<slug>/`…, with and without the trailing slash) to its English address. nginx includes it
(`nginx.conf`, `Dockerfile`) and answers with a 301 and a relative `Location`. The script fails if a
destination is missing from `dist/`. `/360` and `/springboot` keep their own redirects.

## Updating the book content

```bash
python3 ../livre-360/outils/export_notion.py --livre tous   # run from ../livre-360
npm run import       # reads ../livre-360 (or BOOK_DIR): lessons, parts, glossaries of every book
npm run quiz:check   # checks that every lesson has its quiz (docs/quizzes.md)
```

The import stops, listing what to add, when a new part or lesson has no English slug in
`src/data/slugs.json`: add it there (lowercase words joined by hyphens, no number prefix) and run it again.

A course or part missing from `src/data/publication.json` is added with today's date and shows a
"Nouveau" badge for 60 days. A new course without a quiz shows "quiz bientôt disponible" and
`quiz:check` lists it.
