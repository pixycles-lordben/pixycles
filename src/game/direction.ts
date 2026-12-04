/** Driving direction. Screen coordinates: y grows downwards. */
export enum Dir {
  Up = 0,
  Right = 1,
  Down = 2,
  Left = 3,
}

/** The only two commands: turn left / right relative to the current direction (90 degrees). */
export type Turn = "left" | "right";

const DX = [0, 1, 0, -1] as const;
const DY = [-1, 0, 1, 0] as const;

export function turn(dir: Dir, t: Turn): Dir {
  return ((dir + (t === "right" ? 1 : 3)) % 4) as Dir;
}

export function step(x: number, y: number, dir: Dir): { x: number; y: number } {
  return { x: x + DX[dir], y: y + DY[dir] };
}
