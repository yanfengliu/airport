// Pose functions are evaluated at the displayed simulation instant. No deltas
// accumulated by the renderer, so a pause, seek or dropped frame cannot spin
// the hardware independently of the aircraft.
import { pointAt } from '../../sim/airfield/path.ts';
import type { Aircraft } from '../../sim/airside/aircraft.ts';
import { approachPitch } from '../../sim/airside/flight.ts';
import { CONFIG } from '../../sim/config.ts';

function ease(u: number) {
  return u <= 0 ? 0 : u >= 1 ? 1 : u*u*(3-2*u);
}

/** Integral of a smooth start from standstill to unit angular velocity. */
function run(t: number, duration: number) {
  if (t <= 0) return 0;
  if (t >= duration) return t-duration*.5;
  const f = t/duration;
  return t*f*f*(1-.5*f);
}

const before = { x: 0, y: 0, heading: 0 }, after = { ...before };
function steering(a: Aircraft, alpha: number, s: number, nose: number) {
  const path = a.mover.path;
  if (!path) return 0;
  const reverse = path.shape.reversing;
  const at = s - path.shape.front - (a.type.length/2 + (reverse ? nose : -nose));
  pointAt(path, at-3, before);
  pointAt(path, at+3, after);
  const turn = a.heading-a.pheading;
  const heading = a.pheading + alpha*Math.atan2(Math.sin(turn),Math.cos(turn));
  const axis = Math.atan2(after.y-before.y,after.x-before.x) + (reverse ? Math.PI : 0) - heading;
  return Math.max(-1.12, Math.min(1.12, Math.atan2(Math.sin(axis),Math.cos(axis))));
}

export function aircraftMotion(a: Aircraft, alpha: number, now: number, nose: number) {
  const { phase, visit, type } = a;
  const alt = a.palt + alpha*(a.alt-a.palt);
  const { dt } = CONFIG;
  const elapsed = now-visit.airborneAt;
  const landing = now-visit.landedAt;
  const push = now-visit.offBlockAt;
  const s = a.mover.s - (1-alpha)*a.mover.v*dt;
  const taxi = phase === 'taxiIn' || phase === 'taxiOut' || phase === 'pushback';
  const steer = taxi ? steering(a,alpha,s,nose) : 0;
  let gear = 0, flap = 0, spoilers = 0;
  // 0 is down, 1 is stowed. The gear must remain extended until the aircraft
  // has left the runway. Heavy trucks and doors take longer to cycle.
  if (phase === 'approach') {
    gear = ease((alt-490)/65);
    flap = 1 - .73*ease((alt-250)/700);
  } else if (phase === 'goAround') {
    gear = a.climb > 0 ? ease((alt-72)/85) : 0;
    flap = 1 - ease((alt-65)/380);
  } else if (phase === 'landing' || phase === 'taxiIn') {
    const exit = phase === 'taxiIn' && a.mover.path ? s-a.mover.path.origin : 0;
    flap = 1-ease((exit-50)/140);
    if (Number.isFinite(landing)) spoilers = ease(landing/.92)*(1-ease((landing-20)/10))*(1-ease(exit/75));
  } else if (phase === 'climb') {
    const cycle = type.body === 'super' ? 12 : type.body === 'wide' ? 9 : 7.5;
    gear = Number.isFinite(elapsed) ? ease((elapsed-1.4)/cycle) : ease((alt-3)/100);
    flap = .38*(1-ease((alt-300)/300));
  } else if (phase === 'takeoff' || phase === 'lineUp') {
    flap = .38;
  } else if (phase === 'taxiOut' || phase === 'starting' || phase === 'pushback') {
    flap = Number.isFinite(push) ? .38*ease((push-15)/15) : .38;
  }

  // Takeoff speed is advanced by one acceleration step before each position
  // update. Its arithmetic series gives exact ground travel including the
  // partial displayed tick. Coast down under the wheel brakes after lift.
  const accel = CONFIG.runway.takeoffAccel[type.body];
  let roll = 0, travel = 0;
  if (phase === 'takeoff') {
    roll = a.speed/accel - dt*(1-alpha);
    travel = a.speed*((a.speed/accel+dt)/2-dt*(1-alpha));
  } else if (phase === 'climb' && Number.isFinite(elapsed)) {
    const duration = dt*Math.ceil((type.vRot + CONFIG.climb.liftOffOverRotation)/(accel*dt));
    roll = duration + elapsed;
    travel = duration*accel*((duration+dt)/2 + elapsed-run(elapsed,2.2));
  } else if (phase === 'landing' && landing > 0) {
    travel = a.along + a.distance - CONFIG.approach.touchdownBeyondThreshold - a.speed*dt*(1-alpha);
  } else if (taxi || phase === 'parked' || phase === 'starting' || phase === 'lineUp') {
    travel = a.reversing ? -s : s;
  }
  // Keep the final rotor phase at rest throughout the turnaround. Ground
  // idle resumes with a stagger during pushback. Full thrust spools in on the roll.
  const shut = now-visit.onBlockAt;
  const coast = Number.isFinite(shut) ? now-run(shut,24) : phase === 'parked' ? 0 : now;
  const start = Number.isFinite(push) ? push : 0;
  // A truck lands on its aft axle first, then the rest of it settles under
  // load. On departure it follows the pavement until the strut unloads.
  const load = phase === 'landing' && Number.isFinite(landing) ? ease(landing/dt)
    : phase === 'takeoff' ? 1 : phase === 'climb' && Number.isFinite(elapsed) ? 1-ease(elapsed/1.4) : 0;
  return { gear, flap, spoilers, travel, steer, coast, start, power: run(roll,5),
    load, touchdown: phase === 'landing' && Number.isFinite(landing) ? landing : Infinity, speed: a.speed };
}

export type AircraftMotion = ReturnType<typeof aircraftMotion>;

// The final pitch increment in flyApproach is clamped by distance zero.
// The nose wheels settle on the first tick that reaches level attitude.
const noseDown = CONFIG.dt*Math.ceil(approachPitch(0)/(CONFIG.flight.derotation*CONFIG.dt));

/** Match the roll phase to distance travelled on the ground. While a wheel
 * spins up use the arbitrary phase offset (e.g. a displaced threshold) only
 * modulo one turn, never as metres of extra travel. The transfer fits inside
 * one tick so the linear velocity is constant during it. */
export function wheelAngle(m: AircraftMotion, radius: number, nose: boolean, row: number) {
  const since = m.touchdown - (nose ? noseDown : row ? CONFIG.dt : 0);
  if (since <= 0) return 0;
  const ramp = .22;
  if (since >= ramp) return -m.travel/radius;
  const phase = (m.travel + (.5*ramp-since)*m.speed)/radius;
  const remainder = phase - Math.floor(phase/(Math.PI*2))*Math.PI*2;
  return -run(since,ramp)*m.speed/radius - ease(since/ramp)*remainder;
}

export function fanAngle(m: AircraftMotion, radius: number, motor: number, plane: number) {
  const idle = 10.7/Math.max(.8,radius);
  const start = run(m.start-5-motor*3.5,18);
  const revs = idle*(m.coast+start+2.3*m.power);
  return plane*1.51 + motor*2.09 + Math.PI*2*(revs-Math.floor(revs));
}
