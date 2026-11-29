#!/usr/bin/env node
// Checks the multiple-choice quizzes: one file per course, five questions matching the book's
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
const lengthRanks = [0, 0, 0, 0];

for (const file of fs.readdirSync(BOOK_QUIZ).sort()) {
  const book = JSON.parse(fs.readFileSync(path.join(BOOK_QUIZ, file), "utf8"));
  const quizPath = path.join(QUIZZES, file);
  if (!fs.existsSync(quizPath)) { missing.push(book.number); continue; }
  const quiz = JSON.parse(fs.readFileSync(quizPath, "utf8"));
  const fail = (message) => { errors++; console.log(`✗ ${file} ${message}`); };
  if (quiz.number !== book.number) fail("course number mismatch");
  if (quiz.questions?.length !== 5) { fail(`${quiz.questions?.length} questions`); continue; }
  quiz.questions.forEach((q, i) => {
    total++;
    if (q.question.trim() !== book.questions[i].question.trim()) fail(`Q${i + 1} differs from the book's question`);
    if (!q.correct || q.distractors?.length !== 3) return fail(`Q${i + 1} invalid structure`);
    if (new Set([q.correct, ...q.distractors].map((s) => s.trim())).size !== 4) fail(`Q${i + 1} duplicate choices`);
    lengthRanks[q.distractors.filter((d) => d.length > q.correct.length).length]++;
  });
}

console.log(`${total} questions checked, ${errors} error(s)`);
if (total) {
  const share = (n) => `${Math.round((100 * n) / total)} %`;
  console.log(`Correct answer by length rank (1 = longest, ideally ~25 % each): ${lengthRanks.map((n, i) => `${i + 1}: ${share(n)}`).join(", ")}`);
}
if (missing.length) console.log(`Courses without a quiz (${missing.length}): ${missing.join(", ")}`);
process.exit(errors ? 1 : 0);
