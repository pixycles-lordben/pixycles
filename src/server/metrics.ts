/**
 * Game metrics in the Prometheus text format (scraped e.g. by Fly.io).
 * Numbers only: no names, no IP addresses, nothing that makes a player recognizable.
 */

export type LimitKind = "connection" | "message" | "create";

/** Snapshot provided by the RoomManager when scraped. */
export interface LiveStats {
  playersOnline: number;
  rooms: number;
  roomsPlaying: number;
}

export class Metrics {
  roomsCreated = 0;
  joins = 0;
  /** Finished rounds, by number of participants and how many of them are human ("players/humans"). */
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
    metric("pixycles_players_online", "gauge", "Connected human players", [["", live.playersOnline]]);
    metric("pixycles_rooms", "gauge", "Existing rooms", [["", live.rooms]]);
    metric("pixycles_rooms_playing", "gauge", "Rooms with a running game (countdown, round, score screen)", [["", live.roomsPlaying]]);
    metric("pixycles_connections", "gauge", "Open WebSocket connections", [["", live.connections]]);
    metric("pixycles_rooms_created_total", "counter", "Rooms created", [["", this.roomsCreated]]);
    metric("pixycles_joins_total", "counter", "Joins to rooms (without rejoins)", [["", this.joins]]);
    const rounds = [...this.rounds].sort(([a], [b]) => a.localeCompare(b));
    metric(
      "pixycles_rounds_total",
      "counter",
      "Finished rounds by number of participants and how many of them are human",
      rounds.map(([key, v]) => {
        const [players, humans] = key.split("/");
        return [`{players="${players}",humans="${humans}"}`, v];
      }),
    );
    metric(
      "pixycles_rate_limited_total",
      "counter",
      "Connections, messages and rooms rejected by the protection limits",
      (Object.keys(this.limited) as LimitKind[]).map((k) => [`{kind="${k}"}`, this.limited[k]]),
    );
    return out.join("\n") + "\n";
  }
}
