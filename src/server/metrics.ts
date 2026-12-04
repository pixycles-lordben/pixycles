/**
 * Spielstatistik im Prometheus-Textformat (wird z. B. von Fly.io abgeholt).
 * Nur Zahlen: keine Namen, keine IP-Adressen, nichts, was einen Spieler wiedererkennbar macht.
 */

export type LimitKind = "connection" | "message" | "create";

/** Momentaufnahme, die der RoomManager beim Abholen liefert. */
export interface LiveStats {
  playersOnline: number;
  rooms: number;
  roomsPlaying: number;
}

export class Metrics {
  roomsCreated = 0;
  joins = 0;
  /** Beendete Runden, nach Anzahl Mitfahrender und davon Menschen ("players/humans"). */
  readonly rounds = new Map<string, number>();
  readonly limited: Record<LimitKind, number> = { connection: 0, message: 0, create: 0 };

  roundFinished(players: number, humans: number): void {
    const key = `${players}/${humans}`;
    this.rounds.set(key, (this.rounds.get(key) ?? 0) + 1);
  }

  get roundsTotal(): number {
    let n = 0;
    for (const v of this.rounds.values()) n += v;
    return n;
  }

  render(live: LiveStats & { connections: number }): string {
    const out: string[] = [];
    const metric = (name: string, type: "gauge" | "counter", help: string, lines: [string, number][]) => {
      out.push(`# HELP ${name} ${help}`, `# TYPE ${name} ${type}`);
      for (const [labels, value] of lines) out.push(`${name}${labels} ${value}`);
    };
    metric("pixycles_players_online", "gauge", "Verbundene menschliche Spieler", [["", live.playersOnline]]);
    metric("pixycles_rooms", "gauge", "Vorhandene Räume", [["", live.rooms]]);
    metric("pixycles_rooms_playing", "gauge", "Räume mit laufendem Spiel (Countdown, Runde, Scorescreen)", [["", live.roomsPlaying]]);
    metric("pixycles_connections", "gauge", "Offene WebSocket-Verbindungen", [["", live.connections]]);
    metric("pixycles_rooms_created_total", "counter", "Angelegte Räume", [["", this.roomsCreated]]);
    metric("pixycles_joins_total", "counter", "Beitritte zu Räumen (ohne Wiedereinstiege)", [["", this.joins]]);
    const rounds = [...this.rounds].sort(([a], [b]) => a.localeCompare(b));
    metric(
      "pixycles_rounds_total",
      "counter",
      "Beendete Runden nach Anzahl Mitfahrender und davon Menschen",
      rounds.map(([key, v]) => {
        const [players, humans] = key.split("/");
        return [`{players="${players}",humans="${humans}"}`, v];
      }),
    );
    metric(
      "pixycles_rate_limited_total",
      "counter",
      "Durch Schutzgrenzen abgelehnte Verbindungen, Nachrichten und Räume",
      (Object.keys(this.limited) as LimitKind[]).map((k) => [`{kind="${k}"}`, this.limited[k]]),
    );
    return out.join("\n") + "\n";
  }
}
