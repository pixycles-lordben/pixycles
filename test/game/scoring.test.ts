import { describe, expect, it } from "vitest";
import type { PlayerOutcome, RoundResult } from "../../src/game/round.js";
import { accumulate, DEFAULT_SCORING, roundMessages, scoreRound } from "../../src/game/scoring.js";

function outcome(p: Partial<PlayerOutcome> & Pick<PlayerOutcome, "id" | "name" | "slot">): PlayerOutcome {
  return { deathTick: null, deathCause: null, escaped: false, kills: [], killedBy: [], ...p };
}

// Anna stirbt zuerst (Bob), dann gleichzeitig Bob (Rand) und Dora (Carl). Carl überlebt.
const survivorRound: RoundResult = {
  reason: "survivor",
  tick: 9,
  winners: ["carl"],
  players: [
    outcome({ id: "anna", name: "Anna", slot: 0, deathTick: 5, deathCause: "trail", killedBy: ["bob"] }),
    outcome({ id: "bob", name: "Bob", slot: 1, deathTick: 9, deathCause: "border", kills: ["anna"] }),
    outcome({ id: "carl", name: "Carl", slot: 2, kills: ["dora"] }),
    outcome({ id: "dora", name: "Dora", slot: 3, deathTick: 9, deathCause: "trail", killedBy: ["carl"] }),
  ],
};

const escapeRound: RoundResult = {
  reason: "escape",
  tick: 30,
  winners: ["anna"],
  players: [
    outcome({ id: "anna", name: "Anna", slot: 0, escaped: true }),
    outcome({ id: "bob", name: "Bob", slot: 1 }),
    outcome({ id: "carl", name: "Carl", slot: 2, deathTick: 12, deathCause: "self" }),
  ],
};

const headonRound: RoundResult = {
  reason: "draw",
  tick: 40,
  winners: [],
  players: [
    outcome({ id: "egon", name: "Egon", slot: 0, deathTick: 40, deathCause: "headon", kills: ["whatever"], killedBy: ["whatever"] }),
    outcome({ id: "whatever", name: "Whatever", slot: 1, deathTick: 40, deathCause: "headon", kills: ["egon"], killedBy: ["egon"] }),
  ],
};

describe("Punkte einer Runde", () => {
  it("GAME nach Platzierung, KILLS, KILLED und TOTAL", () => {
    expect(scoreRound(survivorRound)).toEqual([
      { id: "anna", name: "Anna", game: 0, kills: 0, killed: 1, escape: 0, total: 0 },
      { id: "bob", name: "Bob", game: 1, kills: 1, killed: 1, escape: 0, total: 2 },
      { id: "carl", name: "Carl", game: 3, kills: 1, killed: 0, escape: 0, total: 4 },
      { id: "dora", name: "Dora", game: 1, kills: 0, killed: 1, escape: 0, total: 1 },
    ]);
  });

  it("ESCAPE-Bonus für Entkommen", () => {
    const rows = scoreRound(escapeRound);
    expect(rows.find((r) => r.id === "anna")).toMatchObject({ game: 1, escape: 1, total: 1 + DEFAULT_SCORING.pointsPerEscape });
    expect(rows.find((r) => r.id === "bob")).toMatchObject({ game: 1, escape: 0, total: 1 });
    expect(rows.find((r) => r.id === "carl")).toMatchObject({ game: 0, killed: 1, total: 0 });
  });

  it("Frontal-Crash: beide bekommen einen Kill und einen Tod", () => {
    const rows = scoreRound(headonRound);
    for (const r of rows) expect(r).toMatchObject({ game: 0, kills: 1, killed: 1, total: 1 });
  });

  it("die Formel ist über die Regeln änderbar", () => {
    const rows = scoreRound(survivorRound, { pointsPerOutlived: 2, pointsPerKill: 5, pointsPerDeath: -1, pointsPerEscape: 0 });
    expect(rows.find((r) => r.id === "bob")!.total).toBe(2 * 1 + 5 * 1 - 1);
  });
});

describe("Gesamtstand", () => {
  it("TOTAL und alle Spalten werden über die Runden kumuliert", () => {
    const after1 = accumulate([], scoreRound(survivorRound));
    const after2 = accumulate(after1, scoreRound(escapeRound));
    expect(after2.find((r) => r.id === "anna")).toEqual({
      id: "anna", name: "Anna", game: 1, kills: 0, killed: 1, escape: 1, total: 4,
    });
    expect(after2.find((r) => r.id === "carl")).toEqual({
      id: "carl", name: "Carl", game: 3, kills: 1, killed: 1, escape: 0, total: 4,
    });
    expect(after2.find((r) => r.id === "dora")!.total).toBe(1); // nur in Runde 1 dabei
    expect(after1.find((r) => r.id === "anna")!.total).toBe(0); // Eingabe bleibt unverändert
  });
});

describe("Meldungen", () => {
  it("X KILLS Y in Todesreihenfolge und Z WINS GAME!", () => {
    expect(roundMessages(survivorRound)).toEqual(["BOB KILLS ANNA", "CARL KILLS DORA", "CARL WINS GAME!"]);
  });

  it("Frontal-Crash meldet beide Kills", () => {
    expect(roundMessages(headonRound)).toEqual(["WHATEVER KILLS EGON", "EGON KILLS WHATEVER", "DRAW GAME!"]);
  });

  it("Entkommen", () => {
    expect(roundMessages(escapeRound)).toEqual(["ANNA ESCAPED", "ANNA WINS GAME!"]);
  });
});
