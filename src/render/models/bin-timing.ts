import { CONFIG } from '../../sim/config.ts';

// A timed stop includes finding the bin and preparing the case. Keep
// the fitted path and hand positions, but spend more of the movement
// raising the heavy end to shoulder height and less changing grips.
// Each key is [fraction of movement time, binLift phase, phase speed].
// The Hermite tangents keep angular and linear velocities continuous.
const keys = [
  [0, 0, 1.18],
  [0.062, 0.072, 1.12], [0.165, 0.192, 1.24], // swing the door
  [0.235, 0.302, 0.56], [0.45, 0.432, 0.56], // floor to shoulder
  [0.465, 0.455, 0.88], [0.559, 0.546, 0.88], // clear the seat
  [0.607, 0.599, 0.61], [0.68, 0.652, 0.61], // raise over the lip
  [0.705, 0.68, 1.15], [0.768, 0.75, 1.09], // slide into the bay
  [0.82, 0.82, 1], [1, 1, 1], // release and close
] as const;

// An animation estimate, independent of the duration of the stop.
// Long waits happen with the wheels on the floor, before lifting.
export const BIN_ACTION = CONFIG.turnaround.cabin.binAction;

/** Elapsed seconds from reaching the row, or seconds remaining before
 * walking away with the roller on arrival. Play the same path in reverse. */
export function binPhase(elapsed: number, duration: number): number {
  const movement = Math.min(BIN_ACTION, duration);
  const t = (elapsed - (duration - movement)) / movement;
  if (t <= 0) return 0;
  if (t >= 1) return 1;
  let i = 1;
  while (t > keys[i][0]) i++;
  const [a, start, left] = keys[i - 1], [b, end, right] = keys[i];
  const span = b - a, u = (t - a) / span;
  return start + (end - start) * u * u * (3 - 2 * u)
    + span * u * (1 - u) * (left * (1 - u) - right * u);
}
