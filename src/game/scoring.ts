import type { RoundResult } from "./round.js";

/**
 * Scoring formula. Deliberately kept in one place and easy to change
 * (open assumption according to SPEC.md, to be compared with the original later).
 */
export interface ScoringRules {
  /** GAME points per player one outlived in the round. */
  pointsPerOutlived: number;
  /** TOTAL points per kill. */
  pointsPerKill: number;
  /** TOTAL points per own death (0 = KILLED is statistics only, negative = deduction). */
  pointsPerDeath: number;
  /** TOTAL bonus per escape. */
  pointsPerEscape: number;
}

export const DEFAULT_SCORING: ScoringRules = {
  pointsPerOutlived: 1,
  pointsPerKill: 1,
  pointsPerDeath: 0,
  pointsPerEscape: 3,
};

/** One row on the score screen. */
export interface ScoreRow {
  id: string;
  name: string;
  /** GAME: placement points. */
  game: number;
  /** KILLS: number of kills. */
  kills: number;
  /** KILLED: number of own deaths. */
  killed: number;
  /** ESCAPE: number of escapes. */
  escape: number;
  /** TOTAL: total points. */
  total: number;
}

function totalOf(row: Omit<ScoreRow, "total" | "id" | "name">, rules: ScoringRules): number {
  return (
    row.game +
    row.kills * rules.pointsPerKill +
    row.killed * rules.pointsPerDeath +
    row.escape * rules.pointsPerEscape
  );
}

/**
 * Points of a single round.
 * GAME = number of players who died strictly earlier (survivors and escapees
 * outlived all the dead). Players who died at the same time share the placement.
 */
export function scoreRound(result: RoundResult, rules: ScoringRules = DEFAULT_SCORING): ScoreRow[] {
  const dead = result.players.filter((p) => p.deathTick !== null);
  return result.players.map((p) => {
    const outlived = dead.filter((d) => p.deathTick === null || d.deathTick! < p.deathTick).length;
    const base = {
      game: outlived * rules.pointsPerOutlived,
      kills: p.kills.length,
      killed: p.deathTick !== null ? 1 : 0,
      escape: p.escaped ? 1 : 0,
    };
    return { id: p.id, name: p.name, ...base, total: totalOf(base, rules) };
  });
}

/** Adds the points of a round to the standings so far (TOTAL accumulates over all rounds). */
export function accumulate(standings: ScoreRow[], round: ScoreRow[]): ScoreRow[] {
  const byId = new Map(standings.map((r) => [r.id, { ...r }]));
  for (const r of round) {
    const prev = byId.get(r.id);
    if (!prev) {
      byId.set(r.id, { ...r });
      continue;
    }
    prev.name = r.name;
    prev.game += r.game;
    prev.kills += r.kills;
    prev.killed += r.killed;
    prev.escape += r.escape;
    prev.total += r.total;
  }
  return [...byId.values()];
}

/** Messages for the score screen, e.g. "EGON KILLS WHATEVER" and "EGON WINS GAME!". */
export function roundMessages(result: RoundResult): string[] {
  const name = (id: string) => result.players.find((p) => p.id === id)!.name.toUpperCase();
  const messages: string[] = [];
  // Kills in the order in which the victims died.
  const victims = result.players
    .filter((p) => p.deathTick !== null)
    .sort((a, b) => a.deathTick! - b.deathTick! || a.slot - b.slot);
  for (const v of victims) {
    for (const killer of v.killedBy) messages.push(`${name(killer)} KILLS ${v.name.toUpperCase()}`);
  }
  for (const p of result.players) {
    if (p.escaped) messages.push(`${p.name.toUpperCase()} ESCAPED`);
  }
  if (result.winners.length === 0) messages.push("DRAW GAME!");
  else for (const id of result.winners) messages.push(`${name(id)} WINS GAME!`);
  return messages;
}
