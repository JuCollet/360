import { defineCollection, z } from "astro:content";
import { glob } from "astro/loaders";

const courses = defineCollection({
  loader: glob({ pattern: "*.md", base: "./src/content/courses" }),
  schema: z.object({
    number: z.number(),
    title: z.string(),
    goal: z.string(),
    part: z.string(),
  }),
});

// Chapters of the other books (books.json, layout "book"): src/content/chapters/<book>/NN-slug.md
const chapters = defineCollection({
  loader: glob({ pattern: "*/*.md", base: "./src/content/chapters" }),
  schema: z.object({
    book: z.string(),
    number: z.number(),
    title: z.string(),
    goal: z.string(),
    part: z.string(),
  }),
});

export const collections = { courses, chapters };
