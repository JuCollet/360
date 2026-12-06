// Progress model shared with the browser, and merging of two progress objects.
// Merging is commutative and idempotent: it can be replayed safely, in any order.

export type Progress = {
  completed: Record<string, { score: number; at: string }>;
  opened: Record<string, string>;
  last: number | null;
  lastAt: string | null;
};

export const emptyProgress = (): Progress => ({ completed: {}, opened: {}, last: null, lastAt: null });

const MAX_COURSE_NUMBER = 9999;
const MAX_SCORE = 5;
const isDate = (v: unknown): v is string => typeof v === "string" && v.length <= 40 && !Number.isNaN(Date.parse(v));
const isCourseNumber = (k: string) => /^\d{1,4}$/.test(k) && Number(k) >= 1 && Number(k) <= MAX_COURSE_NUMBER;

/** The 360 book, whose progress keys are bare course numbers ("12"); other books use "book:12". */
export const LEGACY_BOOK = "360";
const KEY = /^(?:([a-z0-9][a-z0-9-]{0,31}):)?(\d{1,4})$/;

/** Splits a progress key into its book and course number; null when the key is invalid. */
export function parseKey(k: string): { book: string; course: number } | null {
  const m = KEY.exec(k);
  if (!m || !isCourseNumber(m[2]) || m[1] === LEGACY_BOOK) return null;
  return { book: m[1] ?? LEGACY_BOOK, course: Number(m[2]) };
}
export const progressKey = (book: string, course: number) => (book === LEGACY_BOOK ? String(course) : `${book}:${course}`);
const normalizeKey = (k: string) => {
  const parsed = parseKey(k);
  return parsed && progressKey(parsed.book, parsed.course);
};

/** Validates and normalizes progress sent by a client; throws when the shape is invalid. */
export function parseProgress(raw: unknown): Progress {
  if (!raw || typeof raw !== "object") throw new Error("progress object expected");
  const body = raw as Record<string, unknown>;
  const p = emptyProgress();
  const completed = (body.completed ?? {}) as Record<string, unknown>;
  const opened = (body.opened ?? {}) as Record<string, unknown>;
  if (typeof completed !== "object" || typeof opened !== "object") throw new Error("invalid shape");
  if (Object.keys(completed).length > MAX_COURSE_NUMBER || Object.keys(opened).length > MAX_COURSE_NUMBER) {
    throw new Error("too many entries");
  }

  for (const [k, v] of Object.entries(completed)) {
    const entry = v as { score?: unknown; at?: unknown };
    const score = entry?.score;
    const key = normalizeKey(k);
    if (!key || !Number.isInteger(score) || (score as number) < 0 || (score as number) > MAX_SCORE || !isDate(entry.at)) {
      throw new Error(`invalid completion for course ${k}`);
    }
    p.completed[key] = { score: score as number, at: new Date(entry.at as string).toISOString() };
  }
  for (const [k, v] of Object.entries(opened)) {
    const key = normalizeKey(k);
    if (!key || !isDate(v)) throw new Error(`invalid opening for course ${k}`);
    p.opened[key] = new Date(v).toISOString();
  }
  if (body.last != null) {
    if (!Number.isInteger(body.last) || !isCourseNumber(String(body.last))) throw new Error("invalid last course");
    p.last = body.last as number;
    p.lastAt = isDate(body.lastAt) ? new Date(body.lastAt).toISOString() : new Date(0).toISOString();
  }
  return p;
}

/** Best score for each completed course, first opening, most recent last course. */
export function mergeProgress(a: Progress, b: Progress): Progress {
  const r = emptyProgress();
  for (const source of [a, b]) {
    for (const [k, v] of Object.entries(source.completed)) {
      const current = r.completed[k];
      if (!current || v.score > current.score || (v.score === current.score && v.at < current.at)) r.completed[k] = { ...v };
    }
    for (const [k, at] of Object.entries(source.opened)) {
      if (!r.opened[k] || at < r.opened[k]) r.opened[k] = at;
    }
    if (source.last != null && (r.lastAt == null || (source.lastAt ?? "") > r.lastAt)) {
      r.last = source.last;
      r.lastAt = source.lastAt;
    }
  }
  return r;
}
