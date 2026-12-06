// Rehype plugin: links the glossary terms in the body of a lesson.
//
// A term is only linked in the lessons where the glossary says it appears, and only its first
// occurrence. The match ignores case and accents and needs whole words. For "0-RTT (Zero Round-Trip
// Time)" the acronym alone and the long form are accepted too. Headings, code, links, tables and
// the "À retenir" box are left alone. When two matches overlap, the longest one wins.
//
// A linked term becomes <button class="term"> carrying its definition; the page script
// (src/scripts/glossary-popup.ts) opens the popup. The definitions are plain text and are escaped
// by the HTML serializer.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { frenchTypography } from "./french-typography.mjs";
import { fold, termSlugs } from "./glossary-slug.mjs";

export const POPUP_ID = "glossary-popup";

const SKIPPED_TAGS = new Set([
  "h1", "h2", "h3", "h4", "h5", "h6", "code", "pre", "kbd", "samp", "a", "button",
  "table", "script", "style", "svg",
]);
const isSkipped = (node) =>
  SKIPPED_TAGS.has(node.tagName) ||
  (node.tagName === "aside" && [node.properties?.className ?? []].flat().includes("key-takeaways"));

// Parentheses that qualify a term instead of naming it: "Isolation (niveau d')", "Service (Kubernetes)".
const NOT_ALIASES = new Set(["en-tete", "niveau d'", "kubernetes", "reactor", "construction"]);

const escapeRegExp = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const boundary = (source) => new RegExp(`(?<![\\p{L}\\p{N}_])${source}(?![\\p{L}\\p{N}_])`, "gu");

/** The strings that stand for a term in a lesson: the term itself, then both sides of "A (B)". */
function variantsOf(term) {
  const found = [term];
  const m = term.match(/^(.+?)\s*\((.+)\)\s*$/);
  if (m) {
    found.push(m[1]);
    const alias = fold(m[2]).text;
    const oneWord = !alias.includes(" ");
    const acronym = /^\p{Lu}[\p{L}\p{N}]*\p{Lu}/u.test(m[2]) && oneWord;
    if (!NOT_ALIASES.has(alias) && (!oneWord || acronym || alias.length >= 5)) found.push(m[2]);
  }
  return [...new Set(found.map((v) => fold(v).text))].filter((v) => v.length >= 2);
}

/**
 * Reads every glossary: books.json tells where each one is (src/data/glossary.json for the legacy
 * layout, src/data/glossaries/<id>.json for the others). Returns { [bookId]: { glossaryUrl, entries } }
 * with entries = [{ term, definition, lessons, variants }].
 */
export function loadGlossaries(root) {
  const read = (path) => JSON.parse(readFileSync(fileURLToPath(new URL(path, root)), "utf8"));
  const books = {};
  for (const book of read("books.json").books) {
    const legacy = book.layout === "legacy";
    const raw = read(legacy ? "src/data/glossary.json" : `src/data/glossaries/${book.id}.json`);
    const slugs = termSlugs(raw.map((t) => t.term));
    const entries = raw.map((t, i) => ({
      term: t.term,
      slug: slugs[i],
      definition: frenchTypography(t.definition),
      lessons: new Set(legacy ? t.courses : t.chapters),
      variants: variantsOf(t.term),
    }));
    // A variant shared by two terms ("Time To Live") is ambiguous: neither keeps it.
    const owners = new Map();
    for (const e of entries) for (const v of e.variants) owners.set(v, (owners.get(v) ?? 0) + 1);
    for (const e of entries) e.variants = e.variants.filter((v) => owners.get(v) === 1);
    books[book.id] = { glossaryUrl: legacy ? "/glossaire/" : `${book.path}glossaire/`, entries };
  }
  return books;
}

/** Which book and lesson a Markdown file belongs to, from its path (and its front matter). */
function lessonOf(file) {
  const path = (file.path ?? "").replaceAll("\\", "/");
  const course = path.match(/\/src\/content\/courses\/(\d+)-[^/]*\.md$/);
  const chapter = path.match(/\/src\/content\/chapters\/([^/]+)\/(\d+)-[^/]*\.md$/);
  if (!course && !chapter) return null;
  const number = file.data?.astro?.frontmatter?.number ?? Number((course ?? chapter).at(-1));
  return { book: course ? "360" : chapter[1], number };
}

export default function rehypeGlossaryLinks(options = {}) {
  const books = options.books ?? {};
  // One regular expression per variant, built once per book.
  const compiled = new Map();
  const compile = (id) => {
    if (!compiled.has(id)) {
      compiled.set(id, books[id].entries.map((entry) => ({
        entry,
        patterns: entry.variants.map((v) => ({ re: boundary(escapeRegExp(v)), length: v.length })),
      })));
    }
    return compiled.get(id);
  };

  return (tree, file) => {
    const lesson = lessonOf(file);
    if (!lesson || !books[lesson.book]) return;
    const { glossaryUrl } = books[lesson.book];
    const candidates = compile(lesson.book).filter((c) => c.entry.lessons.has(lesson.number) && c.patterns.length);
    if (!candidates.length) return;
    const linked = new Set();

    const button = (entry, text) => ({
      type: "element",
      tagName: "button",
      properties: {
        type: "button",
        className: ["term"],
        ariaExpanded: "false",
        ariaControls: POPUP_ID,
        ariaHasPopup: "dialog",
        dataTerm: entry.term,
        dataDefinition: entry.definition,
        dataHref: `${glossaryUrl}#${entry.slug}`,
      },
      children: [{ type: "text", value: text }],
    });

    /** Splits a text node around the terms it links; returns null when nothing is linked. */
    const link = (value) => {
      const folded = fold(value);
      const matches = [];
      for (const c of candidates) {
        if (linked.has(c.entry)) continue;
        for (const { re, length } of c.patterns) {
          re.lastIndex = 0;
          for (const m of folded.text.matchAll(re)) {
            matches.push({ entry: c.entry, from: m.index, to: m.index + length, length });
          }
        }
      }
      if (!matches.length) return null;
      // The longest match wins on an overlap; then the first occurrence of each term is kept.
      matches.sort((a, b) => b.length - a.length || a.from - b.from);
      const kept = [];
      for (const m of matches) if (!kept.some((k) => m.from < k.to && k.from < m.to)) kept.push(m);
      kept.sort((a, b) => a.from - b.from);
      const pieces = [];
      let cursor = 0;
      for (const m of kept) {
        if (linked.has(m.entry)) continue;
        linked.add(m.entry);
        const from = folded.start[m.from];
        const to = folded.end[m.to - 1];
        if (from > cursor) pieces.push({ type: "text", value: value.slice(cursor, from) });
        pieces.push(button(m.entry, value.slice(from, to)));
        cursor = to;
      }
      if (!pieces.length) return null;
      if (cursor < value.length) pieces.push({ type: "text", value: value.slice(cursor) });
      return pieces;
    };

    // The "À retenir" box is raw HTML in the Markdown: its tags arrive as sibling "raw" nodes, so the
    // text between them is skipped by following those tags in document order.
    let inTakeaways = false;
    const visit = (node) => {
      if (!node.children) return;
      for (let i = 0; i < node.children.length; i++) {
        const child = node.children[i];
        if (child.type === "raw") {
          if (/<aside\b[^>]*key-takeaways/.test(child.value)) inTakeaways = true;
          else if (/<\/aside>/.test(child.value)) inTakeaways = false;
        } else if (inTakeaways) {
          continue;
        } else if (child.type === "text") {
          const pieces = link(child.value);
          if (pieces) {
            node.children.splice(i, 1, ...pieces);
            i += pieces.length - 1;
          }
        } else if (child.type === "element" && !isSkipped(child)) {
          visit(child);
        }
      }
    };
    visit(tree);
  };
}
