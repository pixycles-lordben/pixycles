/** Fahrtrichtung. Bildschirmkoordinaten: y wächst nach unten. */
export enum Dir {
  Up = 0,
  Right = 1,
  Down = 2,
  Left = 3,
}

/** Die einzigen zwei Steuerbefehle: relativ links / rechts abbiegen (90 Grad). */
export type Turn = "left" | "right";

const DX = [0, 1, 0, -1] as const;
const DY = [-1, 0, 1, 0] as const;

export function turn(dir: Dir, t: Turn): Dir {
  return ((dir + (t === "right" ? 1 : 3)) % 4) as Dir;
}

export function step(x: number, y: number, dir: Dir): { x: number; y: number } {
  return { x: x + DX[dir], y: y + DY[dir] };
}
