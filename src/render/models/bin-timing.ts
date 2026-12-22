import { CONFIG } from '../../sim/config.ts';

// Phase and relative time spent per unit phase, calibrated on the
// fastest retrieval and a five-second lift. The fast column protects
// door speed and roller acceleration. With more time, the long wrist
// arcs and the grip transfers get a larger share of the movement.
const pace = [
  // Reach, raise the lid and let the free arm fall beside the jacket.
  [0.000, 1.70, 3.50], [0.018, 2.28, 7.30], [0.038, 3.62, 9.90],
  [0.059, 2.76, 6.50], [0.073, 1.70, 3.90], [0.099, 2.63, 3.00],
  [0.145, 2.91, 3.35], [0.164, 2.19, 4.40], [0.190, 2.40, 7.55],
  [0.212, 2.25, 5.07], [0.228, 2.95, 6.00], [0.245, 2.97, 6.65],
  [0.261, 3.06, 6.55], [0.282, 1.86, 4.06], [0.293, 1.40, 3.10],
  // Floor to shoulder, change grips and clear the seat.
  [0.302, 4.72, 4.62], [0.345, 5.07, 7.67], [0.371, 5.07, 5.51],
  [0.416, 4.62, 4.60], [0.432, 4.77, 5.62], [0.446, 1.43, 4.62],
  [0.455, 3.59, 3.60], [0.481, 3.10, 3.16], [0.516, 3.00, 3.14],
  [0.546, 3.59, 3.66],
  // Tip the case and clear the lip.
  [0.565, 1.40, 4.17], [0.581, 1.42, 5.40], [0.599, 4.90, 5.22],
  [0.626, 4.10, 4.51], [0.652, 4.90, 4.91],
  // Slip off the lower corner, push the case home and reach for the door.
  [0.676, 1.62, 2.46], [0.697, 2.28, 2.52], [0.720, 3.05, 4.91],
  [0.741, 2.85, 5.00], [0.756, 2.25, 5.46], [0.770, 1.85, 4.07],
  [0.790, 2.30, 5.01], [0.810, 3.69, 9.57], [0.826, 3.19, 12.40],
  // Swing the door, latch it and drop the wrist.
  [0.841, 2.19, 5.47], [0.865, 2.80, 3.12], [0.886, 3.16, 3.21],
  [0.905, 2.77, 3.22], [0.931, 1.52, 3.49], [0.953, 3.34, 8.53],
  [0.971, 3.32, 8.57], [0.995, 1.42, 3.72], [1.000, 1.42, 3.35],
] as const;

const fast = CONFIG.turnaround.cabin.retrieve[0];
const normal = CONFIG.turnaround.cabin.quickStow[1];
export const BIN_ACTION = CONFIG.turnaround.cabin.binAction;

// Integrate the linearly varying pace. Blending elapsed times at
// common phases keeps both profiles strictly increasing and gives
// every point of the path the same velocity on either side of a key.
function schedule(column:1|2) {
  const times = [0];
  for (let i=1; i<pace.length; i++) {
    const a=pace[i-1], b=pace[i];
    times.push(times[i-1] + (b[0]-a[0])*(b[column]+a[column])/2);
  }
  const span = times[times.length-1];
  return times.map((v,i)=>({ time:v/span, slope:pace[i][column]/span }));
}
const quick = schedule(1), ordinary = schedule(2);

/** Elapsed seconds from reaching the row, or seconds remaining before
 * walking away with the roller on arrival. Play the same path in reverse.
 * Longer waits happen with the wheels on the floor before lifting. */
export function binPhase(elapsed: number, duration: number): number {
  const movement = Math.min(BIN_ACTION, duration);
  const t = (elapsed - (duration - movement)) / movement;
  if (t <= 0) return 0;
  if (t >= 1) return 1;
  const weight = Math.max(0,Math.min(1,(movement-fast)/(normal-fast))) * normal / movement;
  const w = movement>=normal ? 1 : weight;
  const time = (i:number) => quick[i].time*(1-w) + ordinary[i].time*w;
  const slope = (i:number) => quick[i].slope*(1-w) + ordinary[i].slope*w;
  let a=0, b=pace.length-1;
  while (b>a+1) {
    const mid=(a+b)>>1;
    if (time(mid)<=t) a=mid;
    else b=mid;
  }
  // Invert the local quadratic without subtracting two similar roots.
  const x = pace[a][0], dt = t-time(a), v=slope(a);
  const change = (slope(b)-v)/(pace[b][0]-x);
  return x + 2*dt/(v+Math.sqrt(v*v+2*change*dt));
}
