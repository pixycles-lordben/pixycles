import type { RoundResult } from "./round.js";

/**
 * Punkteformel. Bewusst an einer Stelle gebündelt und leicht änderbar
 * (offene Annahme laut SPEC.md, später mit dem Original abgleichen).
 */
export interface ScoringRules {
  /** GAME-Punkte pro Spieler, den man in der Runde überlebt hat. */
  pointsPerOutlived: number;
  /** TOTAL-Punkte pro Kill. */
  pointsPerKill: number;
  /** TOTAL-Punkte pro eigenem Tod (0 = KILLED ist nur Statistik, negativ = Abzug). */
  pointsPerDeath: number;
  /** TOTAL-Bonus pro Entkommen. */
  pointsPerEscape: number;
}

export const DEFAULT_SCORING: ScoringRules = {
  pointsPerOutlived: 1,
  pointsPerKill: 1,
  pointsPerDeath: 0,
  pointsPerEscape: 3,
};

/** Eine Zeile im Scorescreen. */
export interface ScoreRow {
  id: string;
  name: string;
  /** GAME: Platzierungspunkte. */
  game: number;
  /** KILLS: Anzahl Kills. */
  kills: number;
  /** KILLED: Anzahl eigener Tode. */
  killed: number;
  /** ESCAPE: Anzahl Entkommen. */
  escape: number;
  /** TOTAL: Gesamtpunkte. */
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
 * Punkte einer einzelnen Runde.
 * GAME = Anzahl Spieler, die strikt früher gestorben sind (Überlebende und Entkommene
 * haben alle Toten überlebt). Gleichzeitig Gestorbene teilen sich die Platzierung.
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

/** Addiert die Punkte einer Runde auf den bisherigen Stand (TOTAL kumuliert über alle Runden). */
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

/** Meldungen für den Scorescreen, z. B. "EGON KILLS WHATEVER" und "EGON WINS GAME!". */
export function roundMessages(result: RoundResult): string[] {
  const name = (id: string) => result.players.find((p) => p.id === id)!.name.toUpperCase();
  const messages: string[] = [];
  // Kills in der Reihenfolge, in der die Opfer gestorben sind.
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
