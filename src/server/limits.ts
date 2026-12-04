import type { IncomingMessage } from "node:http";

/**
 * Token-Bucket: erlaubt kurze Spitzen bis `burst`, im Mittel `ratePerSec` Aktionen pro Sekunde.
 * Zeit in Millisekunden (wird übergeben, damit Tests ohne Uhr auskommen).
 */
export class TokenBucket {
  private tokens: number;
  private last: number;

  constructor(
    private readonly ratePerSec: number,
    private readonly burst: number,
    now: number,
  ) {
    this.tokens = burst;
    this.last = now;
  }

  take(now: number): boolean {
    this.refill(now);
    if (this.tokens < 1) return false;
    this.tokens -= 1;
    return true;
  }

  /** Voll aufgefüllt, also ohne Wirkung und verzichtbar. */
  isFull(now: number): boolean {
    this.refill(now);
    return this.tokens >= this.burst;
  }

  private refill(now: number): void {
    const elapsed = Math.max(0, now - this.last) / 1000;
    this.tokens = Math.min(this.burst, this.tokens + elapsed * this.ratePerSec);
    this.last = now;
  }
}

export interface IpLimitConfig {
  maxConnectionsPerIp: number;
  roomCreatesPerMinute: number;
}

/** Begrenzt gleichzeitige Verbindungen und neue Räume pro IP-Adresse. */
export class IpLimits {
  private readonly connections = new Map<string, number>();
  private readonly creates = new Map<string, TokenBucket>();

  constructor(private readonly cfg: IpLimitConfig) {}

  /** Neue Verbindung anmelden; `false`, wenn die IP schon zu viele hat (dann nicht mitgezählt). */
  connect(ip: string): boolean {
    const n = this.connections.get(ip) ?? 0;
    if (n >= this.cfg.maxConnectionsPerIp) return false;
    this.connections.set(ip, n + 1);
    return true;
  }

  disconnect(ip: string): void {
    const n = (this.connections.get(ip) ?? 0) - 1;
    if (n > 0) this.connections.set(ip, n);
    else this.connections.delete(ip);
  }

  allowCreate(ip: string, now: number): boolean {
    let bucket = this.creates.get(ip);
    if (!bucket) {
      const perMinute = this.cfg.roomCreatesPerMinute;
      bucket = new TokenBucket(perMinute / 60, perMinute, now);
      this.creates.set(ip, bucket);
    }
    return bucket.take(now);
  }

  /** Entfernt Einträge ohne Wirkung, damit der Speicher nicht mit jeder IP wächst. */
  prune(now: number): void {
    for (const [ip, bucket] of this.creates) if (bucket.isFull(now)) this.creates.delete(ip);
  }

  get trackedIps(): number {
    return new Set([...this.connections.keys(), ...this.creates.keys()]).size;
  }
}

/**
 * IP des Clients. Hinter einem Proxy (z. B. Fly.io) steht sie in einem Header; dem wird nur vertraut,
 * wenn er konfiguriert ist – sonst könnte jeder Client sich eine beliebige IP ausdenken.
 */
export function clientIp(req: IncomingMessage, header: string): string {
  if (header) {
    const value = req.headers[header.toLowerCase()];
    const first = (Array.isArray(value) ? value[0] : value)?.split(",")[0]?.trim();
    if (first) return first;
  }
  return req.socket.remoteAddress ?? "unknown";
}
