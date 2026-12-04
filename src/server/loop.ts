/**
 * Fixed time step: calls `onStep` on average `1000 / stepMs` times per second.
 * Late steps are caught up (at most `maxCatchUp` at once);
 * after a long stall it does not catch up but starts over.
 */
export function startLoop(
  stepMs: number,
  onStep: (now: number) => void,
  now: () => number = () => performance.now(),
  maxCatchUp = 10,
): () => void {
  let next = now();
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const run = () => {
    if (stopped) return;
    const t = now();
    for (let steps = 0; t >= next && steps < maxCatchUp; steps++) {
      onStep(next);
      next += stepMs;
    }
    if (t - next > 1000) next = t;
    timer = setTimeout(run, Math.max(0, next - now()));
  };
  run();

  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}
