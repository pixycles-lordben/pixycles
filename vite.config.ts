import { defineConfig } from "vite";

const serverPort = Number(process.env.PORT ?? 8080);

export default defineConfig({
  root: "src/client",
  build: {
    outDir: "../../dist/client",
    emptyOutDir: true,
  },
  server: {
    port: 5173,
    proxy: {
      "/ws": { target: `ws://localhost:${serverPort}`, ws: true },
    },
  },
});
