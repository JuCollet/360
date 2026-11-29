import { defineCollection, z } from "astro:content";
import { glob } from "astro/loaders";

const cours = defineCollection({
  loader: glob({ pattern: "*.md", base: "./src/content/cours" }),
  schema: z.object({
    numero: z.number(),
    titre: z.string(),
    objectif: z.string(),
    partie: z.string(),
  }),
});

export const collections = { cours };
