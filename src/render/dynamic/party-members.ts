// Per-member locomotion, turning kinematics, and gait variation for multi-person travel parties.
// The simulation moves a travel party as a single point; this module gives each person in the
// party their own world trajectory, turning speed, turning radius, stride cadence, posture, and
// asynchronous walk/idle animations so companions walk together as distinct individuals rather
// than a rigid unit. All state is 64-bit and strictly driven by simulation time for 0 pause drift.

/** Maximum members tracked individually per travel party (SFO parties are 1..4 people). */
export const MAX_PARTY_MEMBERS = 4;
/** Minimum horizontal centre-to-centre separation kept between free-walking companions (m). */
const MIN_MEMBER_SEP = 0.56;
/** Maximum leash distance a free-walking companion may lag behind their moving anchor (m). */
const MAX_MEMBER_LAG = 1.15;
/** Individual ground speed above which a member plays their walk clip instead of idle (m/s). */
const WALK_SPEED_ON = 0.16;
/** Longest time gap over which smooth steering integrates before snapping fresh (s). */
const MAX_INTEGRATE_DT = 1.2;

/** Deterministic integer hash matching PeopleLayer's appearance mixer. */
export function memberMix(serial: number, salt: number): number {
  let h = (Math.imul(serial >>> 0, 2654435761) ^ Math.imul(salt + 1, 40503)) >>> 0;
  h ^= h >>> 15;
  h = Math.imul(h, 2246822519) >>> 0;
  h ^= h >>> 13;
  return h >>> 0;
}

function unit(serial: number, salt: number): number {
  return (memberMix(serial, salt) % 10000) / 10000;
}

function wrapAngle(a: number): number {
  return Math.atan2(Math.sin(a), Math.cos(a));
}

export interface MemberTraits {
  /** Personal maximum angular turning speed (rad/s). */
  turnRate: number;
  /** Personal minimum turning radius while walking (m). */
  turnRadius: number;
  /** Pursuit look-ahead distance along party motion (m); larger carves wider arcs. */
  lookAhead: number;
  /** Pursuit catch-up responsiveness (1/s). */
  followGain: number;
  /** Personal stride-length multiplier (changes step cadence asynchronously between companions). */
  gaitStride: number;
  /** Initial walk-cycle phase offset in [0, 1). */
  phaseOffset: number;
  /** Personal idle breathing / weight-shift period multiplier. */
  idleRate: number;
  /** Initial idle-cycle phase offset in [0, 1). */
  idleOffset: number;
  /** Subtle personal upper-body forward/upright posture angle (rad, free-handed walkers only). */
  gaitLean: number;
  /** Subtle per-step rhythmic upper-body pitch amplitude (rad, free-handed walkers only). */
  gaitBob: number;
  /** Gentle organic companion lead/lag oscillation frequency (rad/s). */
  staggerFreq: number;
  /** Gentle organic companion lead/lag phase (rad). */
  staggerPhase: number;
  /** Fixed slight personal forward/back preference relative to companion (m). */
  staggerBias: number;
  /** Fixed slight personal lateral spacing preference (m). */
  latBias: number;
}

/**
 * Deterministic individual gait and turning traits for member `member` of a party of `size`.
 * For multi-person parties (`size >= 2`), adjacent members are placed in opposite stratified lanes
 * (flipped per party by `serial`) so no two people walking together share the same turning speed,
 * turning radius, stride cadence, or walk phase.
 */
export function memberTraits(serial: number, member: number, size: number): MemberTraits {
  const s = Math.max(1, size);
  const m = Math.max(0, member);
  const multi = s >= 2;
  const flipCorner = memberMix(serial, 61) & 1;
  const flipGait = (memberMix(serial, 73) >>> 2) & 1;
  const flipPhase = (memberMix(serial, 79) >>> 3) & 1;
  const flipIdle = (memberMix(serial, 83) >>> 4) & 1;

  // Correlate turning speed and turning radius within each cornering style (nimble/tight vs
  // relaxed/sweeping) so `v / turnRadius` never cancels out `turnRate` into identical turns.
  const laneCorner = (m + flipCorner) & 1;
  const laneGait = (m + flipGait) & 1;
  const lanePhase = (m + flipPhase) & 1;
  const laneIdle = (m + flipIdle) & 1;

  const uTurn = unit(serial, 101 + m * 17);
  const uRad = unit(serial, 103 + m * 19);
  const uGait = unit(serial, 107 + m * 23);
  const uPhase = unit(serial, 109 + m * 29);
  const uIdle = unit(serial, 113 + m * 31);
  const uLean = unit(serial, 127 + m * 37);
  const uBob = unit(serial, 131 + m * 41);
  const uStag = unit(serial, 137 + m * 43);
  const uLat = unit(serial, 139 + m * 47);

  // Turning speed: kept <= 3.55 rad/s so a 25 ms frame never turns >= 0.1 rad.
  const turnRate = multi
    ? (laneCorner === 0 ? 1.55 + uTurn * 0.42 : 2.95 + uTurn * 0.55)
    : 2.35 + uTurn * 0.90;

  // Turning radius & pursuit look-ahead: lane 0 sweeps wider arcs, lane 1 carves tighter arcs.
  const turnRadius = multi
    ? (laneCorner === 0 ? 0.65 + uRad * 0.25 : 0.22 + uRad * 0.12)
    : 0.30 + uRad * 0.25;
  const lookAhead = multi
    ? (laneCorner === 0 ? 0.58 + uRad * 0.26 : 0.20 + uRad * 0.12)
    : 0.32 + uRad * 0.18;
  const followGain = multi
    ? (laneCorner === 0 ? 2.1 + uRad * 0.6 : 4.3 + uRad * 0.8)
    : 4.0;

  // Stride cadence: single walkers stay at 1.0 (exact foot-to-ground calibration); companions differ by >= 12%.
  const gaitStride = multi
    ? (laneGait === 0 ? 0.86 + uGait * 0.08 : 1.06 + uGait * 0.09)
    : 1.0;

  // Initial walk phase: guaranteed >= 0.28 cycle apart between companions so they never start in sync.
  const phaseOffset = multi
    ? (lanePhase === 0 ? uPhase * 0.22 : 0.50 + uPhase * 0.22)
    : (memberMix(serial, 7) % 1000) / 1000;

  // Idle rhythm & phase: distinct breathing/weight-shift tempo when standing together.
  const idleRate = multi
    ? (laneIdle === 0 ? 0.78 + uIdle * 0.12 : 1.08 + uIdle * 0.18)
    : 0.90 + uIdle * 0.20;
  const idleOffset = multi
    ? (laneIdle === 0 ? uIdle * 0.25 : 0.50 + uIdle * 0.25)
    : (memberMix(serial, 53 + m) % 1000) / 1000;

  // Subtle individual posture lean & stride bounce (applied only when hands are free of luggage).
  const gaitLean = -0.02 + uLean * 0.08;
  const gaitBob = 0.014 + uBob * 0.020;

  // Organic companion walking drift (lead/lag and subtle lateral breathing while side by side).
  const staggerFreq = multi
    ? (laneGait === 0 ? 0.55 + uStag * 0.23 : 0.92 + uStag * 0.28)
    : 0.75;
  const staggerPhase = uStag * Math.PI * 2;
  const staggerBias = multi ? (m % 2 === 0 ? 0.07 : -0.07) + (uLat - 0.5) * 0.08 : 0;
  const latBias = multi ? (uLat - 0.5) * 0.06 : 0;

  return {
    turnRate,
    turnRadius,
    lookAhead,
    followGain,
    gaitStride,
    phaseOffset,
    idleRate,
    idleOffset,
    gaitLean,
    gaitBob,
    staggerFreq,
    staggerPhase,
    staggerBias,
    latBias,
  };
}

export interface MemberStepInput {
  id: number;
  member: number;
  serial: number;
  size: number;
  fresh: boolean;
  now: number;
  /** Target formation world position for this member before organic companion drift. */
  goalX: number;
  goalY: number;
  /** Desired standing/constrained facing for this member (rad). */
  targetFace: number;
  /** Party centre travel direction (rad) and speed (m/s). */
  partyHeading: number;
  partySpeed: number;
  partyWalking: boolean;
  /** Seconds elapsed on the current straight simulation segment. */
  segmentAge?: number;
  /** Current smooth formation blend weights (abreast + file + knot = 1). */
  abreast: number;
  file: number;
  /** True when constrained to exact geometry (jet bridge, claim carousel row, or seated). */
  constrained: boolean;
  /** True when heading must match `targetFace` directly (seated or jet-bridge swivel corner). */
  lockFace: boolean;
}

export interface MemberPose {
  x: number;
  y: number;
  face: number;
  walked: number;
  speed: number;
  walking: boolean;
  traits: MemberTraits;
}

/**
 * Flat typed-array store tracking each travel-party member's independent world position, heading,
 * ground distance walked, and speed with zero per-frame object allocations and 64-bit pause stability.
 */
export class PartyMemberStore {
  private cap: number;
  private x: Float64Array;
  private y: Float64Array;
  private lastGoalX: Float64Array;
  private lastGoalY: Float64Array;
  private face: Float64Array;
  private walked: Float64Array;
  private speed: Float32Array;
  private at: Float64Array;
  private serial: Float64Array;

  constructor(initialPartyCap: number) {
    this.cap = Math.max(1, initialPartyCap);
    const n = this.cap * MAX_PARTY_MEMBERS;
    this.x = new Float64Array(n);
    this.y = new Float64Array(n);
    this.lastGoalX = new Float64Array(n);
    this.lastGoalY = new Float64Array(n);
    this.face = new Float64Array(n);
    this.walked = new Float64Array(n);
    this.speed = new Float32Array(n);
    this.at = new Float64Array(n);
    this.serial = new Float64Array(n).fill(-1);
  }

  grow(needPartyCap: number): void {
    if (needPartyCap <= this.cap) return;
    const prevSlots = this.cap * MAX_PARTY_MEMBERS;
    this.cap = needPartyCap;
    const nextSlots = this.cap * MAX_PARTY_MEMBERS;
    const f64 = (a: Float64Array, fill = 0): Float64Array => {
      const b = new Float64Array(nextSlots);
      if (fill !== 0) b.fill(fill, prevSlots);
      b.set(a);
      return b;
    };
    const f32 = (a: Float32Array): Float32Array => {
      const b = new Float32Array(nextSlots);
      b.set(a);
      return b;
    };
    this.x = f64(this.x);
    this.y = f64(this.y);
    this.lastGoalX = f64(this.lastGoalX);
    this.lastGoalY = f64(this.lastGoalY);
    this.face = f64(this.face);
    this.walked = f64(this.walked);
    this.speed = f32(this.speed);
    this.at = f64(this.at);
    this.serial = f64(this.serial, -1);
  }

  /** Advance one member's independent kinematics and write their current pose into `out`. */
  step(input: MemberStepInput, out: MemberPose): void {
    const m = Math.min(input.member, MAX_PARTY_MEMBERS - 1);
    const slot = input.id * MAX_PARTY_MEMBERS + m;
    const traits = memberTraits(input.serial, input.member, input.size);
    const dt = input.now - this.at[slot];
    const isFresh = input.fresh || this.serial[slot] !== input.serial || !(dt >= 0 && dt <= MAX_INTEGRATE_DT);

    // Gentle organic companion stagger while walking side-by-side in open concourses.
    const freeMulti = input.size >= 2 && !input.constrained;
    const pc = Math.cos(input.partyHeading);
    const ps = Math.sin(input.partyHeading);
    let anchorX = input.goalX;
    let anchorY = input.goalY;
    if (freeMulti) {
      const w = input.abreast * Math.max(0, 1 - input.file * 4);
      if (w > 1e-4) {
        const stagger = w * (traits.staggerBias + 0.13 * Math.sin(input.now * traits.staggerFreq + traits.staggerPhase));
        const lat = w * (traits.latBias + 0.04 * Math.sin(input.now * traits.staggerFreq * 0.77 + traits.staggerPhase * 1.7));
        anchorX += pc * stagger - ps * lat;
        anchorY += ps * stagger + pc * lat;
      }
    }

    if (isFresh) {
      this.serial[slot] = input.serial;
      this.at[slot] = input.now;
      this.x[slot] = anchorX;
      this.y[slot] = anchorY;
      this.lastGoalX[slot] = anchorX;
      this.lastGoalY[slot] = anchorY;
      this.face[slot] = input.targetFace;
      this.walked[slot] = 0;
      this.speed[slot] = input.partyWalking ? Math.max(input.partySpeed, 0.5) : 0;
      out.x = this.x[slot];
      out.y = this.y[slot];
      out.face = this.face[slot];
      out.walked = this.walked[slot];
      out.speed = this.speed[slot];
      out.walking = input.partyWalking;
      out.traits = traits;
      return;
    }

    // Strict pause invariance: when simulation time has not moved and the target anchor is bit-identical,
    // leave every stored 64-bit coordinate, heading, and walked distance completely untouched.
    if (dt === 0) {
      const movedGoal = Math.hypot(anchorX - this.lastGoalX[slot], anchorY - this.lastGoalY[slot]);
      if (movedGoal === 0) {
        out.x = this.x[slot];
        out.y = this.y[slot];
        out.face = input.lockFace ? input.targetFace : this.face[slot];
        out.walked = this.walked[slot];
        out.speed = this.speed[slot];
        out.walking = input.constrained || input.size === 1 ? input.partyWalking : this.speed[slot] > WALK_SPEED_ON;
        out.traits = traits;
        return;
      }
      // Zero-time stepping (used by unit tests calling layer.update without advancing `time`):
      const prevX = this.x[slot];
      const prevY = this.y[slot];
      this.x[slot] = anchorX;
      this.y[slot] = anchorY;
      this.lastGoalX[slot] = anchorX;
      this.lastGoalY[slot] = anchorY;
      const stepDist = Math.hypot(anchorX - prevX, anchorY - prevY);
      if (stepDist < 5) this.walked[slot] = (this.walked[slot] + stepDist) % 10000;
      this.face[slot] = input.targetFace;
      this.speed[slot] = input.partyWalking ? Math.max(input.partySpeed, 0.5) : 0;
      out.x = this.x[slot];
      out.y = this.y[slot];
      out.face = this.face[slot];
      out.walked = this.walked[slot];
      out.speed = this.speed[slot];
      out.walking = input.partyWalking;
      out.traits = traits;
      return;
    }

    const goalDx = anchorX - this.lastGoalX[slot];
    const goalDy = anchorY - this.lastGoalY[slot];
    this.at[slot] = input.now;
    this.lastGoalX[slot] = anchorX;
    this.lastGoalY[slot] = anchorY;
    const prevX = this.x[slot];
    const prevY = this.y[slot];
    let curFace = this.face[slot];

    if (!freeMulti) {
      // Single person or constrained geometry (jet bridge / claim carousel row / seated):
      // keep exact anchor coordinates while turning individually at `traits.turnRate`.
      this.x[slot] = anchorX;
      this.y[slot] = anchorY;
      const stepDist = Math.hypot(anchorX - prevX, anchorY - prevY);
      if (stepDist < 5) this.walked[slot] = (this.walked[slot] + stepDist) % 10000;
      const instSpeed = stepDist / dt;
      this.speed[slot] += (instSpeed - this.speed[slot]) * Math.min(1, dt * 12);
      if (input.lockFace) {
        curFace = input.targetFace;
      } else {
        const err = wrapAngle(input.targetFace - curFace);
        // On a corner the new heading is already known at alpha = 0.
        // Account only for the part of this frame spent on the new leg.
        const changed = !input.constrained && input.partyWalking && (input.segmentAge ?? dt) < dt
          && stepDist > 1e-5 && Math.abs(wrapAngle(Math.atan2(goalDy, goalDx) - input.targetFace)) > .02;
        const maxTurn = traits.turnRate * (changed ? input.segmentAge! : dt);
        curFace = wrapAngle(curFace + Math.max(-maxTurn, Math.min(maxTurn, err)));
      }
      this.face[slot] = curFace;
      out.x = this.x[slot];
      out.y = this.y[slot];
      out.face = curFace;
      out.walked = this.walked[slot];
      out.speed = this.speed[slot];
      out.walking = input.partyWalking;
      out.traits = traits;
      return;
    }

    // Free multi-person party member: independent pursuit steering with personal turning speed
    // and personal turning radius so companions curve around corners on distinct arcs instead of
    // rotating rigidly around a shared pivot.
    const ex = anchorX - prevX;
    const ey = anchorY - prevY;
    const dist = Math.hypot(ex, ey);
    const activeMove = input.partySpeed > 0.15 || dist > 0.14;

    if (activeMove) {
      const laScale = input.partySpeed > 0.15 ? Math.min(1, input.partySpeed / 1.2) * (1 - input.file * 0.85) : 0;
      const lookX = anchorX + pc * traits.lookAhead * laScale;
      const lookY = anchorY + ps * traits.lookAhead * laScale;
      const ldx = lookX - prevX;
      const ldy = lookY - prevY;
      const aimAngle = Math.hypot(ldx, ldy) > 0.08 ? Math.atan2(ldy, ldx) : input.targetFace;

      // Curvature-bounded turn rate: distinct `turnRate` AND distinct `turnRadius` (`v / R`).
      const refSpeed = Math.max(0.75, Math.max(input.partySpeed, this.speed[slot]));
      const radiusOmega = input.file < 0.25 && input.partySpeed > 0.25 ? refSpeed / traits.turnRadius : traits.turnRate;
      const maxOmega = Math.min(traits.turnRate, Math.max(1.05, radiusOmega));
      const err = wrapAngle(aimAngle - curFace);
      const maxTurn = maxOmega * dt;
      curFace = wrapAngle(curFace + Math.max(-maxTurn, Math.min(maxTurn, err)));
    } else {
      const err = wrapAngle(input.targetFace - curFace);
      const maxTurn = traits.turnRate * dt;
      curFace = wrapAngle(curFace + Math.max(-maxTurn, Math.min(maxTurn, err)));
    }

    let nextX = prevX;
    let nextY = prevY;
    if (dist > 1e-4) {
      const gain = traits.followGain * (1 + input.file * 0.9);
      const maxStepSpeed = Math.min(3.1, Math.max(input.partySpeed * 1.45 + 0.55, 1.85));
      let desiredSpeed = Math.min(maxStepSpeed, dist * gain + input.partySpeed * 0.35);
      const ux = ex / dist;
      const uy = ey / dist;
      const fc = Math.cos(curFace);
      const fs = Math.sin(curFace);

      if (input.abreast > 0.2 && input.file < 0.25 && input.partySpeed > 0.22) {
        // Walk forward along own heading with a bounded lateral lean toward the anchor — NEVER
        // slide backwards when an inside corner momentarily places the anchor behind the walker.
        const forwardDot = ux * fc + uy * fs;
        const sideDot = -fs * ux + fc * uy;
        if (forwardDot > 0.25 && dt < 0.15) {
          // Integrate pursuit of the moving goal along the closing direction.
          // Treating the *next* goal as stationary for the whole frame would
          // put a 30 Hz walker centimetres ahead of the same walker at 120 Hz.
          const speed = Math.max(-maxStepSpeed, Math.min(maxStepSpeed, (goalDx * ux + goalDy * uy) / dt));
          const from = gain * (dist - speed * dt) + input.partySpeed * 0.35;
          const average = speed + (from - speed) * -Math.expm1(-gain * dt) / (gain * dt);
          desiredSpeed = Math.min(maxStepSpeed, Math.max(0, average));
        }
        const speedScale = forwardDot < 0.25 ? Math.max(0.22, 0.45 + 0.55 * Math.max(0, forwardDot)) : 1.0;
        const fwdComp = Math.max(0.45, forwardDot);
        const sideComp = Math.max(-0.55, Math.min(0.55, sideDot * 0.48));
        const len = Math.hypot(fwdComp, sideComp) || 1;
        const vf = fwdComp / len;
        const vs = sideComp / len;
        const vx = fc * vf - fs * vs;
        const vy = fs * vf + fc * vs;
        const step = Math.min(dist + 0.02, desiredSpeed * speedScale * dt);
        nextX = prevX + vx * step;
        nextY = prevY + vy * step;
      } else {
        // Queue line or settling into a standing knot: move smoothly straight to the slot.
        const step = Math.min(dist, desiredSpeed * dt);
        nextX = prevX + ux * step;
        nextY = prevY + uy * step;
      }

      // Keep companion leashed within corridor width of their anchor.
      const lx = nextX - anchorX;
      const ly = nextY - anchorY;
      const lag = Math.hypot(lx, ly);
      if (lag > MAX_MEMBER_LAG) {
        const pull = MAX_MEMBER_LAG / lag;
        nextX = anchorX + lx * pull;
        nextY = anchorY + ly * pull;
      }
    }

    const stepDist = Math.hypot(nextX - prevX, nextY - prevY);
    if (stepDist < 5) this.walked[slot] = (this.walked[slot] + stepDist) % 10000;
    const instSpeed = stepDist / dt;
    this.speed[slot] += (instSpeed - this.speed[slot]) * Math.min(1, dt * 11);
    this.x[slot] = nextX;
    this.y[slot] = nextY;
    this.face[slot] = curFace;

    out.x = nextX;
    out.y = nextY;
    out.face = curFace;
    out.walked = this.walked[slot];
    out.speed = this.speed[slot];
    out.walking = this.speed[slot] > WALK_SPEED_ON;
    out.traits = traits;
  }

  /** Put member `member` of party `id` at a place, as where they now are: for whoever keeps them out of what stands on the floor. */
  put(id: number, member: number, x: number, y: number): void {
    const slot = id * MAX_PARTY_MEMBERS + Math.min(member, MAX_PARTY_MEMBERS - 1);
    this.x[slot] = x;
    this.y[slot] = y;
  }

  /** Read a member's last tracked pose if valid for `serial`, else null. */
  current(id: number, member: number, serial: number): { x: number; y: number; face: number } | null {
    const slot = id * MAX_PARTY_MEMBERS + Math.min(member, MAX_PARTY_MEMBERS - 1);
    if (this.serial[slot] !== serial) return null;
    return { x: this.x[slot], y: this.y[slot], face: this.face[slot] };
  }

  /** Synchronise a member's stored state while an external transition (such as seat entry/rise) guides them. */
  sync(id: number, member: number, serial: number, size: number, now: number, x: number, y: number, face: number, speed: number, walking: boolean, out: MemberPose): void {
    const slot = id * MAX_PARTY_MEMBERS + Math.min(member, MAX_PARTY_MEMBERS - 1);
    const prevX = this.serial[slot] === serial ? this.x[slot] : x;
    const prevY = this.serial[slot] === serial ? this.y[slot] : y;
    const stepDist = Math.hypot(x - prevX, y - prevY);
    if (this.serial[slot] !== serial) this.walked[slot] = 0;
    else if (stepDist < 5) this.walked[slot] = (this.walked[slot] + stepDist) % 10000;
    this.serial[slot] = serial;
    this.at[slot] = now;
    this.x[slot] = x;
    this.y[slot] = y;
    this.lastGoalX[slot] = x;
    this.lastGoalY[slot] = y;
    this.face[slot] = face;
    this.speed[slot] = speed;
    out.x = x;
    out.y = y;
    out.face = face;
    out.walked = this.walked[slot];
    out.speed = speed;
    out.walking = walking;
    out.traits = memberTraits(serial, member, size);
  }

  /**
   * Gently keep free-walking members of party `id` separated by at least `minimum` so
   * companions on intersecting corner arcs (or trailing children behind adults) never clip.
   * Moving walkers only adjust in their forward/lateral half-plane, never backwards.
   */
  separate(id: number, size: number, dt: number, poses: readonly MemberPose[], minimum = MIN_MEMBER_SEP): void {
    const count = Math.min(size, MAX_PARTY_MEMBERS);
    if (count < 2 || !(dt > 0 && dt <= MAX_INTEGRATE_DT)) return;
    const maxPush = Math.min(0.045, dt * 2.2);
    for (let pass = 0; pass < 2; pass += 1) {
      for (let i = 0; i < count; i += 1) {
        for (let j = i + 1; j < count; j += 1) {
          const a = poses[i];
          const b = poses[j];
          const dx = b.x - a.x;
          const dy = b.y - a.y;
          const d = Math.hypot(dx, dy);
          if (d >= minimum || d < 1e-4) continue;
          const deficit = minimum - d;
          const push = Math.min(maxPush, deficit * 0.55);
          const ux = dx / d;
          const uy = dy / d;
          const applyNudge = (p: MemberPose, sign: number, slot: number, fallbackSign: number): void => {
            let nx = sign * ux;
            let ny = sign * uy;
            if (p.walking) {
              const fc = Math.cos(p.face);
              const fs = Math.sin(p.face);
              const lx = -fs;
              const ly = fc;
              // Allow forward + lateral adjustment, never pushing a walking person backwards.
              const fwd = Math.max(0, nx * fc + ny * fs);
              let lat = nx * lx + ny * ly;
              if (fwd < 0.2 && Math.abs(lat) < 0.25) lat = fallbackSign * 0.85;
              const len = Math.hypot(fwd, lat) || 1;
              nx = (fc * fwd + lx * lat) / len;
              ny = (fs * fwd + ly * lat) / len;
            }
            p.x += nx * push;
            p.y += ny * push;
            this.x[slot] = p.x;
            this.y[slot] = p.y;
          };
          applyNudge(a, -1, id * MAX_PARTY_MEMBERS + i, -1);
          applyNudge(b, 1, id * MAX_PARTY_MEMBERS + j, 1);
        }
      }
    }
  }
}
