# 360°

Website of the 360° collection: "Le tour de l'IT" (125 sessions covering the whole field of IT),
"Apprendre Java" and "Apprendre Spring Boot", each lesson validated by a multiple-choice quiz. Live at
https://360.julco.dev. The site content is in French; the code is in English.

- `books.json`: the list of books (title, path, Notion source, parts, next book). Adding a book is one
  entry here, then an export and an import (see below).
- `src/`: static Astro site (book content imported from `livre-360` with `npm run import`)
- `src/data/slugs.json`: the English URL slugs of every chapter and lesson, by book. Addresses are
  `/<book>/<chapter>/<NNN-lesson>/` (`/it/network/001-osi-and-tcp-ip-models/`), `…/quiz/` for the quiz and
  `/<book>/glossary/`. A new lesson needs its slug here before `npm run import`; the former French
  addresses are redirected (see `docs/deployment.md`).
- `src/data/quizzes/`: multiple-choice quizzes, one file per lesson (rules in `docs/quizzes.md`)
- `api/`: Node API (Google sign-in, progress stored in PostgreSQL)
- `docs/deployment.md`: deployment to the homelab (ArgoCD) and local development
