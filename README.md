# 360°

Website of the 360° collection: "Le tour de l'IT" (125 sessions covering the whole field of IT),
"Apprendre Java" and "Apprendre Spring Boot", each lesson validated by a multiple-choice quiz. Live at
https://360.julco.dev. The site content is in French; the code is in English.

- `books.json`: the list of books (title, path, Notion source, parts, next book). Adding a book is one
  entry here, then an export and an import (see below).
- `src/`: static Astro site (book content imported from `livre-360` with `npm run import`)
- `src/data/quizzes/`: multiple-choice quizzes, one file per lesson (rules in `docs/quizzes.md`)
- `api/`: Node API (Google sign-in, progress stored in PostgreSQL)
- `docs/deployment.md`: deployment to the homelab (ArgoCD) and local development
