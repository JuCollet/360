import parts from "../data/parts.json";
import publication from "../data/publication.json";
import levels from "../data/levels.json";

export type CourseSummary = { number: number; slug: string; title: string; goal: string; publishedAt: string };
export type Part = { number: string; name: string; slug: string; introduction: string; publishedAt: string; courses: CourseSummary[] };

export const PARTS = parts as Part[];
export const ALL_COURSES = PARTS.flatMap((p) => p.courses);

// Public URLs are built in library.ts, from the English slugs of src/data/slugs.json.

export const partOf = (courseNumber: number) => PARTS.find((p) => p.courses.some((c) => c.number === courseNumber))!;

/** Content is "new" when published after the launch and less than 60 days ago (at build time). */
const NEW_FOR_DAYS = 60;
export function isNew(publishedAt: string) {
  if (publishedAt <= publication.launch) return false;
  const ageInDays = (Date.now() - new Date(publishedAt).getTime()) / 86_400_000;
  return ageInDays <= NEW_FOR_DAYS;
}

/** A part that was already published but contains at least one new course. */
export const hasNewCourses = (p: Part) => !isNew(p.publishedAt) && p.courses.some((c) => isNew(c.publishedAt));

export type Level = "intermediate" | "advanced";
const ADVANCED = new Set<number>(levels.advanced);
export const levelOf = (courseNumber: number): Level => (ADVANCED.has(courseNumber) ? "advanced" : "intermediate");
export const LEVEL_LABELS: Record<Level, string> = { intermediate: "Intermédiaire", advanced: "Avancé" };
