import { execSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { defineConfig } from "vite";

const serverPort = Number(process.env.PORT ?? 8080);

/** Version from package.json; commit from GIT_SHA (Docker/CI) or the local git, otherwise empty. */
const version = (JSON.parse(readFileSync("package.json", "utf8")) as { version: string }).version;
function commit(): string {
  if (process.env.GIT_SHA) return process.env.GIT_SHA.slice(0, 7);
  try {
    return execSync("git rev-parse --short=7 HEAD", { stdio: ["ignore", "pipe", "ignore"] }).toString().trim();
  } catch {
    return "";
  }
}

export default defineConfig({
  root: "src/client",
  define: {
    __APP_VERSION__: JSON.stringify(version),
    __APP_COMMIT__: JSON.stringify(commit()),
  },
  build: {
    outDir: "../../dist/client",
    emptyOutDir: true,
    // Second page: privacy policy (linked from the start screen and the lobby)
    rollupOptions: {
      input: {
        main: resolve("src/client/index.html"),
        privacy: resolve("src/client/privacy.html"),
      },
    },
  },
  server: {
    port: 5173,
    proxy: {
      "/ws": { target: `ws://localhost:${serverPort}`, ws: true },
    },
  },
});
