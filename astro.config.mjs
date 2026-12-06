import { defineConfig } from "astro/config";
import rehypeFrenchTypography from "./src/lib/french-typography.mjs";
import rehypeGlossaryLinks, { loadGlossaries } from "./src/lib/glossary-links.mjs";

export default defineConfig({
  site: "https://360.julco.dev",
  trailingSlash: "ignore",
  build: { format: "directory" },
  // In production nginx answers with 301s (nginx.conf); these pages cover the dev server.
  redirects: { "/springboot": "/spring-boot/", "/360": "/it/" },
  // In development, /api calls go to the local API (in production, the ingress routes them).
  vite: { server: { proxy: { "/api": { target: "http://127.0.0.1:8787", xfwd: true } } } },
  markdown: {
    shikiConfig: {
      themes: { light: "github-light", dark: "github-dark" },
      defaultColor: false,
      wrap: false,
    },
    // The glossary plugin runs after the typography one; it reads each book glossary at build time.
    rehypePlugins: [rehypeFrenchTypography, [rehypeGlossaryLinks, { books: loadGlossaries(new URL("./", import.meta.url)) }]],
  },
});
