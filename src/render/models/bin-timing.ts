import type { LidStroke } from './bin-lift.ts';
import { CONFIG } from '../../sim/config.ts';

// Phase and relative time spent per unit phase, calibrated on the
// fastest retrieval and a five-second lift. The fast column protects
// door speed and roller acceleration. With more time, the long wrist
// arcs and the grip transfers get a larger share of the movement.
const pace = [
  // Seconds per unit of phase at the fast and normal durations.
  // Phase      Stow            Raise lid        Already open
  // Reach, raise the lid and let the free arm fall beside the jacket.
  [0.000,  3.025,  4.671,  1.813,  2.429,  1.972,  2.634],
  [0.015,  5.155,  7.589,  2.654,  3.945,  2.886,  4.279],
  [0.029,  5.773,  8.599,  2.761,  4.471,  3.232,  4.849],
  [0.040,  6.876, 10.153,  2.761,  4.471,  3.849,  5.725],
  [0.048,  6.088,  9.028,  2.761,  4.471,  3.408,  5.091],
  [0.056,  4.270,  6.454,  1.766,  3.355,  2.399,  3.639],
  [0.064,  3.295,  4.929,  1.766,  2.191,  2.034,  2.779],
  [0.072,  2.049,  3.461,  1.766,  2.191,  1.951,  2.584],
  [0.094,  2.049,  2.600,  1.766,  2.191,  1.951,  2.584],
  [0.116,  2.582,  2.518,  1.766,  2.191,  1.951,  2.584],
  [0.142,  2.847,  3.289,  1.766,  2.191,  1.951,  2.584],
  [0.164,  3.284,  5.034,  2.731,  4.203,  3.055,  4.585],
  [0.176,  3.284,  5.005,  2.731,  4.203,  3.044,  4.559],
  [0.189,  3.284,  5.005,  2.731,  4.203,  3.208,  4.687],
  [0.199,  3.284,  4.891,  2.731,  4.107,  2.970,  4.455],
  [0.213,  3.339,  5.072,  2.778,  4.259,  3.020,  4.620],
  [0.226,  4.196,  6.216,  4.154,  6.215,  4.517,  6.740],
  [0.241,  4.391,  6.797,  4.347,  6.796,  4.961,  7.371],
  [0.249,  4.391,  6.492,  4.347,  6.491,  4.726,  7.040],
  [0.264,  3.787,  5.606,  3.749,  5.605,  4.077,  6.079],
  [0.278,  3.128,  4.614,  3.096,  4.613,  3.367,  5.004],
  [0.290,  2.556,  3.527,  2.527,  3.527,  2.749,  3.825],
  // Floor to shoulder, change grips and clear the seat.
  [0.302,  4.506,  4.506,  4.506,  4.506,  4.552,  4.506],
  [0.317,  4.500,  4.862,  4.434,  4.861,  4.827,  5.272],
  [0.332,  4.858,  6.368,  4.800,  6.367,  5.222,  6.906],
  [0.345,  6.079,  8.447,  6.011,  8.445,  6.538,  9.159],
  [0.365,  5.144,  5.415,  5.068,  5.414,  5.517,  5.872],
  [0.389,  4.464,  4.490,  4.448,  4.489,  4.785,  4.869],
  [0.412,  4.169,  4.319,  4.107,  4.318,  4.471,  4.683],
  [0.432,  4.506,  5.415,  4.506,  5.414,  5.194,  5.872],
  [0.442,  3.734,  5.415,  3.695,  5.414,  4.018,  5.872],
  [0.452,  3.129,  4.252,  3.093,  4.251,  3.365,  4.611],
  [0.455,  3.476,  3.496,  3.469,  3.496,  3.727,  3.846],
  [0.477,  2.867,  2.865,  2.870,  2.865,  3.047,  3.060],
  [0.512,  2.515,  2.515,  2.515,  2.515,  2.664,  2.698],
  [0.528,  2.994,  2.985,  2.986,  2.985,  3.210,  3.194],
  [0.546,  3.456,  3.459,  3.459,  3.459,  3.617,  3.670],
  // Tip the case and clear the lip.
  [0.563,  2.609,  3.861,  2.583,  3.860,  2.808,  4.187],
  [0.583,  3.730,  5.510,  3.692,  5.509,  4.015,  5.975],
  [0.599,  4.922,  5.243,  4.849,  5.242,  5.280,  5.686],
  [0.617,  3.888,  3.956,  3.829,  3.956,  4.169,  4.290],
  [0.636,  4.072,  4.090,  4.009,  4.089,  4.366,  4.435],
  [0.652,  4.844,  4.844,  4.844,  4.844,  4.932,  4.952],
  // Slip off the lower corner, push the case home and reach for the door.
  [0.678,  2.056,  2.250,  2.029,  2.249,  2.208,  2.719],
  [0.692,  2.187,  2.250,  2.188,  2.249,  2.354,  2.440],
  [0.708,  2.616,  2.586,  2.615,  2.586,  2.804,  2.864],
  [0.726,  3.094,  3.699,  3.079,  3.698,  3.351,  4.011],
  [0.739,  3.094,  4.986,  3.079,  4.985,  4.058,  5.841],
  [0.753,  3.094,  4.986,  3.079,  4.985,  3.691,  5.407],
  [0.771,  2.159,  3.508,  2.352,  3.508,  2.557,  3.804],
  [0.788,  2.159,  3.375,  2.139,  3.374,  2.325,  3.660],
  [0.801,  3.529,  5.310,  3.494,  5.309,  3.799,  5.758],
  [0.812,  5.184,  7.617,  5.131,  7.616,  5.580,  8.260],
  [0.827,  5.442,  8.273,  7.747, 11.374,  4.578,  7.009],
  // Swing the door, latch it and drop the wrist.
  [0.840,  5.823,  8.273,  7.951, 11.374,  4.690,  7.009],
  [0.852,  5.823,  8.164,  7.887, 11.223,  4.650,  6.916],
  [0.863,  4.242,  5.784,  6.079,  7.952,  3.564,  4.900],
  [0.882,  3.044,  3.308,  5.883,  6.667,  3.247,  3.587],
  [0.902,  3.191,  3.956,  5.883,  6.962,  3.428,  4.290],
  [0.918,  3.668,  4.538,  5.869,  6.962,  3.940,  4.921],
  [0.932,  4.859,  5.423,  5.157,  7.398,  4.097,  5.881],
  [0.943,  4.859,  7.423,  5.157,  8.011,  5.606,  8.689],
  [0.958,  8.947, 13.213,  9.920, 14.259, 10.788, 15.465],
  [0.972,  7.587, 11.243,  8.410, 12.133,  9.147, 13.160],
  [0.988,  3.431,  5.598,  3.786,  6.041,  4.116,  6.552],
  [1.000,  2.659,  4.108,  2.942,  4.433,  3.199,  4.808],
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
function schedule(column: number) {
  const times = [0];
  const slopes = pace.map(k => k[column]);
  for (let i=1; i<pace.length; i++) {
    times.push(times[i-1] + (pace[i][0]-pace[i-1][0])*(slopes[i]+slopes[i-1])/2);
  }
  const span = times[times.length-1];
  return times.map((v,i)=>({ time:v/span, slope:slopes[i]/span }));
}
function profiles(first: number) {
  return { quick: schedule(first), ordinary: schedule(first+1) };
}
const clocks = { both: profiles(1), raise: profiles(3), none: profiles(5) };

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
