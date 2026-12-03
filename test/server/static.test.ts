import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { makeFullConfig } from "../../src/server/config.js";
import { createGameServer, type RunningServer } from "../../src/server/server.js";

let dir: string;
let server: RunningServer;
let base: string;

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "pixelcycles-static-"));
  mkdirSync(join(dir, "client", "assets"), { recursive: true });
  writeFileSync(join(dir, "client", "index.html"), "<!doctype html><title>PIXELCYCLES</title>");
  writeFileSync(join(dir, "client", "assets", "app-123.js"), "console.log(1)");
  writeFileSync(join(dir, "secret.txt"), "geheim");
  server = await createGameServer(makeFullConfig({ server: { staticDir: join(dir, "client") } }), 0);
  base = `http://127.0.0.1:${server.port}`;
});

afterAll(async () => {
  await server.close();
  rmSync(dir, { recursive: true, force: true });
});

describe("Client-Dateien", () => {
  it("liefert index.html für / (auch mit ?room=CODE)", async () => {
    const res = await fetch(`${base}/?room=ABCD`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/html");
    expect(await res.text()).toContain("PIXELCYCLES");
  });

  it("Assets mit Hash werden lange gecacht", async () => {
    const res = await fetch(`${base}/assets/app-123.js`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/javascript");
    expect(res.headers.get("cache-control")).toContain("immutable");
  });

  it("nichts außerhalb des Verzeichnisses, unbekannte Pfade sind 404", async () => {
    for (const path of ["/../secret.txt", "/%2e%2e/secret.txt", "/..%2fsecret.txt", "/missing.js"]) {
      const res = await fetch(base + path);
      expect(res.status, path).toBe(404);
    }
  });
});
