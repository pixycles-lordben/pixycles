/**
 * C64-Farbpalette (16 Farben; Werte nach der verbreiteten "Pepto"-Messung)
 * und das im Browser gespeicherte Farbschema.
 */
export const C64_PALETTE = [
  { name: "BLACK", hex: "#000000" },
  { name: "WHITE", hex: "#ffffff" },
  { name: "RED", hex: "#68372b" },
  { name: "CYAN", hex: "#70a4b2" },
  { name: "PURPLE", hex: "#6f3d86" },
  { name: "GREEN", hex: "#588d43" },
  { name: "BLUE", hex: "#352879" },
  { name: "YELLOW", hex: "#b8c76f" },
  { name: "ORANGE", hex: "#6f4f25" },
  { name: "BROWN", hex: "#433900" },
  { name: "LIGHT RED", hex: "#9a6759" },
  { name: "DARK GREY", hex: "#444444" },
  { name: "GREY", hex: "#6c6c6c" },
  { name: "LIGHT GREEN", hex: "#9ad284" },
  { name: "LIGHT BLUE", hex: "#6c5eb5" },
  { name: "LIGHT GREY", hex: "#959595" },
] as const;

export const PALETTE_SIZE = C64_PALETTE.length;
export const PLAYER_COLOR_COUNT = 6;

/** Farbschema als Indizes in C64_PALETTE. */
export interface ColorScheme {
  background: number;
  border: number;
  players: number[];
}

/** Graues Feld, schwarze Linien, kräftige Spielerfarben. */
export const DEFAULT_SCHEME: ColorScheme = {
  background: 12,
  border: 0,
  players: [7, 1, 13, 2, 3, 6],
};

const STORAGE_KEY = "pixelcycles.colors";

const isIndex = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 0 && (v as number) < PALETTE_SIZE;

export function hexOf(index: number): string {
  return C64_PALETTE[index]?.hex ?? "#000000";
}

/** Farbe als 32-Bit-Pixelwert für ImageData (little endian: 0xAABBGGRR). */
export function pixelOf(index: number): number {
  const hex = hexOf(index);
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  return ((255 << 24) | (b << 16) | (g << 8) | r) >>> 0;
}

/** Relative Helligkeit 0..1 (für Kontrastentscheidungen). */
export function luminance(index: number): number {
  const hex = hexOf(index);
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function cycle(index: number, delta: number): number {
  return (((index + delta) % PALETTE_SIZE) + PALETTE_SIZE) % PALETTE_SIZE;
}

export function loadScheme(storage: Pick<Storage, "getItem"> | undefined): ColorScheme {
  try {
    const raw = storage?.getItem(STORAGE_KEY);
    if (!raw) return structuredClone(DEFAULT_SCHEME);
    const o = JSON.parse(raw) as Partial<ColorScheme>;
    const players = Array.isArray(o.players) ? o.players : [];
    return {
      background: isIndex(o.background) ? o.background : DEFAULT_SCHEME.background,
      border: isIndex(o.border) ? o.border : DEFAULT_SCHEME.border,
      players: DEFAULT_SCHEME.players.map((d, i) => (isIndex(players[i]) ? players[i] : d)),
    };
  } catch {
    return structuredClone(DEFAULT_SCHEME);
  }
}

export function saveScheme(storage: Pick<Storage, "setItem"> | undefined, scheme: ColorScheme): void {
  try {
    storage?.setItem(STORAGE_KEY, JSON.stringify(scheme));
  } catch {
    // Speicher voll oder gesperrt: Schema gilt dann nur für diese Sitzung.
  }
}
