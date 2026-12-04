/**
 * Zentrale Spiel-Konfiguration. Alle Werte hier sind Startwerte und
 * können per `makeConfig({...})` überschrieben werden (später z. B. aus einer JSON-Datei).
 *
 * Offene Annahmen laut SPEC.md: Feldgröße, Geschwindigkeit, Startpositionen.
 */
export interface ExplosionConfig {
  /** Anzahl der Partikel pro Explosion. */
  particleCount: number;
  /** Minimale Reichweite eines Partikels in Zellen (inklusive). */
  minRange: number;
  /** Maximale Reichweite eines Partikels in Zellen (inklusive). */
  maxRange: number;
  /**
   * false: Ein Partikel fliegt durch Wände hindurch und löscht jede Wand-Zelle auf seinem Weg.
   * true:  Ein Partikel bleibt an der ersten Wand-Zelle stehen, die es löscht.
   */
  particleStopsAtWall: boolean;
}

export interface GameConfig {
  /** Logische Feldbreite in Zellen (inkl. 1 Zelle Rand links und rechts). */
  width: number;
  /** Logische Feldhöhe in Zellen (inkl. 1 Zelle Rand oben und unten). */
  height: number;
  /** Server-Ticks pro Sekunde. */
  tickRate: number;
  /** Feste Eingabeverzögerung in Ticks (0 = Eingabe wird im nächsten Tick angewendet). */
  inputDelayTicks: number;
  /** Maximale Anzahl gepufferter Abbiege-Befehle pro Spieler. */
  inputBufferSize: number;
  /** Horizontaler Abstand der Startpositionen vom Rand (in Zellen). */
  startInset: number;
  explosion: ExplosionConfig;
}

export const DEFAULT_CONFIG: GameConfig = {
  width: 320,
  height: 200,
  tickRate: 48, // 1 Feld pro Tick; 80 % der ursprünglichen 60
  inputDelayTicks: 0,
  inputBufferSize: 8,
  startInset: 32,
  explosion: {
    particleCount: 32,
    minRange: 3,
    maxRange: 24,
    particleStopsAtWall: false,
  },
};

export type ConfigOverrides = Partial<Omit<GameConfig, "explosion">> & {
  explosion?: Partial<ExplosionConfig>;
};

export function makeConfig(overrides: ConfigOverrides = {}): GameConfig {
  const cfg: GameConfig = {
    ...DEFAULT_CONFIG,
    ...overrides,
    explosion: { ...DEFAULT_CONFIG.explosion, ...overrides.explosion },
  };
  validateConfig(cfg);
  return cfg;
}

export function validateConfig(cfg: GameConfig): void {
  const fail = (msg: string) => {
    throw new Error(`Ungültige Config: ${msg}`);
  };
  if (!Number.isInteger(cfg.width) || cfg.width < 5) fail("width muss eine ganze Zahl >= 5 sein");
  if (!Number.isInteger(cfg.height) || cfg.height < 5) fail("height muss eine ganze Zahl >= 5 sein");
  if (!(cfg.tickRate > 0)) fail("tickRate muss > 0 sein");
  if (!Number.isInteger(cfg.inputDelayTicks) || cfg.inputDelayTicks < 0) fail("inputDelayTicks muss >= 0 sein");
  if (!Number.isInteger(cfg.inputBufferSize) || cfg.inputBufferSize < 1) fail("inputBufferSize muss >= 1 sein");
  if (!Number.isInteger(cfg.startInset) || cfg.startInset < 1 || cfg.startInset >= cfg.width / 2)
    fail("startInset muss zwischen 1 und width/2 liegen");
  const e = cfg.explosion;
  if (!Number.isInteger(e.particleCount) || e.particleCount < 0) fail("explosion.particleCount muss >= 0 sein");
  if (!Number.isInteger(e.minRange) || e.minRange < 1) fail("explosion.minRange muss >= 1 sein");
  if (!Number.isInteger(e.maxRange) || e.maxRange < e.minRange) fail("explosion.maxRange muss >= minRange sein");
}
