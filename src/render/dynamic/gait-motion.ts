// Foot placement in the terminal. Keep a world-space mark from heel
// contact to toe off. Vary the step length with the walker and speed,
// then refit the knee and ankle to the ground. Never move the simulated
// traveller or derive motion from the wall clock.
import { Matrix4, Quaternion, Vector3 } from 'three';
import { CabinRig, ease, readBone, writeBone } from '../models/cabin-rig.ts';
import type { Model } from '../models/library.ts';
import type { QueueTow } from './queue-formation.ts';

export interface GroundSample {
  key: number;
  time: number;
  x: number;
  y: number;
  face: number;
  size: number;
  clip: string;
  phase: number;
  speed: number;
  stride: number;
  walking: boolean;
  running: boolean;
  style?: string;
  /** A tighter grip in the roped part of a queue, with the roller more upright. */
  tow?: QueueTow;
}

function wrapped(a: number): number { return Math.atan2(Math.sin(a), Math.cos(a)); }
function cycle(q: number): number { return q - Math.floor(q); }

class Footprint {
  x = 0;
  y = 0;
  face = 0;
  pitch = 0;
  lift = 0;

  copy(p: Footprint) {
    this.x = p.x; this.y = p.y; this.face = p.face;
    this.pitch = p.pitch; this.lift = p.lift;
  }

  mark(p: GroundSample, width: number, ahead: number, heading: number, spread: number) {
    const c = Math.cos(heading), s = Math.sin(heading);
    this.x = p.x + c * ahead - s * width;
    this.y = p.y + s * ahead + c * width;
    this.face = heading + spread;
    this.pitch = this.lift = 0;
  }

  between(from: Footprint, to: Footprint, u: number) {
    this.mix(from, to, u * u * u * (10 + u * (-15 + 6 * u)));
  }

  mix(from: Footprint, to: Footprint, w: number) {
    this.x = from.x + (to.x - from.x) * w;
    this.y = from.y + (to.y - from.y) * w;
    this.face = from.face + wrapped(to.face - from.face) * w;
    this.pitch = from.pitch * (1 - w);
    this.lift = from.lift * (1 - w);
  }
}

class Step {
  readonly anchor = new Footprint();
  readonly goal = new Footprint();
  readonly current = new Footprint();
  readonly side: number;
  phase = 0;
  duty = .6; // Ordinary stance is about three fifths of the gait cycle.
  delay = 0;
  readonly momentum = new Footprint();

  constructor(side: number) { this.side = side; }

  plant(p: GroundSample, length: number) {
    this.current.mark(p, this.side * .135 * length, this.side * .05 * length, p.face, this.side * .081);
    this.goal.copy(this.current); this.anchor.copy(this.current);
  }

  settle(since: number) {
    const t = Math.max(0, Math.min(1, (since - this.delay) / .215));
    this.current.between(this.anchor, this.goal, t);
    const carry = .215 * t * Math.max(0, 1 - 2 * t) ** 2;
    this.current.x += this.momentum.x * carry;
    this.current.y += this.momentum.y * carry;
    this.current.pitch += this.momentum.pitch * carry;
    const d = Math.hypot(this.goal.x - this.anchor.x, this.goal.y - this.anchor.y);
    this.current.lift += Math.min(.056, .29 * d) * Math.sin(t * Math.PI) ** 1.37;
  }

  move(p: GroundSample, length: number, stride: number, f: number, heading: number,
    initial: boolean, start: boolean, dt: number, jog: number) {
    // Choose support duration on landing. A change of pace mid-swing
    // must never rewind the foot to its previous heel strike.
    if (initial || start || f < this.phase) this.duty = .60 - .265 * jog;
    const duty = this.duty;
    const ahead = .214 - .074 * jog;
    const width = this.side * (.102 - .021 * (p.tow?.weight ?? 0)) * length;
    const footTurn = this.side * .062;
    const at = this.current;
    if (initial) {
      this.anchor.mark(p, width, (ahead - f) * stride, heading, footTurn);
    }
    if (!initial && !start && f < this.phase) this.anchor.copy(this.goal);
    const last = this.phase;
    this.phase = f;
    const heel = .235 - .095 * jog, roll = .88 + .01 * jog;
    if (f < duty) {
      at.copy(this.anchor);
      at.pitch = -heel * (1 - ease(f / .095)) + roll * ease((f / duty - .57) / .43);
      at.lift = 0;
    } else {
      // Aim beyond the current position to where this shoe should be
      // when the body catches up. Preserve the planted mark until then.
      const u = (f - duty) / (1 - duty);
      if (initial || start || last < duty) this.goal.mark(p, width, (1 + ahead - f) * stride, heading, footTurn);
      else {
        // Ease into a new heading through mid-swing. Preserve the final
        // landing mark before the heel comes down, even on a sharp turn.
        const v = ((last + f) * .5 - duty) / (1 - duty);
        const rate = 54 * (1 - ease((v - .71) / .22));
        at.mark(p, width, (1 + ahead - f) * stride, heading, footTurn);
        this.goal.mix(this.goal, at, 1 - Math.exp(-rate * dt));
      }
      at.between(this.anchor, this.goal, u);
      at.pitch = roll - (roll + heel) * ease((u - .10) / .74);
      at.lift = (.070 + .135 * jog) * length * Math.sin(Math.PI * u) ** 1.3 * (1 + .3 * Math.sin(2 * Math.PI * u));
    }
  }
}

class Track {
  readonly steps = [new Step(1), new Step(-1)];
  readonly pose: Float32Array;
  readonly previous: Float32Array;
  readonly key: number;
  seen = 0;
  x = 0;
  y = 0;
  face = 0;
  time = -Infinity;
  phase = 0;
  speed = 0;
  turning = 0;
  direction = 0;
  stride = 1;
  changed = -Infinity;
  started = -Infinity;
  settled = -Infinity;
  readonly aim = new Footprint();
  walking = false;
  running = false;
  jog = 0;
  standing = 0;
  clip = '';

  constructor(n: number, key: number) {
    this.pose = new Float32Array(n);
    this.previous = new Float32Array(n);
    this.key = key;
  }

  advance(p: GroundSample, leg: number, model: Model) {
    const dt = p.time - this.time, dx = p.x - this.x, dy = p.y - this.y;
    const moved = Math.hypot(dx, dy);
    const initial = dt < 0 || dt > .3 || moved > Math.min(1.7, .16 + dt * 8) || (dt === 0 && moved > 1e-6);
    // At a turn or a change of pace resolve heading, step length and footfall
    // at the same time scale on a 30 Hz display as at high frame rates.
    const changing = this.clip !== p.clip || Math.abs(this.jog - Number(p.running)) > .003;
    const steering = this.turning > .002 || Math.abs(this.face - p.face) > .002;
    if (!initial && dt > 1 / 90 && this.walking && (changing || steering)) {
      const n = Math.min(8, Math.round(dt * 120)), time = this.time, x = this.x, y = this.y, face = this.face;
      const turn = wrapped(p.face - face);
      const sub = { ...p, walking: true, running: this.running, clip: this.clip };
      for (let i = 1; i < n; i++) {
        sub.time = time + dt * i / n;
        sub.x = x + dx * i / n; sub.y = y + dy * i / n; sub.face = face + turn * i / n;
        this.step(sub, leg, model, false);
      }
    }
    this.step(p, leg, model, initial);
  }

  private step(p: GroundSample, leg: number, model: Model, initial: boolean) {
    const dt = p.time - this.time, dx = p.x - this.x, dy = p.y - this.y, moved = Math.hypot(dx, dy);
    const start = !this.walking && p.walking && !initial;
    // Settle the pelvis over the supporting leg. Release the standing
    // height over the first step instead of dropping as the clip changes.
    // On a transition the previous interval belonged to the old
    // clip. Start the change at its timestamp, at every display rate.
    if (initial) this.standing = Number(!p.walking);
    else if (this.walking === p.walking) {
      this.standing = Math.min(1, Math.max(0, this.standing + dt * (p.walking ? -4.5 : 2)));
    }
    const length = leg * p.size;
    if (initial) {
      this.phase = p.phase;
      this.speed = Math.max(.45, p.speed);
      this.changed = this.started = -Infinity;
    } else {
      if (start) {
        this.started = p.time;
        const first = Math.imul(this.key, 0x9e3779b1) < 0;
        this.phase = (p.running ? .335 : .60) + (first ? 0 : .5);
        this.speed = Math.max(.45, p.speed);
        for (const step of this.steps) step.anchor.copy(step.current);
      } else if (dt > 0 && p.walking) this.speed += (moved / dt - this.speed) * (1 - Math.exp(-dt * 8));
      const shift = p.time - this.settled > .43 && (Math.abs(wrapped(p.face - this.aim.face)) > .44
        || Math.hypot(p.x - this.aim.x, p.y - this.aim.y) > .05);
      if (!p.walking && (this.walking || shift)) {
        // The last display interval can contain the end of a step.
        // Resolve that instant before the raised foot starts to settle.
        if (this.walking && dt > 0) {
          this.phase += moved / this.stride;
          const moving = { ...p, running: this.running, walking: true, clip: this.clip };
          for (const [i, step] of this.steps.entries()) {
            const v = step.momentum;
            v.copy(step.current);
            step.move(moving, length, this.stride, cycle(this.phase + i * .5), this.direction, false, false, dt, this.jog);
            v.x = (step.current.x - v.x) / dt;
            v.y = (step.current.y - v.y) / dt;
            v.pitch = (step.current.pitch - v.pitch) / dt;
          }
          samplePose(model, this, moving);
        } else for (const step of this.steps) step.momentum.x = step.momentum.y = step.momentum.pitch = 0;
        this.settled = p.time;
        this.aim.mark(p, 0, 0, p.face, 0);
        const swing = this.steps[0].phase > this.steps[1].phase ? 0 : 1;
        for (const [i, step] of this.steps.entries()) {
          step.delay = i === swing ? 0 : .215;
          step.anchor.copy(step.current);
          step.goal.mark(p, step.side * .135 * length, step.side * .05 * length, p.face, step.side * .081);
        }
      }
    }
    if (!initial && this.clip !== p.clip) {
      if (this.walking && p.walking) {
        samplePose(model, this, { ...p, clip: this.clip, running: this.running, time: this.time });
      }
      this.previous.set(this.pose);
      this.changed = p.time;
    }
    if (p.walking) {
      const targetRun = Number(p.running);
      this.jog = initial || start ? targetRun : this.jog + (targetRun - this.jog) * (1 - Math.exp(-4 * dt));
      // Reference stride in metres per complete cycle. Vary cadence
      // continuously, including the transition from walking to running.
      const metres = 1.36 + .64 * this.jog, pace = 1.36 + 1.34 * this.jog;
      const natural = metres * Math.pow(length / .81, .68) * Math.sqrt(Math.max(.08, this.speed) / pace) * Math.pow(p.stride, .72);
      const travel = !initial && !start && moved > 1e-5 ? Math.atan2(dy, dx) : p.face;
      if (initial || start) this.direction = p.face;
      const midFace = p.face + .5 * wrapped(this.face - p.face);
      // Small differences are a torso turning to face the route.
      // Reserve the short cornering steps for a real bend.
      const aim = ease((Math.abs(wrapped(travel - midFace)) - .30) / .82);
      const previous = this.turning;
      this.turning = initial || start ? 0 : previous + (aim - previous) * (1 - Math.exp(-(aim > previous ? 11 : 4) * dt));
      const straight = Math.max(length * .73, Math.min(length * (1.96 + .98 * this.jog), natural));
      // A short first step keeps the trailing leg in reach as the walker sets off.
      const ramp = .65 + .35 * ease((p.time - this.started) / .62);
      const before = initial ? 1 : .65 + .35 * ease((this.time - this.started) / .62);
      const stride = straight * ramp * (1 - .52 * this.turning);
      if (!initial && !start) this.phase += moved / (.5 * (stride + straight * before * (1 - .52 * previous)));
      this.stride = stride;
      // In a line the feet turn into the lane before the shoulders.
      // A wide pivot behind the hip would strike the trailing roller.
      const close = p.tow?.weight ?? 0;
      const target = p.face + (.72 + .28 * close) * wrapped(travel - p.face);
      const turn = (7 + 4 * close) * dt;
      this.direction += Math.max(-turn, Math.min(turn, wrapped(target - this.direction)));
      const heading = this.direction;
      for (let i = 0; i < 2; i++) {
        this.steps[i].move(p, length, stride, cycle(this.phase + i * .5), heading, initial, start, dt, this.jog);
        this.steps[i].current.pitch *= ease((p.time - this.started) / .15);
      }
    } else if (initial) {
      for (const step of this.steps) step.plant(p, length);
      this.settled = -Infinity;
      this.aim.mark(p, 0, 0, p.face, 0);
    } else {
      for (const step of this.steps) step.settle(p.time - this.settled);
    }
    this.clip = p.clip;
    this.running = p.running;
    this.walking = p.walking;
    this.time = p.time; this.x = p.x; this.y = p.y; this.face = p.face;
  }
}

// Cyclic cubic interpolation retains a continuous velocity when a pose
// changes rows, including the wrap from the last sample to the first.
function samplePose(model: Model, track: Track, p: GroundSample) {
  // The loaded arm is quiet even on a run. Keep the matching shoulder clip.
  const clips = model.info.poses!;
  const [first, n] = p.clip === 'pullRightRun' && clips.pullRight ? clips.pullRight : clips[p.clip];
  const data = model.poses!, target = track.pose;
  const q = p.walking ? track.phase + (p.running && p.clip !== 'pullRightRun' ? .055 : 0) : p.phase;
  const at = cycle(q) * n, f = Math.floor(at), t = at - f;
  const A = (first + (f + n - 1)%n) * target.length, B = (first + f) * target.length;
  const C = (first + (f + 1)%n) * target.length, D = (first + (f + 2)%n) * target.length;
  const x = -.5 * t * (1 - t) ** 2, y = 1 + t * t * (-2.5 + 1.5 * t);
  const z = .5 * t + t * t * (2 - 1.5 * t), w = -.5 * t * t * (1 - t);
  for (let i = 0; i < target.length; i++) target[i] = data[A + i] * x + data[B + i] * y + data[C + i] * z + data[D + i] * w;
  const weight = ease((p.time - track.changed) / .24);
  if (weight < 1) {
    for (let i = 0; i < target.length; i++) target[i] = track.previous[i] + weight * (target[i] - track.previous[i]);
  }
  return weight;
}

class Leg {
  readonly hip: number;
  readonly upper: number;
  readonly lower: number;
  readonly sole: Vector3[] = [];
  readonly atHip = new Vector3();
  readonly ankle = new Vector3();
  readonly shoe = new Matrix4();
  heel = Infinity;
  toe = -Infinity;

  constructor(model: Model, bind: Vector3[], b: number) {
    this.hip = b;
    this.upper = bind[b + 1].distanceTo(bind[b]);
    this.lower = bind[b + 2].distanceTo(bind[b + 1]);
    const { position, bone } = model.geometry.attributes;
    const edge = new Map<number, number>();
    let floor = Infinity;
    for (let i = 0; i < position.count; i++) {
      const joint = bone.getX(i);
      if (joint !== b + 2 && joint !== b + 3) continue;
      const y = position.getY(i), z = position.getZ(i);
      floor = Math.min(floor, y);
      if (y < (edge.get(z) ?? Infinity)) edge.set(z, y);
    }
    // Pitch is around X. Only the lowest point for each length can touch.
    for (const [z, y] of edge) {
      this.sole.push(new Vector3(0, y, z));
      if (y < floor + .015) { this.heel = Math.min(this.heel, z); this.toe = Math.max(this.toe, z); }
    }
    if (!Number.isFinite(this.toe + this.heel)) throw Error('Missing sole on ' + model.info.id);
  }

  support(p: GroundSample, mark: Footprint, bind: Vector3[], row: Float32Array, dx: number): number {
    // Pivot about the heel during loading and the toe during push-off.
    // Use the lowest material point under this pitch for floor contact.
    const s = Math.sin(p.face), c = Math.cos(p.face);
    const x = ((mark.y - p.y) * c - (mark.x - p.x) * s) / p.size;
    const z = ((mark.x - p.x) * c + (mark.y - p.y) * s) / p.size;
    const yaw = mark.face - p.face, sy = Math.sin(yaw), cy = Math.cos(yaw);
    const sp = Math.sin(mark.pitch), cp = Math.cos(mark.pitch);
    const pivot = mark.pitch < 0 ? this.heel : this.toe;
    let floor = Infinity;
    for (const v of this.sole) floor = Math.min(floor, cp * v.y - sp * v.z);
    const b = this.hip, ankle = bind[b + 2], advance = pivot * (1 - cp);
    this.shoe.set(cy, sy * sp, sy * cp, x - cy * ankle.x + sy * advance,
      0, cp, -sp, mark.lift / p.size - floor,
      -sy, cy * sp, cy * cp, z + sy * ankle.x + cy * advance, 0, 0, 0, 1);
    this.ankle.copy(ankle).applyMatrix4(this.shoe);
    const k = b * 12, pt = bind[b], a = this.atHip;
    a.set(row[k] * pt.x + row[k + 1] * pt.y + row[k + 2] * pt.z + row[k + 3] + dx,
      row[k + 4] * pt.x + row[k + 5] * pt.y + row[k + 6] * pt.z + row[k + 7],
      row[k + 8] * pt.x + row[k + 9] * pt.y + row[k + 10] * pt.z + row[k + 11]);
    return this.limit();
  }

  limit(): number {
    const a = this.atHip, reach = this.upper + this.lower - .004;
    return this.ankle.y - a.y + Math.sqrt(Math.max(0, reach * reach - (a.x - this.ankle.x) ** 2 - (a.z - this.ankle.z) ** 2));
  }
}

const axis = new Vector3(), pole = new Vector3(), knee = new Vector3();
const from = new Vector3(), to = new Vector3(), turned = new Vector3();
const rotation = new Quaternion(), matrix = new Matrix4();

function segment(row: Float32Array, bind: Vector3[], b: number, a: Vector3, end: Vector3) {
  from.subVectors(bind[b + 1], bind[b]).normalize();
  to.subVectors(end, a).normalize();
  rotation.setFromUnitVectors(from, to);
  matrix.makeRotationFromQuaternion(rotation);
  matrix.setPosition(turned.copy(bind[b]).applyQuaternion(rotation).multiplyScalar(-1).add(a));
  writeBone(row, b, matrix);
}

function solve(row: Float32Array, leg: Leg, bind: Vector3[], dy: number) {
  const { atHip, ankle, upper, lower, hip } = leg;
  atHip.y += dy;
  axis.subVectors(ankle, atHip);
  const distance = Math.max(.001, axis.length());
  axis.multiplyScalar(1 / distance);
  const along = Math.min(upper, (upper * upper - lower * lower + distance * distance) / (2 * distance));
  pole.set(0, 0, 1).addScaledVector(axis, -axis.z).normalize();
  knee.copy(atHip).addScaledVector(axis, along).addScaledVector(pole, Math.sqrt(Math.max(0, upper * upper - along * along)));
  segment(row, bind, hip, atHip, knee);
  segment(row, bind, hip + 1, knee, ankle);
  writeBone(row, hip + 2, leg.shoe);
  writeBone(row, hip + 3, leg.shoe);
}

const wrist = new Vector3(), shoulder = new Vector3(), elbow = new Vector3();
const naturalHand = new Vector3(), armMatrix = new Matrix4();

// Keep the original twist (and hence the palm's grip) as the arm shifts.
function aim(row: Float32Array, bind: Vector3[], b: number, a: Vector3, end: Vector3) {
  readBone(row, b, matrix);
  from.subVectors(bind[b + 1], bind[b]).transformDirection(matrix);
  to.subVectors(end, a).normalize();
  rotation.setFromUnitVectors(from, to);
  matrix.premultiply(armMatrix.makeRotationFromQuaternion(rotation)).setPosition(0, 0, 0);
  matrix.setPosition(turned.copy(bind[b]).applyMatrix4(matrix).multiplyScalar(-1).add(a));
  writeBone(row, b, matrix);
}

// A pulled case carries the weight of the arm. Keep it just behind the hip.
// Accommodate the rise and fall of the shoulder by opening the elbow.
function pull(row: Float32Array, bind: Vector3[], palm: Vector3, length: number, shiftX: number, shiftZ: number, sample: GroundSample) {
  const upper = bind[11].distanceTo(bind[12]), lower = bind[12].distanceTo(bind[13]);
  shoulder.copy(bind[11]).applyMatrix4(readBone(row, 11, matrix));
  readBone(row, 13, matrix).setPosition(0, 0, 0);
  naturalHand.subVectors(palm, bind[13]).applyMatrix4(matrix);
  const scale = length / .81;
  wrist.set(.65 * shiftX - .355 * scale + .35 * (shoulder.x + .22 * scale), .822 * scale + .19 * (shoulder.y - 1.30 * scale),
    .82 * shiftZ - .105 * scale + .18 * shoulder.z);
  const tow = sample.tow;
  if (tow) {
    const k = tow.weight;
    const child = scale < .8;
    // On the inside lift the handle to shorten the roller's sweep. On
    // the outside bring it forward so the next walker can take a step.
    const outside = Math.max(0, tow.bend), inside = Math.max(0, -tow.bend);
    const side = child ? .374 : .392;
    const height = child ? .735 : .89 + .028 * inside + (tow.compact ? .02 : .01) * outside;
    const back = child ? .145 : .19 - .02 * inside - (tow.compact ? .115 : .07) * outside;
    wrist.x += k * (-side / sample.size + .14 * (shoulder.x + .22 * scale) - wrist.x);
    wrist.y += k * (height / sample.size + .095 * (shoulder.y - 1.30 * scale) - wrist.y);
    wrist.z += k * (-back / sample.size + .1 * shoulder.z - wrist.z);
  }
  wrist.sub(naturalHand);
  const reach = upper + lower - .005;
  const low = shoulder.y - Math.sqrt(Math.max(0, reach * reach - (wrist.x - shoulder.x) ** 2 - (wrist.z - shoulder.z) ** 2));
  wrist.y = -smoothMin(-wrist.y, -low, .032);
  matrix.setPosition(turned.copy(bind[13]).applyMatrix4(matrix).multiplyScalar(-1).add(wrist));
  writeBone(row, 13, matrix);
  axis.subVectors(wrist, shoulder);
  const distance = Math.max(.001, axis.length());
  axis.multiplyScalar(1 / distance);
  const along = Math.min(upper, (upper * upper - lower * lower + distance * distance) / (2 * distance));
  pole.set(-.5, 0, -1);
  pole.addScaledVector(axis, -pole.dot(axis)).normalize();
  elbow.copy(shoulder).addScaledVector(axis, along).addScaledVector(pole, Math.sqrt(Math.max(0, upper * upper - along * along)));
  aim(row, bind, 11, shoulder, elbow);
  aim(row, bind, 12, elbow, wrist);
}

function smoothMin(a: number, b: number, k = .035) {
  return Math.min(a, b) - Math.max(0, k - Math.abs(a - b)) ** 2 / (4 * k);
}

// Turn the complete sleeve about the shoulder so elbow and palm stay
// connected. The free arm tucks in. A loaded arm can open out instead.
function swingSleeve(row: Float32Array, bind: Vector3[], joint: 7 | 11, angle: number) {
  shoulder.copy(bind[joint]).applyMatrix4(readBone(row, joint, matrix));
  const c = Math.cos(angle), s = Math.sin(angle);
  for (let k = joint * 12; k < (joint + 3) * 12; k += 12) {
    for (let i = k; i < k + 4; i++) {
      const x = row[i], y = row[i + 4];
      row[i] = c * x - s * y;
      row[i + 4] = s * x + c * y;
    }
    row[k + 3] += (1 - c) * shoulder.x + s * shoulder.y;
    row[k + 7] += (1 - c) * shoulder.y - s * shoulder.x;
  }
}

/** Per-layer history follows each traveller across casts and LOD switches.
 * Release an actor as soon as they leave the close-up region. */
export class GroundTracks {
  private readonly states = new Map<number, Track>();
  private tick = 0;

  begin() { this.tick++; }
  end() {
    for (const [id, s] of this.states) if (s.seen !== this.tick) this.states.delete(id);
  }

  take(key: number, width: number) {
    let track = this.states.get(key);
    if (!track || track.pose.length !== width) {
      track = new Track(width, key);
      this.states.set(key, track);
    }
    track.seen = this.tick;
    return track;
  }
}

export class GroundMotion {
  private readonly bind: Vector3[];
  private readonly legs: Leg[];
  private readonly leg: number;
  private readonly palm: Vector3;
  private readonly row: Float32Array;
  private readonly tracks: GroundTracks;
  private readonly model: Model;

  constructor(model: Model, tracks: GroundTracks) {
    this.tracks = tracks;
    this.model = model;
    const rig = new CabinRig(model);
    this.bind = rig.bind;
    this.palm = rig.palms[1];
    this.row = rig.result;
    this.legs = [14, 18].map(b => new Leg(model, this.bind, b));
    this.leg = this.legs[0].upper + this.legs[0].lower;
  }

  sample(p: GroundSample): Float32Array {
    const track = this.tracks.take(p.key, this.bind.length * 12);
    if (p.time !== track.time || p.x !== track.x || p.y !== track.y || p.face !== track.face || track.clip !== p.clip) {
      track.advance(p, this.leg, this.model);
    }
    const weight = samplePose(this.model, track, p), row = this.row;
    row.set(track.pose);
    const dx = p.walking ? .017 * Math.sin(2 * Math.PI * track.phase) * weight : 0;
    const a = this.legs[0].support(p, track.steps[0].current, this.bind, row, dx);
    const b = this.legs[1].support(p, track.steps[1].current, this.bind, row, dx);
    // Broad smoothing lets the stance change legs without snapping in
    // motion. At rest that extra shortening makes both knees crouch.
    const upright = ease(track.standing), width = .035 - .03 * upright;
    let maxRise = smoothMin(a, b, width), shiftX = 0, shiftZ = 0;
    // A right-angle bend can arrive just after a foot was planted along
    // the old course. Transfer weight onto that leg before pushing off.
    if (maxRise < -.045) {
      const leg = this.legs[a < b ? 0 : 1], reach = leg.upper + leg.lower - .004;
      const x = leg.ankle.x - leg.atHip.x, z = leg.ankle.z - leg.atHip.z;
      const high = leg.atHip.y - leg.ankle.y - .082;
      const radius = Math.sqrt(Math.max(0, reach * reach - high * high));
      const r = Math.hypot(x, z);
      const amount = -smoothMin(0, radius - r, .058) / Math.max(.001, r);
      shiftX = x * amount; shiftZ = z * amount;
      for (const item of this.legs) {
        item.atHip.x += shiftX;
        item.atHip.z += shiftZ;
      }
      maxRise = smoothMin(this.legs[0].limit(), this.legs[1].limit(), width);
    }
    const natural = .052 * upright + (p.walking ? 0 : .017 * weight * (1 - upright));
    const dy = Math.max(-.15, smoothMin(maxRise, natural, width));
    for (let k = 0; k < row.length; k += 12) { row[k + 3] += dx + shiftX; row[k + 7] += dy; row[k + 11] += shiftZ; }
    for (const leg of this.legs) solve(row, leg, this.bind, dy);
    if (p.tow?.weight) swingSleeve(row, this.bind, 7, -.078 * p.tow.weight);
    if (p.clip.startsWith('pullRight')) pull(row, this.bind, this.palm, this.leg, shiftX, shiftZ, p);
    // The side pocket of a duffel and the corners of an equipment
    // case need room for a passing shin before and through the bend.
    if (p.style === 'wheeled-travel-duffel' && p.clip.startsWith('pullRight')) swingSleeve(row, this.bind, 11, -.067);
    if (p.style === 'hard-equipment-case' && p.clip.startsWith('carryRight')) swingSleeve(row, this.bind, 11, -.04);
    return row;
  }
}
