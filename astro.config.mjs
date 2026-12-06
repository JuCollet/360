import { defineConfig } from "astro/config";
import rehypeFrenchTypography from "./src/lib/french-typography.mjs";

export default defineConfig({
  site: "https://360.julco.dev",
  trailingSlash: "ignore",
  build: { format: "directory" },
  // In production nginx answers with a 301 (nginx.conf); this page covers the dev server.
  redirects: { "/springboot": "/spring-boot/" },
  // In development, /api calls go to the local API (in production, the ingress routes them).
  vite: { server: { proxy: { "/api": { target: "http://127.0.0.1:8787", xfwd: true } } } },
  markdown: {
    shikiConfig: {
      themes: { light: "github-light", dark: "github-dark" },
      defaultColor: false,
      wrap: false,
    },
    rehypePlugins: [rehypeFrenchTypography],
  },
});
