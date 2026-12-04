/** Cell content: 0 = empty, 1 = border, 2 + slot = trail of the player in that slot. */
export const EMPTY = 0;
export const BORDER = 1;
const TRAIL_BASE = 2;
export const MAX_PLAYERS = 6;

export function trailCell(slot: number): number {
  return TRAIL_BASE + slot;
}

export class Grid {
  readonly cells: Uint8Array;

  constructor(
    readonly width: number,
    readonly height: number,
  ) {
    this.cells = new Uint8Array(width * height);
  }

  /** Empty field with a 1 cell wide border all around. */
  static withBorder(width: number, height: number): Grid {
    const g = new Grid(width, height);
    for (let x = 0; x < width; x++) {
      g.set(x, 0, BORDER);
      g.set(x, height - 1, BORDER);
    }
    for (let y = 0; y < height; y++) {
      g.set(0, y, BORDER);
      g.set(width - 1, y, BORDER);
    }
    return g;
  }

  inBounds(x: number, y: number): boolean {
    return x >= 0 && y >= 0 && x < this.width && y < this.height;
  }

  index(x: number, y: number): number {
    return y * this.width + x;
  }

  get(x: number, y: number): number {
    return this.cells[this.index(x, y)]!;
  }

  set(x: number, y: number, value: number): void {
    this.cells[this.index(x, y)] = value;
  }

  isWall(x: number, y: number): boolean {
    return this.get(x, y) !== EMPTY;
  }

  /** Slot of the player owning the trail, or null for border/empty. */
  trailOwner(x: number, y: number): number | null {
    const v = this.get(x, y);
    return v >= TRAIL_BASE ? v - TRAIL_BASE : null;
  }

  clone(): Grid {
    const g = new Grid(this.width, this.height);
    g.cells.set(this.cells);
    return g;
  }
}
