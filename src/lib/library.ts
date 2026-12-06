// Every book of the site, described by books.json, behind one model: a book is a list of parts,
// each made of lessons. Every book uses the same words: lessons are "cours", parts are "chapitres"
// numbered in roman numerals.
// The 360 book keeps its historical URLs (/<part>/, /cours/<slug>/) and progress keys ("12");
// other books live under their path (/java/<slug>/) and use book-scoped keys ("java:12").
import config from "../../books.json";
import library from "../data/library.json";
import publication from "../data/publication.json";
import { PARTS, courseUrl, partUrl, quizUrl } from "./book";

export type BookConfig = {
  id: string;
  layout: "legacy" | "book";
  title: string;
  path: string;
  description: string;
  introduction?: string;
  prerequisite?: string | null;
  parts?: string[];
  next: string | null;
};

export type Lesson = {
  book: string;
  /** Progress key: "12" in the 360 book, "java:12" elsewhere. */
  key: string;
  number: number;
  slug: string;
  title: string;
  goal: string;
  publishedAt: string;
  url: string;
  quizUrl: string;
  partName: string;
  partUrl: string;
};

export type BookPart = {
  /** Roman numeral shown as "Chapitre IV". */
  number: string;
  name: string;
  slug: string;
  url: string;
  introduction?: string;
  lessons: Lesson[];
};
export type Book = BookConfig & {
  publishedAt: string;
  parts: BookPart[];
  lessons: Lesson[];
};

const LEGACY_BOOK = "360";
const ROMAN: [number, string][] = [[1000, "M"], [900, "CM"], [500, "D"], [400, "CD"], [100, "C"], [90, "XC"], [50, "L"], [40, "XL"], [10, "X"], [9, "IX"], [5, "V"], [4, "IV"], [1, "I"]];
const toRoman = (n: number) => ROMAN.reduce((out, [value, digits]) => { while (n >= value) { out += digits; n -= value; } return out; }, "");
type LibraryBook = { id: string; publishedAt: string; parts: { name: string; slug: string; chapters: { number: number; slug: string; title: string; goal: string; publishedAt: string }[] }[] };

function buildBook(c: BookConfig): Book {
  if (c.layout === "legacy") {
    const parts: BookPart[] = PARTS.map((p) => ({
      number: p.number,
      name: p.name,
      slug: p.slug,
      url: partUrl(p),
      introduction: p.introduction,
      lessons: p.courses.map((course) => ({
        book: c.id,
        key: String(course.number),
        number: course.number,
        slug: course.slug,
        title: course.title,
        goal: course.goal,
        publishedAt: course.publishedAt,
        url: courseUrl(course),
        quizUrl: quizUrl(course),
        partName: `${p.number} · ${p.name}`,
        partUrl: partUrl(p),
      })),
    }));
    return { ...c, publishedAt: publication.launch, parts, lessons: parts.flatMap((p) => p.lessons) };
  }
  if (c.path !== `/${c.id}/`) throw new Error(`books.json: the path of "${c.id}" must be /${c.id}/`);
  const data = (library as LibraryBook[]).find((b) => b.id === c.id);
  if (!data) throw new Error(`Book "${c.id}" is missing from src/data/library.json: run npm run import`);
  const parts: BookPart[] = data.parts.map((p, i) => ({
    number: toRoman(i + 1),
    name: p.name,
    slug: p.slug,
    url: `${c.path}${p.slug}/`,
    lessons: p.chapters.map((ch) => ({
      book: c.id,
      key: `${c.id}:${ch.number}`,
      number: ch.number,
      slug: ch.slug,
      title: ch.title,
      goal: ch.goal,
      publishedAt: ch.publishedAt,
      url: `${c.path}${ch.slug}/`,
      quizUrl: `${c.path}${ch.slug}/quiz/`,
      partName: `${toRoman(i + 1)} · ${p.name}`,
      partUrl: `${c.path}${p.slug}/`,
    })),
  }));
  return { ...c, publishedAt: data.publishedAt, parts, lessons: parts.flatMap((p) => p.lessons) };
}

export const BOOKS: Book[] = (config.books as BookConfig[]).map(buildBook);
export const OTHER_BOOKS = BOOKS.filter((b) => b.layout === "book");
export const bookById = (id: string) => BOOKS.find((b) => b.id === id)!;
export const LEGACY = bookById(LEGACY_BOOK);

/** Lightweight index embedded in pages for the client-side progress script. */
export const courseIndex = (book: Book) =>
  book.lessons.map((l) => ({ k: l.key, n: l.number, t: l.title, u: l.url }));

/** Lesson count: "125 cours". */
export const lessonCount = (book: Book) => `${book.lessons.length} cours`;

const NEW_FOR_DAYS = 60;
const isRecent = (date: string) => (Date.now() - new Date(date).getTime()) / 86_400_000 <= NEW_FOR_DAYS;
/** A book published after the site launch, less than 60 days ago (at build time). */
export const isNewBook = (book: Book) => book.publishedAt > publication.launch && isRecent(book.publishedAt);
/** A lesson added to its book after the book's own publication, less than 60 days ago. */
export const isNewLesson = (book: Book, lesson: Lesson) => lesson.publishedAt > book.publishedAt && isRecent(lesson.publishedAt);
