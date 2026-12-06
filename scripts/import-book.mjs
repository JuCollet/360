#!/usr/bin/env node
// Imports the books listed in books.json from the book project (../livre-360 by default, or BOOK_DIR).
//
// The 360 book (layout "legacy") keeps its historical outputs:
//   src/content/courses/NNN-slug.md   course text without its quiz, key takeaways as an <aside>
//   src/data/parts.json               book parts with their courses
//   src/data/book-quiz/NNN.json       the book's open questions and written answers (source of the quizzes)
//   src/data/glossary.json            global glossary
// Other books (layout "book", exported to livre-360/livres/<id>/ by outils/export_notion.py --livre <id>):
//   src/content/chapters/<id>/NN-slug.md   same course format
//   src/data/book-quiz/<id>/NN.json        open questions and written answers
//   src/data/glossaries/<id>.json          the book glossary, duplicates merged, sorted
//   src/data/library.json                  parts and chapters of every such book
// And for all books: src/data/publication.json, first-publication dates ("New" badges).
// English URL slugs live in src/data/slugs.json and are never generated: a new part or lesson
// needs its entry there, and the import stops (listing what to add) until it has one.
// Multiple-choice quizzes (src/data/quizzes/) are never touched by this script.
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const BOOK = path.resolve(process.env.BOOK_DIR ?? path.join(ROOT, "../livre-360"));

const readBook = (p) => fs.readFileSync(path.join(BOOK, p), "utf8");
const write = (p, content) => {
  const target = path.join(ROOT, p);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, typeof content === "string" ? content : JSON.stringify(content, null, 2) + "\n");
};
const slugify = (s) =>
  s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase()
    .replace(/&/g, " et ").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const slugs = JSON.parse(fs.readFileSync(path.join(ROOT, "src/data/slugs.json"), "utf8")).books;
/** Stops the import when a part or a lesson has no English slug in src/data/slugs.json. */
function requireSlugs(bookId, partSlugs, lessonNumbers) {
  const known = slugs[bookId] ?? { parts: {}, lessons: {} };
  const missing = [
    ...partSlugs.filter((s) => !known.parts[s]).map((s) => `books.${bookId}.parts: "${s}"`),
    ...lessonNumbers.filter((n) => !known.lessons[String(n)]).map((n) => `books.${bookId}.lessons: "${n}"`),
  ];
  if (missing.length) {
    console.error(`src/data/slugs.json lacks an English slug for:\n  ${missing.join("\n  ")}\nAdd them (lowercase words joined by hyphens, no number prefix), then run the import again.`);
    process.exit(1);
  }
}
const pad = (n, width = 3) => String(n).padStart(width, "0");
const yaml = (s) => JSON.stringify(s); // JSON is a valid subset of YAML
const books = JSON.parse(fs.readFileSync(path.join(ROOT, "books.json"), "utf8")).books;

function parseFrontMatter(text, file) {
  const m = text.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
  if (!m) throw new Error(`Missing front matter: ${file}`);
  const meta = Object.fromEntries(
    m[1].split("\n").map((l) => { const i = l.indexOf(":"); return [l.slice(0, i).trim(), l.slice(i + 1).trim()]; }),
  );
  return { meta, body: m[2] };
}

/** Splits a chapter body into the course text (key takeaways as an <aside>) and its quiz. */
function splitChapter(body, file) {
  const quiz = body.match(/<section class="quiz" markdown="1">([\s\S]*?)<\/section>/);
  if (!quiz) throw new Error(`Missing quiz: ${file}`);
  const questions = [];
  for (const line of quiz[1].split("\n")) {
    const q = line.match(/^\d+\.\s+(.*)$/);
    const a = line.match(/^\s+>\s?(.*)$/);
    if (q) questions.push({ question: q[1].trim(), answer: "" });
    else if (a && questions.length) {
      const last = questions.at(-1);
      last.answer = (last.answer ? last.answer + " " : "") + a[1].trim();
    }
  }
  if (questions.length !== 5) throw new Error(`${file}: ${questions.length} questions`);
  const text = body.replace(quiz[0], "")
    .replace(/<p class="retenir" markdown="1">([\s\S]*?)<\/p>/, (_, t) =>
      `<aside class="key-takeaways">\n\n${t.replace(/^\*\*À retenir\.\*\*\s*/, "").trim()}\n\n</aside>`);
  return { text, questions };
}

// The book repository keeps its own (French) schema: livre.json, chapitres/, glossaire.txt.
const book = JSON.parse(readBook("livre.json"));

// Courses
fs.rmSync(path.join(ROOT, "src/content/courses"), { recursive: true, force: true });
const courses = [];
for (const file of fs.readdirSync(path.join(BOOK, "chapitres")).filter((f) => f.endsWith(".md")).sort()) {
  const { meta, body } = parseFrontMatter(readBook(path.join("chapitres", file)), file);
  const number = Number(meta.numero);
  const part = book.parties.find((p) => number >= p.premier && number <= p.dernier);
  const { text: courseText, questions } = splitChapter(body, file);

  const slug = file.replace(/\.md$/, "");
  write(`src/content/courses/${slug}.md`,
    `---\nnumber: ${number}\ntitle: ${yaml(meta.titre)}\ngoal: ${yaml(meta.objectif)}\npart: ${yaml(part.numero)}\n---\n${courseText.trimEnd()}\n`);
  write(`src/data/book-quiz/${pad(number)}.json`, { number, title: meta.titre, questions });
  courses.push({ number, slug, title: meta.titre, goal: meta.objectif, part: part.numero });
}

// Publication registry: the date each part and course first appeared on the site.
// Everything present at the first import gets the launch date (never "new"); a part or course
// missing from the registry gets today's date and is shown as "New".
const LAUNCH = "2026-12-01";
const registryPath = path.join(ROOT, "src/data/publication.json");
const firstImport = !fs.existsSync(registryPath);
const registry = firstImport ? { launch: LAUNCH, parts: {}, courses: {} } : JSON.parse(fs.readFileSync(registryPath, "utf8"));
registry.books ??= {};
const today = new Date().toISOString().slice(0, 10);
const dateFor = (table, key) => (registry[table][key] ??= firstImport ? registry.launch : today);
for (const p of book.parties) dateFor("parts", p.numero);
for (const c of courses) dateFor("courses", String(c.number));

// Parts
requireSlugs("360", book.parties.map((p) => slugify(p.nom)), courses.map((c) => c.number));
write("src/data/parts.json", book.parties.map((p) => ({
  number: p.numero,
  name: p.nom,
  slug: slugify(p.nom),
  introduction: p.presentation,
  publishedAt: registry.parts[p.numero],
  courses: courses
    .filter((c) => c.part === p.numero)
    .map(({ part, ...c }) => ({ ...c, publishedAt: registry.courses[String(c.number)] })),
})));

// Glossary, one "Term :: Definition :: courses" entry per line
const glossary = readBook("glossaire.txt").split("\n")
  .filter((l) => l.includes("::") && !l.startsWith("#"))
  .map((l) => {
    const [term, definition, refs] = l.split("::").map((s) => s.trim());
    return { term, definition, courses: refs ? refs.split(",").map(Number) : [] };
  });
write("src/data/glossary.json", glossary);

console.log(`360: ${courses.length} courses, ${book.parties.length} parts and ${glossary.length} glossary terms from ${BOOK}`);

// Other books ---------------------------------------------------------------------------------
const collator = new Intl.Collator("fr", { sensitivity: "base" });
const library = [];
fs.rmSync(path.join(ROOT, "src/content/chapters"), { recursive: true, force: true });
for (const config of books.filter((b) => b.layout === "book")) {
  const dir = path.join("livres", config.id);
  const files = fs.readdirSync(path.join(BOOK, dir, "chapitres")).filter((f) => f.endsWith(".md")).sort();
  const entry = (registry.books[config.id] ??= { launch: today, chapters: {} });
  fs.rmSync(path.join(ROOT, "src/data/book-quiz", config.id), { recursive: true, force: true });
  const chapters = [];
  const terms = new Map();
  for (const file of files) {
    const { meta, body } = parseFrontMatter(readBook(path.join(dir, "chapitres", file)), file);
    const number = Number(meta.numero);
    if (!config.parts.includes(meta.partie)) throw new Error(`${config.id}/${file}: unknown part "${meta.partie}"`);
    const { text, questions } = splitChapter(body, file);
    const slug = file.replace(/\.md$/, "");
    write(`src/content/chapters/${config.id}/${slug}.md`,
      `---\nbook: ${yaml(config.id)}\nnumber: ${number}\ntitle: ${yaml(meta.titre)}\ngoal: ${yaml(meta.objectif)}\npart: ${yaml(meta.partie)}\n---\n${text.trimEnd()}\n`);
    write(`src/data/book-quiz/${config.id}/${pad(number, 2)}.json`, { number, title: meta.titre, questions });
    entry.chapters[String(number)] ??= entry.launch;
    chapters.push({ number, slug, title: meta.titre, goal: meta.objectif, part: meta.partie, publishedAt: entry.chapters[String(number)] });

    // Glossary: "Term :: Definition." per line; duplicates (same term, case and accents ignored) merged
    for (const line of readBook(path.join(dir, "glossaires", `${pad(number, 2)}.txt`)).split("\n")) {
      if (!line.includes("::")) continue;
      const [term, definition] = line.split("::").map((x) => x.trim());
      const key = term.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
      const known = terms.get(key);
      if (known) known.chapters.includes(number) || known.chapters.push(number);
      else terms.set(key, { term, definition, chapters: [number] });
    }
  }
  const numbers = chapters.map((c) => c.number);
  if (numbers.some((n, i) => n !== i + 1)) throw new Error(`${config.id}: chapter numbers are not 1..${numbers.length}`);
  requireSlugs(config.id, config.parts.map(slugify), numbers);
  write(`src/data/glossaries/${config.id}.json`, [...terms.values()].sort((a, b) => collator.compare(a.term, b.term)));
  library.push({
    id: config.id,
    publishedAt: entry.launch,
    parts: config.parts.map((name) => ({
      name,
      slug: slugify(name),
      chapters: chapters.filter((c) => c.part === name).map(({ part, ...c }) => c),
    })),
  });
  console.log(`${config.id}: ${chapters.length} chapters, ${config.parts.length} parts and ${terms.size} glossary terms`);
}
write("src/data/library.json", library);
write("src/data/publication.json", registry);
