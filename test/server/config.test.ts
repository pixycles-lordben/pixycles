import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { loadConfig, makeFullConfig, type ConfigFile } from "../../src/server/config.js";

describe("Config", () => {
  it("config.example.json is valid and contains exactly the defaults", () => {
    const example = JSON.parse(readFileSync("config.example.json", "utf8")) as ConfigFile;
    expect(makeFullConfig(example)).toEqual(makeFullConfig({}));
    // every setting is in the example file
    const defaults = makeFullConfig({});
    expect(Object.keys(example.server!).sort()).toEqual(Object.keys(defaults.server).sort());
    expect(Object.keys(example.game!).sort()).toEqual(Object.keys(defaults.game).sort());
  });

  it("loadConfig reads the file from PIXYCLES_CONFIG; PORT overrides the port", () => {
    const cfg = loadConfig({ PIXYCLES_CONFIG: "config.example.json", PORT: "9001" });
    expect(cfg.server.port).toBe(9001);
    expect(cfg.game.width).toBe(320);
  });

  it("invalid values are rejected", () => {
    expect(() => makeFullConfig({ game: { width: 2 } })).toThrow(/width/);
    expect(() => makeFullConfig({ game: { explosion: { minRange: 5, maxRange: 2 } } })).toThrow(/maxRange/);
    expect(() => makeFullConfig({ server: { maxPlayersPerRoom: 9 } })).toThrow(/maxPlayersPerRoom/);
  });
});
