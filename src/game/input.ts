import type { Turn } from "./direction.js";

interface QueuedTurn {
  turn: Turn;
  /** Frühester Tick, in dem der Befehl angewendet werden darf. */
  applyAt: number;
}

/**
 * Eingabepuffer eines Spielers. Jeder Tick verbraucht höchstens einen Befehl,
 * sodass schnelle Doppeltipps (z. B. 2x rechts = Wende) über zwei Ticks erhalten bleiben.
 * Laufende Nummern (seq) verhindern doppelt oder veraltet zugestellte Befehle.
 */
export class InputBuffer {
  private queue: QueuedTurn[] = [];
  private lastSeq = -Infinity;

  constructor(private readonly capacity: number) {}

  /** Gibt false zurück, wenn der Befehl verworfen wurde (alte seq oder Puffer voll). */
  push(turn: Turn, seq: number, applyAt: number): boolean {
    if (seq <= this.lastSeq) return false;
    if (this.queue.length >= this.capacity) return false;
    this.lastSeq = seq;
    this.queue.push({ turn, applyAt });
    return true;
  }

  /** Nimmt den ältesten Befehl, der in `tick` fällig ist. */
  take(tick: number): Turn | null {
    const head = this.queue[0];
    if (!head || head.applyAt > tick) return null;
    this.queue.shift();
    return head.turn;
  }

  /** Neue Verbindung (Wiedereinstieg): laufende Nummern beginnen von vorn. */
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
