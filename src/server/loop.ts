/**
 * Fester Zeitschritt: ruft `onStep` im Mittel `1000 / stepMs` mal pro Sekunde auf.
 * Verspätete Schritte werden nachgeholt (höchstens `maxCatchUp` auf einmal);
 * nach einem langen Hänger wird nicht nachgeholt, sondern neu aufgesetzt.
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
