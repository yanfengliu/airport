// Pose functions are evaluated at the displayed simulation instant. No deltas
// accumulated by the renderer, so a pause, seek or dropped frame cannot spin
// the hardware independently of the aircraft.
import { fuselageAt, newFuselage } from '../../sim/airfield/path.ts';
import { angleDiff } from '../../shared/geo.ts';
import { mainAxle, rollingDistance } from '../../shared/aircraft-gear.ts';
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

const frame = newFuselage();

/** The lead point advances by v·dt each tick. Sample the reserved curve
 * itself between ticks so the rendered wheels stay tangent throughout a
 * turn. A shortened final step or route handover may invalidate that
 * relationship. Check the previous endpoint before using it. The returned
 * scratch record is valid only until the next call. */
export function taxiSample(a: Aircraft, alpha: number) {
  if (alpha <= 0 || alpha >= 1 || (a.phase !== 'taxiIn' && a.phase !== 'taxiOut' && a.phase !== 'pushback')) return;
  const { path, s, v } = a.mover;
  if (!path || !v || a.mainRoll === a.pmainRoll) return;
  if (!a.curvature && !a.pcurvature && a.heading === a.pheading) return;
  const step = v * CONFIG.dt;
  fuselageAt(path, s - step, frame);
  if (Math.abs(frame.x - a.px) + Math.abs(frame.y - a.py) > 1e-5 || Math.abs(angleDiff(frame.heading, a.pheading)) > 1e-5) return;
  return fuselageAt(path, s - step * (1 - alpha), frame);
}

/** Nose-wheel lateral speed is wheelbase times yaw rate. The signed
 * main-wheel curvature keeps steering and tug aligned in reverse. */
export function noseSteering(a: Aircraft, alpha: number, nose: number, pose: ReturnType<typeof taxiSample>): number {
  const curvature = pose ? pose.turn / pose.travel : a.pcurvature + alpha * (a.curvature - a.pcurvature);
  return Math.atan((nose - mainAxle(a.type)) * curvature);
}

export function aircraftMotion(a: Aircraft, alpha: number, now: number, nose: number) {
  const { phase, visit, type } = a;
  const alt = a.palt + alpha*(a.alt-a.palt);
  const { dt } = CONFIG;
  const elapsed = now-visit.airborneAt;
  const landing = now-visit.landedAt;
  const push = now-visit.offBlockAt;
  const s = a.mover.s - (1-alpha)*a.mover.v*dt;
  const pose = taxiSample(a, alpha);
  const steer = noseSteering(a, alpha, nose, pose);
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
  let roll = 0, departure = 0;
  if (phase === 'takeoff') {
    roll = a.speed/accel - dt*(1-alpha);
    departure = a.speed*((a.speed/accel+dt)/2-dt*(1-alpha));
  } else if (phase === 'climb' && Number.isFinite(elapsed)) {
    const duration = dt*Math.ceil((type.vRot + CONFIG.climb.liftOffOverRotation)/(accel*dt));
    roll = duration + elapsed;
    departure = duration*accel*((duration+dt)/2 + elapsed-run(elapsed,2.2));
  }
  let travel = a.pmainRoll + alpha * (a.mainRoll - a.pmainRoll) + departure;
  let noseTravel = a.pnoseRoll + alpha * (a.noseRoll - a.pnoseRoll) + departure;
  let groundYaw = a.pgroundYaw + alpha * (a.groundYaw - a.pgroundYaw);
  if (pose) {
    // Fractional tick, using the same signed rolling chord as the simulation.
    const turn = angleDiff(pose.heading, a.pheading);
    const d = rollingDistance(pose.x - a.px, pose.y - a.py, a.pheading, turn);
    travel = a.pmainRoll + d;
    noseTravel = a.pnoseRoll + Math.sign(d) * Math.hypot(d, (nose - mainAxle(type)) * turn);
    groundYaw = a.pgroundYaw + turn;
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
  return { gear, flap, spoilers, travel, noseTravel, groundYaw, steer, coast, start, power: run(roll,5),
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
export function wheelAngle(m: AircraftMotion, radius: number, nose: boolean, row: number, z = 0) {
  const since = m.touchdown - (nose ? noseDown : row ? CONFIG.dt : 0);
  if (since <= 0) return 0;
  const ramp = .22;
  // In a turn the outside tyres travel farther. A steered nose pair also
  // rolls around its own swivel, including while the aircraft is stopped.
  const distance = nose ? m.noseTravel + z * (m.groundYaw + m.steer) : m.travel + z * m.groundYaw;
  if (since >= ramp) return -distance/radius;
  const phase = (distance + (.5*ramp-since)*m.speed)/radius;
  const remainder = phase - Math.floor(phase/(Math.PI*2))*Math.PI*2;
  return -run(since,ramp)*m.speed/radius - ease(since/ramp)*remainder;
}

export function fanAngle(m: AircraftMotion, radius: number, motor: number, plane: number) {
  const idle = 10.7/Math.max(.8,radius);
  const start = run(m.start-5-motor*3.5,18);
  const revs = idle*(m.coast+start+2.3*m.power);
  return plane*1.51 + motor*2.09 + Math.PI*2*(revs-Math.floor(revs));
}
