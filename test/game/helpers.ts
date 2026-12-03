import { makeConfig, type ConfigOverrides } from "../../src/game/config.js";
import { Dir } from "../../src/game/direction.js";
import type { Rng } from "../../src/game/rng.js";
import { Round, type PlayerInfo } from "../../src/game/round.js";
import type { Spawn } from "../../src/game/spawn.js";
import type { Grid } from "../../src/game/grid.js";

export { Dir };

/** Kleines Testfeld 21x11 ohne Explosionspartikel, damit das Feld vorhersagbar bleibt. */
export function testConfig(overrides: ConfigOverrides = {}) {
  return makeConfig({
    width: 21,
    height: 11,
    startInset: 2,
    ...overrides,
    explosion: { particleCount: 0, ...overrides.explosion },
  });
}

const NAMES = ["Anna", "Bob", "Carl", "Dora", "Egon", "Fritz"];

export function players(n: number): PlayerInfo[] {
  return NAMES.slice(0, n).map((name) => ({ id: name.toLowerCase(), name }));
}

export function makeRound(
  spawns: Spawn[],
  opts: { config?: ConfigOverrides; rng?: Rng; grid?: Grid } = {},
): Round {
  return new Round({
    players: players(spawns.length),
    spawns,
    config: testConfig(opts.config),
    rng: opts.rng,
    grid: opts.grid,
  });
}

/** Rng, die eine feste Folge von Werten zyklisch zurückgibt. */
export function sequenceRng(values: number[]): Rng {
  let i = 0;
  return () => values[i++ % values.length]!;
}

export function ticks(round: Round, n: number) {
  const events = [];
  for (let i = 0; i < n; i++) events.push(round.tick());
  return events;
}
