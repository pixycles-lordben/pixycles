import type { IncomingMessage } from "node:http";

/**
 * Token bucket: allows short bursts up to `burst`, on average `ratePerSec` actions per second.
 * Time in milliseconds (passed in, so tests need no clock).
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

  /** Completely refilled, i.e. without effect and can be dropped. */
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

/** Limits concurrent connections and new rooms per IP address. */
export class IpLimits {
  private readonly connections = new Map<string, number>();
  private readonly creates = new Map<string, TokenBucket>();

  constructor(private readonly cfg: IpLimitConfig) {}

  /** Registers a new connection; `false` if the IP already has too many (then it is not counted). */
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

  /** Removes entries without effect, so memory does not grow with every IP. */
  prune(now: number): void {
    for (const [ip, bucket] of this.creates) if (bucket.isFull(now)) this.creates.delete(ip);
  }

  get trackedIps(): number {
    return new Set([...this.connections.keys(), ...this.creates.keys()]).size;
  }
}

/**
 * IP of the client. Behind a proxy (e.g. Fly.io) it is in a header; that header is only trusted
 * if it is configured – otherwise any client could make up an arbitrary IP.
 */
export function clientIp(req: IncomingMessage, header: string): string {
  if (header) {
    const value = req.headers[header.toLowerCase()];
    const first = (Array.isArray(value) ? value[0] : value)?.split(",")[0]?.trim();
    if (first) return first;
  }
  return req.socket.remoteAddress ?? "unknown";
}
