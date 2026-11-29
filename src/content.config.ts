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

export const collections = { courses };
