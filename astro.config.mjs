import { defineConfig } from "astro/config";
import typoFrancaise from "./src/lib/rehype-typo-francaise.mjs";

export default defineConfig({
  site: "https://360.julco.dev",
  trailingSlash: "ignore",
  build: { format: "directory" },
  // En développement, les appels /api partent vers l'API locale (en production, c'est l'ingress qui route).
  vite: { server: { proxy: { "/api": { target: "http://127.0.0.1:8787", xfwd: true } } } },
  markdown: {
    shikiConfig: {
      themes: { light: "github-light", dark: "github-dark" },
      defaultColor: false,
      wrap: false,
    },
    rehypePlugins: [typoFrancaise],
  },
});
