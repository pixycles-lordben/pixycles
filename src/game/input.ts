import type { Turn } from "./direction.js";

interface QueuedTurn {
  turn: Turn;
  /** Earliest tick in which the command may be applied. */
  applyAt: number;
}

/**
 * Input buffer of a player. Every tick consumes at most one command,
 * so fast double taps (e.g. 2x right = U-turn) are kept across two ticks.
 * Sequence numbers (seq) prevent commands delivered twice or out of date.
 */
export class InputBuffer {
  private queue: QueuedTurn[] = [];
  private lastSeq = -Infinity;

  constructor(private readonly capacity: number) {}

  /** Returns false if the command was dropped (old seq or buffer full). */
  push(turn: Turn, seq: number, applyAt: number): boolean {
    if (seq <= this.lastSeq) return false;
    if (this.queue.length >= this.capacity) return false;
    this.lastSeq = seq;
    this.queue.push({ turn, applyAt });
    return true;
  }

  /** Takes the oldest command that is due in `tick`. */
  take(tick: number): Turn | null {
    const head = this.queue[0];
    if (!head || head.applyAt > tick) return null;
    this.queue.shift();
    return head.turn;
  }

  /** New connection (rejoin): sequence numbers start over. */
  resetSequence(): void {
    this.lastSeq = -Infinity;
  }

  get size(): number {
    return this.queue.length;
  }

  clear(): void {
    this.queue = [];
  }
}
