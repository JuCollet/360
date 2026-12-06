// Every book of the site, described by books.json, behind one model: a book is a list of parts,
// each made of lessons. Every book uses the same words: lessons are "cours", parts are "chapitres"
// numbered in roman numerals.
// Every book has the same URLs, built from the English slugs of src/data/slugs.json:
// <book path><part>/ for a part, <book path><part>/<NNN-lesson>/ for a lesson (+ quiz/),
// <book path>glossary/ for the glossary.
// The 360 book keeps its progress keys ("12"); other books use book-scoped keys ("java:12").
import config from "../../books.json";
import library from "../data/library.json";
import publication from "../data/publication.json";
import slugs from "../data/slugs.json";
import { PARTS } from "./book";
import { slugTools } from "./slugs.mjs";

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

const { partSlug, lessonSegment } = slugTools(slugs);

export type Lesson = {
  book: string;
  /** Progress key: "12" in the 360 book, "java:12" elsewhere. */
  key: string;
  number: number;
  /** URL segment, numbered prefix included: "001-osi-and-tcp-ip-models". */
  slug: string;
  /** French slug of the Markdown file and of the former URLs (redirected). */
  legacySlug: string;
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
  /** English URL slug of the chapter. */
  slug: string;
  /** French slug of the former URLs (redirected). */
  legacySlug: string;
  url: string;
  introduction?: string;
  lessons: Lesson[];
};
export type Book = BookConfig & {
  /** First path segment of the book: "it", "java"… */
  segment: string;
  glossaryUrl: string;
  publishedAt: string;
  parts: BookPart[];
  lessons: Lesson[];
};

const LEGACY_BOOK = "360";
const ROMAN: [number, string][] = [[1000, "M"], [900, "CM"], [500, "D"], [400, "CD"], [100, "C"], [90, "XC"], [50, "L"], [40, "XL"], [10, "X"], [9, "IX"], [5, "V"], [4, "IV"], [1, "I"]];
const toRoman = (n: number) => ROMAN.reduce((out, [value, digits]) => { while (n >= value) { out += digits; n -= value; } return out; }, "");
type LibraryBook = { id: string; publishedAt: string; parts: { name: string; slug: string; chapters: { number: number; slug: string; title: string; goal: string; publishedAt: string }[] }[] };

type RawPart = {
  name: string;
  slug: string;
  introduction?: string;
  lessons: { number: number; slug: string; title: string; goal: string; publishedAt: string }[];
};

/** The same model for every book, whatever the shape of its source data. */
function assemble(c: BookConfig, publishedAt: string, raw: RawPart[], partLabel: (i: number) => string, key: (n: number) => string): Book {
  const parts: BookPart[] = raw.map((p, i) => {
    const slug = partSlug(c.id, p.slug);
    const url = `${c.path}${slug}/`;
    return {
      number: partLabel(i),
      name: p.name,
      slug,
      legacySlug: p.slug,
      url,
      introduction: p.introduction,
      lessons: p.lessons.map((l) => {
        const segment = lessonSegment(c.id, l.number, l.title);
        return {
          book: c.id,
          key: key(l.number),
          number: l.number,
          slug: segment,
          legacySlug: l.slug,
          title: l.title,
          goal: l.goal,
          publishedAt: l.publishedAt,
          url: `${url}${segment}/`,
          quizUrl: `${url}${segment}/quiz/`,
          partName: `${partLabel(i)} · ${p.name}`,
          partUrl: url,
        };
      }),
    };
  });
  const names = parts.flatMap((p) => p.lessons.map((l) => l.slug.replace(/^\d+-/, "")));
  if (new Set(names).size !== names.length) throw new Error(`src/data/slugs.json: two lessons of "${c.id}" share a slug`);
  return { ...c, segment: c.path.replaceAll("/", ""), glossaryUrl: `${c.path}glossary/`, publishedAt, parts, lessons: parts.flatMap((p) => p.lessons) };
}

function buildBook(c: BookConfig): Book {
  if (c.layout === "legacy") {
    return assemble(c, publication.launch, PARTS.map((p) => ({
      name: p.name,
      slug: p.slug,
      introduction: p.introduction,
      lessons: p.courses,
    })), (i) => PARTS[i].number, (n) => String(n));
  }
  if (c.path !== `/${c.id}/`) throw new Error(`books.json: the path of "${c.id}" must be /${c.id}/`);
  const data = (library as LibraryBook[]).find((b) => b.id === c.id);
  if (!data) throw new Error(`Book "${c.id}" is missing from src/data/library.json: run npm run import`);
  return assemble(c, data.publishedAt, data.parts.map((p) => ({ name: p.name, slug: p.slug, lessons: p.chapters })),
    (i) => toRoman(i + 1), (n) => `${c.id}:${n}`);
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
