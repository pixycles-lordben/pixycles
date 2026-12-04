import { defineConfig } from "vitest/config";

// Separate config, so Vitest does not inherit the client root from vite.config.ts.
export default defineConfig({
  test: {
    root: ".",
    include: ["test/**/*.test.ts"],
  },
});
