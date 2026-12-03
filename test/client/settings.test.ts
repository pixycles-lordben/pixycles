import { describe, expect, it } from "vitest";
import { cycle, DEFAULT_SCHEME, loadScheme, pixelOf, saveScheme } from "../../src/client/palette.js";
import { fitScale } from "../../src/client/render.js";
import { DEFAULT_KEYS, keyLabel, loadKeys, saveKeys } from "../../src/client/settings.js";

function memoryStorage() {
  const data = new Map<string, string>();
  return {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    data,
  };
}

describe("Farbschema", () => {
  it("Standard: graues Feld, schwarzer Rand", () => {
    expect(loadScheme(memoryStorage())).toEqual(DEFAULT_SCHEME);
    expect(DEFAULT_SCHEME.background).toBe(12);
    expect(DEFAULT_SCHEME.border).toBe(0);
  });

  it("wird gespeichert und wieder geladen", () => {
    const s = memoryStorage();
    saveScheme(s, { background: 6, border: 1, players: [2, 3, 4, 5, 7, 8] });
    expect(loadScheme(s)).toEqual({ background: 6, border: 1, players: [2, 3, 4, 5, 7, 8] });
  });

  it("ungültige gespeicherte Werte fallen auf den Standard zurück", () => {
    const s = memoryStorage();
    s.setItem("pixelcycles.colors", JSON.stringify({ background: 99, border: "x", players: [1, -1] }));
    expect(loadScheme(s)).toEqual({ ...DEFAULT_SCHEME, players: [1, ...DEFAULT_SCHEME.players.slice(1)] });
    s.setItem("pixelcycles.colors", "{kaputt");
    expect(loadScheme(s)).toEqual(DEFAULT_SCHEME);
    expect(loadScheme(undefined)).toEqual(DEFAULT_SCHEME);
  });

  it("Farben durchschalten läuft rundherum", () => {
    expect(cycle(15, 1)).toBe(0);
    expect(cycle(0, -1)).toBe(15);
  });

  it("Pixelwert im ImageData-Format (ABGR)", () => {
    expect(pixelOf(1)).toBe(0xffffffff);
    expect(pixelOf(0)).toBe(0xff000000);
    expect(pixelOf(2)).toBe(0xff2b3768); // #68372b
  });
});

describe("Tastenbelegung", () => {
  it("Standard sind die Pfeiltasten; eigene Belegung wird gespeichert", () => {
    const s = memoryStorage();
    expect(loadKeys(s)).toEqual(DEFAULT_KEYS);
    saveKeys(s, { left: "KeyA", right: "KeyD" });
    expect(loadKeys(s)).toEqual({ left: "KeyA", right: "KeyD" });
  });

  it("gleiche Taste für beide Richtungen wird verworfen", () => {
    const s = memoryStorage();
    s.setItem("pixelcycles.keys", JSON.stringify({ left: "KeyA", right: "KeyA" }));
    expect(loadKeys(s)).toEqual(DEFAULT_KEYS);
  });

  it("kurze Anzeigenamen", () => {
    expect(keyLabel("ArrowLeft")).toBe("LEFT");
    expect(keyLabel("KeyZ")).toBe("Z");
    expect(keyLabel("Digit4")).toBe("4");
    expect(keyLabel("ShiftLeft")).toBe("SHIFTLEF");
  });
});

describe("Skalierung", () => {
  it("ganzzahlig, so groß wie möglich, mindestens 1", () => {
    expect(fitScale(1920, 1080, 320, 200)).toBe(5);
    expect(fitScale(1280, 720, 320, 200)).toBe(3);
    expect(fitScale(200, 100, 320, 200)).toBe(1);
  });
});
