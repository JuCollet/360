# 360°

Website of the book 360°: 125 sessions covering the whole field of IT, each one validated by a
multiple-choice quiz. Live at https://360.julco.dev. The site content is in French; the code is in
English.

- `src/`: static Astro site (book content imported from `livre-360` with `npm run import`)
- `src/data/quizzes/`: multiple-choice quizzes, one file per course (rules in `docs/quizzes.md`)
- `api/`: Node API (Google sign-in, progress stored in PostgreSQL)
- `docs/deployment.md`: deployment to the homelab (ArgoCD) and local development
