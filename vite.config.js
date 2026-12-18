import { defineConfig } from "vite";

export default defineConfig({
  // relative URLs: works at a domain root (Vercel) and under any sub-path
  base: "./",
  build: {
    target: "es2020",
    assetsInlineLimit: 0,
  },
  server: { host: "127.0.0.1", port: 5173 },
  preview: { host: "127.0.0.1", port: 4173 },
});
