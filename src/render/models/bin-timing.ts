import type { LidStroke } from './bin-lift.ts';
import { CONFIG } from '../../sim/config.ts';

// Phase and relative time spent per unit phase, calibrated on the
// fastest retrieval and a five-second lift. The fast column protects
// door speed and roller acceleration. With more time, the long wrist
// arcs and the grip transfers get a larger share of the movement.
const pace = [
  // Reach, raise the lid and let the free arm fall beside the jacket.
  [0.000, 1.88, 4.90], [0.015, 3.49, 7.96], [0.029, 3.83, 9.02],
  [0.040, 4.63, 10.65], [0.048, 4.07, 9.47], [0.056, 2.76, 6.77],
  [0.064, 2.17, 5.17], [0.072, 1.51, 3.63], [0.094, 1.66, 2.79],
  [0.116, 2.61, 2.61], [0.142, 2.62, 3.45], [0.164, 2.24, 5.28],
  [0.176, 2.24, 5.25], [0.189, 2.40, 5.48], [0.199, 2.18, 5.13],
  [0.213, 2.14, 5.32], [0.226, 2.81, 6.52], [0.241, 3.11, 7.13],
  [0.249, 2.95, 6.81], [0.264, 2.54, 5.88], [0.278, 2.11, 4.84],
  [0.290, 1.91, 3.70],
  // Floor to shoulder, change grips and clear the seat.
  [0.302, 4.53, 4.30], [0.317, 4.40, 5.10], [0.332, 3.89, 6.68],
  [0.345, 4.50, 8.86], [0.365, 5.14, 5.68], [0.389, 4.62, 4.71],
  [0.412, 4.22, 4.53], [0.432, 4.59, 5.68], [0.442, 2.59, 5.68],
  [0.452, 2.39, 4.46], [0.455, 3.56, 3.72], [0.477, 2.97, 2.96],
  [0.512, 2.58, 2.61], [0.528, 3.15, 3.09], [0.546, 3.50, 3.55],
  // Tip the case and clear the lip.
  [0.563, 1.75, 4.05], [0.583, 2.51, 5.78], [0.599, 4.87, 5.50],
  [0.617, 3.99, 4.15], [0.636, 4.22, 4.29], [0.652, 4.81, 4.79],
  // Slip off the lower corner, push the case home and reach for the door.
  [0.678, 1.79, 2.63], [0.692, 2.24, 2.36], [0.708, 2.70, 2.77],
  [0.726, 2.80, 3.88], [0.739, 2.68, 5.65], [0.753, 2.37, 5.23],
  [0.771, 1.60, 3.68], [0.788, 1.31, 3.54], [0.801, 2.30, 5.57],
  [0.812, 3.52, 7.99], [0.827, 2.72, 6.78],
  // Swing the door, latch it and drop the wrist.
  [0.840, 2.91, 6.78], [0.852, 2.91, 6.69], [0.863, 2.52, 4.74],
  [0.882, 2.93, 3.47], [0.902, 2.73, 4.15], [0.918, 1.99, 3.69],
  [0.932, 1.72, 4.41], [0.943, 2.17, 6.18], [0.958, 4.78, 11.00],
  [0.972, 4.03, 9.36], [0.988, 1.51, 4.66], [1.000, 1.31, 3.42],
] as const;

const fast = CONFIG.turnaround.cabin.retrieve[0];
const normal = CONFIG.turnaround.cabin.quickStow[1];
export const BIN_ACTION = CONFIG.turnaround.cabin.binAction;

// Integrate the linearly varying pace. Blending elapsed times at
// common phases keeps both profiles strictly increasing and gives
// every point of the path the same velocity on either side of a key.
// Coming off the aircraft, turn straight towards the aisle once
// the handle is extended. Only the first person reaches for the
// spring. Redistribute that time across the remaining actions.
function schedule(column: 1 | 2, lid: LidStroke) {
  const times = [0];
  const slopes = pace.map(k => {
    const v = k[column], phase = k[0];
    if (lid === 'both') return v;
    if (phase <= .142) return Math.max(column === 1 ? 1.45 : 2.5, v * .52);
    if (phase < .22) return v * .84;
    if (phase < .943 && phase > .852 && lid === 'none') return v * .67;
    return v;
  });
  for (let i=1; i<pace.length; i++) {
    times.push(times[i-1] + (pace[i][0]-pace[i-1][0])*(slopes[i]+slopes[i-1])/2);
  }
  const span = times[times.length-1];
  return times.map((v,i)=>({ time:v/span, slope:slopes[i]/span }));
}
function profiles(lid: LidStroke) {
  return { quick: schedule(1, lid), ordinary: schedule(2, lid) };
}
const clocks = { both: profiles('both'), raise: profiles('raise'), none: profiles('none') };

/** Elapsed seconds from reaching the row, or seconds remaining before
 * walking away with the roller on arrival. Play the same path in reverse.
 * Longer waits happen with the wheels on the floor before lifting. */
export function binPhase(elapsed: number, duration: number, lid: LidStroke = 'both'): number {
  const { quick, ordinary } = clocks[lid];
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
