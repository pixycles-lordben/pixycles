import { defineConfig } from "vitest/config";

// Eigene Config, damit Vitest nicht das Client-root aus vite.config.ts übernimmt.
export default defineConfig({
  test: {
    root: ".",
    include: ["test/**/*.test.ts"],
  },
});
