/**
 * Central game configuration. All values here are defaults and
 * can be overridden with `makeConfig({...})` (e.g. from a JSON file).
 *
 * Open assumptions according to SPEC.md: field size, speed, start positions.
 */
export interface ExplosionConfig {
  /** Number of particles per explosion. */
  particleCount: number;
  /** Minimum range of a particle in cells (inclusive). */
  minRange: number;
  /** Maximum range of a particle in cells (inclusive). */
  maxRange: number;
  /**
   * false: a particle flies through walls and deletes every wall cell on its way.
   * true:  a particle stops at the first wall cell it deletes.
   */
  particleStopsAtWall: boolean;
}

export interface GameConfig {
  /** Logical field width in cells (including 1 border cell left and right). */
  width: number;
  /** Logical field height in cells (including 1 border cell at the top and bottom). */
  height: number;
  /** Server ticks per second. */
  tickRate: number;
  /** Fixed input delay in ticks (0 = input is applied in the next tick). */
  inputDelayTicks: number;
  /** Maximum number of buffered turn commands per player. */
  inputBufferSize: number;
  /** Horizontal distance of the start positions from the border (in cells). */
  startInset: number;
  explosion: ExplosionConfig;
}

export const DEFAULT_CONFIG: GameConfig = {
  width: 320,
  height: 200,
  tickRate: 42, // 1 cell per tick; 70 % of the original 60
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
    throw new Error(`Invalid config: ${msg}`);
  };
  if (!Number.isInteger(cfg.width) || cfg.width < 5) fail("width must be an integer >= 5");
  if (!Number.isInteger(cfg.height) || cfg.height < 5) fail("height must be an integer >= 5");
  if (!(cfg.tickRate > 0)) fail("tickRate must be > 0");
  if (!Number.isInteger(cfg.inputDelayTicks) || cfg.inputDelayTicks < 0) fail("inputDelayTicks must be >= 0");
  if (!Number.isInteger(cfg.inputBufferSize) || cfg.inputBufferSize < 1) fail("inputBufferSize must be >= 1");
  if (!Number.isInteger(cfg.startInset) || cfg.startInset < 1 || cfg.startInset >= cfg.width / 2)
    fail("startInset must be between 1 and width/2");
  const e = cfg.explosion;
  if (!Number.isInteger(e.particleCount) || e.particleCount < 0) fail("explosion.particleCount must be >= 0");
  if (!Number.isInteger(e.minRange) || e.minRange < 1) fail("explosion.minRange must be >= 1");
  if (!Number.isInteger(e.maxRange) || e.maxRange < e.minRange) fail("explosion.maxRange must be >= minRange");
}
