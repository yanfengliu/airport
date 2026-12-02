// What aircraft do near the ground, step by step, and the measures a pilot would know them by: the
// sink rate down the glide path and through the flare, how hard the wheels touch and where, how
// fast the nose comes down, when a take-off rotates and lifts off, how steeply it climbs. Read off
// a simulation as it runs, for test/flight-profile.test.ts and tools/studies/flights.ts.

import type { Aircraft, Phase } from '../../src/sim/airside/aircraft.ts';
import { CONFIG } from '../../src/sim/config.ts';
import type { AircraftType } from '../../src/sim/fleet.ts';
import type { Sim } from '../../src/sim/sim.ts';

export interface FlightRow {
  t: number;
  phase: Phase;
  alt: number;
  speed: number;
  pitch: number;
  /** Metres to go to the touchdown point on an approach; metres along the runway from its end otherwise. */
  distance: number;
  along: number;
}

export interface FlightLeg {
  aircraft: number;
  flight: string;
  type: AircraftType;
  kind: 'landing' | 'takeoff' | 'goAround';
  runwayEnd: string;
  /** Metres from the runway's end to its landing threshold. */
  displaced: number;
  rows: FlightRow[];
}

/** Height below which an approach is recorded, and above which a climb no longer is. */
const RECORD_BELOW = 150;
const RECORD_UP_TO = 450;
/** Seconds of the roll-out kept after the wheels touch. */
const ROLL_KEPT = 14;

const row = (a: Aircraft, t: number): FlightRow => ({ t, phase: a.phase, alt: a.alt, speed: a.speed, pitch: a.pitch, distance: a.distance, along: a.along });

/**
 * Run `sim` for `seconds` and return every landing, go-around and take-off that was flown whole
 * within them: from 150 m up on the approach to a few seconds into the roll-out, and from the
 * start of the take-off roll to 450 m up.
 */
export function logFlights(sim: Sim, seconds: number, each?: (sim: Sim) => void): FlightLeg[] {
  const open = new Map<number, FlightLeg>();
  const done: FlightLeg[] = [];
  const steps = Math.round(seconds / CONFIG.dt);
  for (let i = 0; i < steps; i += 1) {
    sim.step();
    each?.(sim);
    for (const a of sim.airside.aircraft) {
      let leg = open.get(a.id);
      const arriving = a.phase === 'approach' && a.alt <= RECORD_BELOW;
      if (!leg && (arriving || a.phase === 'takeoff')) {
        const info = sim.airside.net.runwayEnds.get(a.runwayEnd)!;
        leg = { aircraft: a.id, flight: arriving ? a.visit.rotation.arrFlight : a.visit.rotation.depFlight, type: a.type, kind: arriving ? 'landing' : 'takeoff', runwayEnd: a.runwayEnd, displaced: info.end.displaced, rows: [] };
        // A leg met part-way through, as at the start of the run, is not a whole one.
        if (arriving && a.alt < RECORD_BELOW - 10) continue;
        if (!arriving && a.speed > 5) continue;
        open.set(a.id, leg);
      }
      if (!leg) continue;
      if (a.phase === 'goAround') leg.kind = 'goAround';
      const flying = a.phase === 'approach' || a.phase === 'landing' || a.phase === 'goAround' || a.phase === 'takeoff' || a.phase === 'climb';
      if (flying) leg.rows.push(row(a, sim.time));
      const touched = leg.rows.find((r) => r.phase === 'landing');
      const over = !flying || (leg.kind !== 'landing' && a.alt > RECORD_UP_TO) || (touched !== undefined && sim.time - touched.t >= ROLL_KEPT);
      if (over) {
        open.delete(a.id);
        // A landing is whole once it has rolled out for a while or turned off; the others once they are high.
        const whole = leg.kind === 'landing' ? touched !== undefined : a.alt > RECORD_UP_TO;
        if (whole) done.push(leg);
      }
    }
  }
  return done;
}

const DT = CONFIG.dt;
const DEG = 180 / Math.PI;

/** Rate of climb over the step that ends at row `i`, m/s. */
const climbAt = (rows: readonly FlightRow[], i: number): number => (rows[i].alt - rows[i - 1].alt) / DT;

/**
 * The hardest the path of a leg bends up or down while in the air, m/s², and the fastest the nose
 * moves, rad/s. The step in which the wheels touch is left out of the first: what the gear takes
 * up there is the touchdown's sink rate, measured on its own.
 */
export function limitsOf(leg: FlightLeg): { verticalAccel: number; pitchRate: number; accel: number } {
  const rows = leg.rows;
  let verticalAccel = 0;
  let pitchRate = 0;
  let accel = 0;
  for (let i = 1; i < rows.length; i += 1) {
    pitchRate = Math.max(pitchRate, Math.abs(rows[i].pitch - rows[i - 1].pitch) / DT);
    accel = Math.max(accel, Math.abs(rows[i].speed - rows[i - 1].speed) / DT);
    if (i < 2) continue;
    const landed = rows[i].alt === 0 && rows[i - 1].alt > 0;
    if (!landed) verticalAccel = Math.max(verticalAccel, Math.abs(climbAt(rows, i) - climbAt(rows, i - 1)) / DT);
  }
  return { verticalAccel, pitchRate, accel };
}

export interface LandingMeasures {
  /** Sink rate of the glide path at this aircraft's speed, and the fastest it sank in the last 100 m, m/s. */
  glideSink: number;
  maxSink: number;
  /** True if the sink rate only ever fell once the flare had begun. */
  flareEases: boolean;
  /** Height at which the flare began, metres, and how long it lasted, seconds. */
  flareHeight: number;
  flareSeconds: number;
  /** Sink rate over the last whole step in the air, and over the step the wheels touched in, m/s. */
  lastSink: number;
  touchSink: number;
  /** Speed, m/s, and nose-up attitude, degrees, as the wheels touched. */
  touchSpeed: number;
  touchPitch: number;
  /** Metres beyond the landing threshold at which the wheels touched, and the height it was crossed at. */
  touchBeyondThreshold: number;
  thresholdHeight: number;
  /** Seconds from the wheels touching until the nose was down. */
  noseDownSeconds: number;
  /** Mean slowing over the eight seconds after the nose was down, m/s². */
  braking: number;
}

export function landingMeasures(leg: FlightLeg): LandingMeasures {
  const rows = leg.rows;
  const td = rows.findIndex((r) => r.phase === 'landing');
  const tan = Math.tan(CONFIG.approach.glideSlope);
  const from = rows.findIndex((r) => r.alt <= 100);
  let maxSink = 0;
  let flareStart = td;
  let flareEases = true;
  for (let i = Math.max(1, from); i < td; i += 1) {
    const sink = -climbAt(rows, i);
    maxSink = Math.max(maxSink, sink);
    // The flare has begun once the sink rate is clearly below the glide path's.
    if (flareStart === td && sink < rows[i].speed * tan * 0.97) flareStart = i;
    if (flareStart !== td && i > flareStart && sink > -climbAt(rows, i - 1) + 1e-6) flareEases = false;
  }
  const beyond = CONFIG.approach.touchdownBeyondThreshold;
  // Height crossing the threshold: between the two rows either side of it.
  const after = rows.findIndex((r) => r.phase === 'approach' && r.distance <= beyond);
  const a = rows[after - 1];
  const b = rows[after];
  const thresholdHeight = a.alt + ((b.alt - a.alt) * (a.distance - beyond)) / (a.distance - b.distance);
  const flat = rows.findIndex((r, i) => i >= td && r.pitch === 0);
  const braked = rows[Math.min(rows.length - 1, flat + Math.round(8 / DT))];
  return {
    glideSink: rows[Math.max(1, from)].speed * tan,
    maxSink,
    flareEases,
    flareHeight: rows[flareStart - 1].alt,
    flareSeconds: (td - flareStart + 1) * DT,
    lastSink: -climbAt(rows, td - 1),
    touchSink: rows[td - 1].alt / DT,
    touchSpeed: rows[td].speed,
    touchPitch: rows[td].pitch * DEG,
    touchBeyondThreshold: rows[td].along - leg.displaced,
    thresholdHeight,
    noseDownSeconds: (flat - td) * DT,
    braking: (rows[flat].speed - braked.speed) / (braked.t - rows[flat].t),
  };
}

export interface TakeoffMeasures {
  /** Seconds and metres from the start of the roll to the wheels leaving the ground. */
  rollSeconds: number;
  rollMetres: number;
  /** Speed at which the nose began to rise, and at which the wheels left the ground, m/s. */
  rotateSpeed: number;
  liftOffSpeed: number;
  /** Nose-up attitude as the wheels left the ground, and the most in the climb, degrees. */
  liftOffPitch: number;
  maxPitch: number;
  /** Rate of climb once steady, m/s; the speed then; and the climb's gradient, height gained over ground covered. */
  climbRate: number;
  climbSpeed: number;
  gradient: number;
  /** Rate of climb over the first step off the ground, m/s. */
  firstClimb: number;
}

export function takeoffMeasures(leg: FlightLeg): TakeoffMeasures {
  const rows = leg.rows;
  const lift = rows.findIndex((r) => r.alt > 0);
  const rotate = rows.findIndex((r) => r.pitch > 0);
  const last = rows.length - 1;
  const mid = rows.findIndex((r) => r.alt >= 150);
  return {
    rollSeconds: rows[lift - 1].t - rows[0].t + DT,
    rollMetres: rows[lift - 1].along - rows[0].along,
    rotateSpeed: rows[rotate].speed,
    liftOffSpeed: rows[lift - 1].speed,
    liftOffPitch: rows[lift - 1].pitch * DEG,
    maxPitch: Math.max(...rows.map((r) => r.pitch)) * DEG,
    climbRate: climbAt(rows, last),
    climbSpeed: rows[last].speed,
    gradient: (rows[last].alt - rows[mid].alt) / (rows[last].along - rows[mid].along),
    firstClimb: climbAt(rows, lift),
  };
}

export interface GoAroundMeasures {
  /** Height at which it was called, the lowest it reached after, and the seconds until it was climbing. */
  calledAt: number;
  lowest: number;
  secondsToClimb: number;
  /** True if it never sank again once it had begun to climb. */
  keepsClimbing: boolean;
}

export function goAroundMeasures(leg: FlightLeg): GoAroundMeasures {
  const rows = leg.rows;
  // The first row of the go-around is the step it was called in, at the height it was called at.
  const call = rows.findIndex((r) => r.phase === 'goAround');
  let lowest = rows[call].alt;
  let climbing = -1;
  let keepsClimbing = true;
  for (let i = call + 1; i < rows.length; i += 1) {
    lowest = Math.min(lowest, rows[i].alt);
    const climb = climbAt(rows, i);
    if (climbing === -1 && climb > 0) climbing = i;
    else if (climbing !== -1 && climb < 0) keepsClimbing = false;
  }
  return { calledAt: rows[call].alt, lowest, secondsToClimb: (climbing - call) * DT, keepsClimbing };
}
