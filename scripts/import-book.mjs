#!/usr/bin/env node
// Imports the book content (../livre-360 by default, or BOOK_DIR) into the site:
//   src/content/courses/NNN-slug.md   course text without its quiz, key takeaways as an <aside>
//   src/data/parts.json               book parts with their courses
//   src/data/book-quiz/NNN.json       the book's open questions and written answers (source of the quizzes)
//   src/data/glossary.json            global glossary
//   src/data/publication.json         first-publication date of each part and course ("New" badges)
// Multiple-choice quizzes (src/data/quizzes/NNN.json) are never touched by this script.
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
const pad = (n) => String(n).padStart(3, "0");

// The book repository keeps its own (French) schema: livre.json, chapitres/, glossaire.txt.
const book = JSON.parse(readBook("livre.json"));

// Courses
fs.rmSync(path.join(ROOT, "src/content/courses"), { recursive: true, force: true });
const courses = [];
for (const file of fs.readdirSync(path.join(BOOK, "chapitres")).filter((f) => f.endsWith(".md")).sort()) {
  const text = readBook(path.join("chapitres", file));
  const m = text.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
  if (!m) throw new Error(`Missing front matter: ${file}`);
  const meta = Object.fromEntries(
    m[1].split("\n").map((l) => { const i = l.indexOf(":"); return [l.slice(0, i).trim(), l.slice(i + 1).trim()]; }),
  );
  const number = Number(meta.numero);
  const part = book.parties.find((p) => number >= p.premier && number <= p.dernier);
  let body = m[2];

  // Quiz: extracted, then removed from the course text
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
  body = body.replace(quiz[0], "");

  // Key takeaways: the <p markdown="1"> becomes an <aside> whose content stays Markdown
  body = body.replace(/<p class="retenir" markdown="1">([\s\S]*?)<\/p>/, (_, t) =>
    `<aside class="key-takeaways">\n\n${t.replace(/^\*\*À retenir\.\*\*\s*/, "").trim()}\n\n</aside>`);

  const slug = file.replace(/\.md$/, "");
  const yaml = (s) => JSON.stringify(s); // JSON is a valid subset of YAML
  write(`src/content/courses/${slug}.md`,
    `---\nnumber: ${number}\ntitle: ${yaml(meta.titre)}\ngoal: ${yaml(meta.objectif)}\npart: ${yaml(part.numero)}\n---\n${body.trimEnd()}\n`);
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
const today = new Date().toISOString().slice(0, 10);
const dateFor = (table, key) => (registry[table][key] ??= firstImport ? registry.launch : today);
for (const p of book.parties) dateFor("parts", p.numero);
for (const c of courses) dateFor("courses", String(c.number));
write("src/data/publication.json", registry);

// Parts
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

console.log(`Imported ${courses.length} courses, ${book.parties.length} parts and ${glossary.length} glossary terms from ${BOOK}`);
