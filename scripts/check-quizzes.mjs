#!/usr/bin/env node
// Checks the multiple-choice quizzes: one file per lesson (src/data/quizzes/NNN.json for the 360
// book, src/data/quizzes/<book>/NN.json for the other books), five questions matching the book's
// questions, four distinct choices, and how often the correct answer is the longest choice
// (a length bias lets readers guess without knowing the answer).
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const QUIZZES = path.join(ROOT, "src/data/quizzes");
const BOOK_QUIZ = path.join(ROOT, "src/data/book-quiz");

let errors = 0;
let total = 0;
const missing = [];
const lengthRanks = {};

// Relative paths of every book quiz: "001.json" for the 360 book, "java/01.json" for the others.
const files = fs.readdirSync(BOOK_QUIZ, { recursive: true }).filter((f) => f.endsWith(".json")).sort();

for (const file of files) {
  const book = JSON.parse(fs.readFileSync(path.join(BOOK_QUIZ, file), "utf8"));
  const quizPath = path.join(QUIZZES, file);
  if (!fs.existsSync(quizPath)) { missing.push(file.replace(/\.json$/, "")); continue; }
  const quiz = JSON.parse(fs.readFileSync(quizPath, "utf8"));
  const fail = (message) => { errors++; console.log(`✗ ${file} ${message}`); };
  if (quiz.number !== book.number) fail("course number mismatch");
  if (quiz.questions?.length !== 5) { fail(`${quiz.questions?.length} questions`); continue; }
  const bookId = file.includes(path.sep) ? file.split(path.sep)[0] : "360";
  const ranks = (lengthRanks[bookId] ??= [0, 0, 0, 0]);
  quiz.questions.forEach((q, i) => {
    total++;
    if (q.question.trim() !== book.questions[i].question.trim()) fail(`Q${i + 1} differs from the book's question`);
    if (!q.correct || q.distractors?.length !== 3) return fail(`Q${i + 1} invalid structure`);
    if (new Set([q.correct, ...q.distractors].map((s) => s.trim())).size !== 4) fail(`Q${i + 1} duplicate choices`);
    ranks[q.distractors.filter((d) => d.length > q.correct.length).length]++;
  });
}

console.log(`${total} questions checked, ${errors} error(s)`);
console.log("Correct answer by length rank (1 = longest, ideally ~25 % each):");
for (const [bookId, ranks] of Object.entries(lengthRanks)) {
  const n = ranks.reduce((a, b) => a + b, 0);
  console.log(`  ${bookId}: ${ranks.map((r, i) => `${i + 1}: ${Math.round((100 * r) / n)} %`).join(", ")}`);
}
if (missing.length) console.log(`Lessons without a quiz (${missing.length}): ${missing.join(", ")}`);
process.exit(errors ? 1 : 0);
