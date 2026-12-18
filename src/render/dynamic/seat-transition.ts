// Smooth per-member gate/bench seat entry, lowering, rising, rejoining, and carry-on parking.
// Keeps every member and carry-on continuous across the simulation's discrete sitting flag,
// keeps companions separated as they file into and out of a seating row, and stays bit-identical
// while simulation time is paused.

import * as THREE from 'three';
import type { Fittings } from '../../sim/terminal/fittings.ts';
import { MAX_PARTY_MEMBERS, type MemberPose } from './party-members.ts';

const SIT_SECONDS = 0.55;
const APPROACH_RANGE = 4.2;
const MAX_DT = 1.2;
const STEP_TURN = Math.PI * 2.4;
const MIN_SEP = 0.56;
const BAG_SPEED = 2.05;
const BAG_TURN = Math.PI * 3.4;

const FREE = 0;
const TO_ENTRY = 1;
const INTO_SEAT = 2;
const SEATED = 3;
const RISING = 4;
const REJOIN = 5;

const _tPos = new THREE.Vector3();
const _tQuat = new THREE.Quaternion();
const _tScale = new THREE.Vector3();
const _cPos = new THREE.Vector3();
const _cQuat = new THREE.Quaternion();
const _one = new THREE.Vector3(1, 1, 1);

export interface SeatPose {
  active: boolean;
  /** True while this member's own seat entry/exit path replaces free obstacle clamping. */
  ownPath: boolean;
  /** True while smoothly rejoining the party's walking formation after standing up. */
  rejoining: boolean;
  /** True while separation may gently nudge this member (TO_ENTRY or REJOIN). */
  canSeparate: boolean;
  /** Smooth 0..1 seated posture/height/bag blend. */
  blend: number;
  x: number;
  y: number;
  face: number;
  walking: boolean;
  speed: number;
}

function wrapAngle(a: number): number {
  return Math.atan2(Math.sin(a), Math.cos(a));
}

function moveToward(x: number, y: number, tx: number, ty: number, maxStep: number): [number, number, number] {
  const dx = tx - x, dy = ty - y, d = Math.hypot(dx, dy);
  if (d <= maxStep || d < 1e-6) return [tx, ty, d];
  return [x + (dx / d) * maxStep, y + (dy / d) * maxStep, maxStep];
}

function turnToward(cur: number, target: number, maxTurn: number): number {
  const d = wrapAngle(target - cur);
  return wrapAngle(cur + Math.max(-maxTurn, Math.min(maxTurn, d)));
}

/** Smoothly blend two 3D luggage placement matrices on the floor without jumping. */
export function blendBagMatrix(out: THREE.Matrix4, a: THREE.Matrix4, b: THREE.Matrix4, t: number): THREE.Matrix4 {
  const u = t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t);
  if (u <= 0) return out.copy(a);
  if (u >= 1) return out.copy(b);
  a.decompose(_cPos, _cQuat, _tScale);
  b.decompose(_tPos, _tQuat, _tScale);
  _cPos.lerp(_tPos, u);
  _cQuat.slerp(_tQuat, u);
  return out.compose(_cPos, _cQuat, _one);
}

export class SeatTransitions {
  private cap: number;
  private serial: Float64Array;
  private at: Float64Array;
  private seat: Int32Array;
  private phase: Uint8Array;
  private walking: Uint8Array;
  private blend: Float64Array;
  private x: Float64Array;
  private y: Float64Array;
  private face: Float64Array;
  private speed: Float32Array;
  private bagValid: Uint8Array;
  private bagAt: Float64Array;
  private bagErr: Float32Array;
  private bagX: Float64Array;
  private bagY: Float64Array;
  private bagZ: Float64Array;
  private bagQx: Float64Array;
  private bagQy: Float64Array;
  private bagQz: Float64Array;
  private bagQw: Float64Array;

  constructor(initialCap: number) {
    this.cap = Math.max(1, initialCap);
    const n = this.cap * MAX_PARTY_MEMBERS;
    this.serial = new Float64Array(n).fill(-1);
    this.at = new Float64Array(n);
    this.seat = new Int32Array(n).fill(-1);
    this.phase = new Uint8Array(n);
    this.walking = new Uint8Array(n);
    this.blend = new Float64Array(n);
    this.x = new Float64Array(n);
    this.y = new Float64Array(n);
    this.face = new Float64Array(n);
    this.speed = new Float32Array(n);
    this.bagValid = new Uint8Array(n);
    this.bagAt = new Float64Array(n);
    this.bagErr = new Float32Array(n);
    this.bagX = new Float64Array(n);
    this.bagY = new Float64Array(n);
    this.bagZ = new Float64Array(n);
    this.bagQx = new Float64Array(n);
    this.bagQy = new Float64Array(n);
    this.bagQz = new Float64Array(n);
    this.bagQw = new Float64Array(n).fill(1);
  }

  grow(needCap: number): void {
    if (needCap <= this.cap) return;
    const prev = this.cap * MAX_PARTY_MEMBERS;
    this.cap = needCap;
    const next = this.cap * MAX_PARTY_MEMBERS;
    const f64 = (a: Float64Array, fill = 0): Float64Array => {
      const b = new Float64Array(next);
      if (fill !== 0) b.fill(fill, prev);
      b.set(a);
      return b;
    };
    const f32 = (a: Float32Array, fill = 0): Float32Array => {
      const b = new Float32Array(next);
      if (fill !== 0) b.fill(fill, prev);
      b.set(a);
      return b;
    };
    const i32 = (a: Int32Array, fill = 0): Int32Array => {
      const b = new Int32Array(next);
      if (fill !== 0) b.fill(fill, prev);
      b.set(a);
      return b;
    };
    const u8 = (a: Uint8Array): Uint8Array => { const b = new Uint8Array(next); b.set(a); return b; };
    this.serial = f64(this.serial, -1);
    this.at = f64(this.at);
    this.seat = i32(this.seat, -1);
    this.phase = u8(this.phase);
    this.walking = u8(this.walking);
    this.blend = f64(this.blend);
    this.x = f64(this.x);
    this.y = f64(this.y);
    this.face = f64(this.face);
    this.speed = f32(this.speed);
    this.bagValid = u8(this.bagValid);
    this.bagAt = f64(this.bagAt);
    this.bagErr = f32(this.bagErr);
    this.bagX = f64(this.bagX);
    this.bagY = f64(this.bagY);
    this.bagZ = f64(this.bagZ);
    this.bagQx = f64(this.bagQx);
    this.bagQy = f64(this.bagQy);
    this.bagQz = f64(this.bagQz);
    this.bagQw = f64(this.bagQw, 1);
  }

  /** Seat index this member is currently sitting in or transitioning with, or -1. */
  seatOf(id: number, member: number, serial: number): number {
    const slot = id * MAX_PARTY_MEMBERS + Math.min(member, MAX_PARTY_MEMBERS - 1);
    return this.serial[slot] === serial && this.phase[slot] !== FREE && this.phase[slot] !== REJOIN ? this.seat[slot] : -1;
  }

  /** Advance one member's seat transition state and write the pose into `out`. */
  step(
    id: number,
    member: number,
    serial: number,
    now: number,
    fresh: boolean,
    sitting: boolean,
    simSeat: number,
    fittings: Fittings | null,
    curX: number,
    curY: number,
    curFace: number,
    rejoinX: number,
    rejoinY: number,
    rejoinFace: number,
    walkSpeed: number,
    rejoinClear: boolean,
    priorPoses: readonly { x: number; y: number }[] | null,
    out: SeatPose,
  ): void {
    const slot = id * MAX_PARTY_MEMBERS + Math.min(member, MAX_PARTY_MEMBERS - 1);
    const seats = fittings?.seats;
    const entries = fittings?.entries;
    const dt = now - this.at[slot];
    const reset = fresh || this.serial[slot] !== serial || !(dt >= 0 && dt <= MAX_DT);

    if (!seats || !entries) {
      this.clear(slot, serial, now);
      out.active = false;
      out.ownPath = false;
      out.rejoining = false;
      out.canSeparate = false;
      out.blend = 0;
      return;
    }

    const wantSeat = simSeat >= 0 ? simSeat + member : -1;
    const hasWant = wantSeat >= 0 && wantSeat * 3 + 2 < seats.length && wantSeat * 2 + 1 < entries.length;

    if (reset) {
      this.serial[slot] = serial;
      this.at[slot] = now;
      this.bagValid[slot] = 0;
      this.bagErr[slot] = 0;
      if (sitting && hasWant) {
        this.seat[slot] = wantSeat;
        this.phase[slot] = SEATED;
        this.walking[slot] = 0;
        this.blend[slot] = 1;
        this.x[slot] = seats[wantSeat * 3];
        this.y[slot] = seats[wantSeat * 3 + 1];
        this.face[slot] = seats[wantSeat * 3 + 2];
        this.speed[slot] = 0;
        out.active = true;
        out.ownPath = true;
        out.rejoining = false;
        out.canSeparate = false;
        out.blend = 1;
        out.x = this.x[slot];
        out.y = this.y[slot];
        out.face = this.face[slot];
        out.walking = false;
        out.speed = 0;
      } else {
        this.clear(slot, serial, now);
        out.active = false;
        out.ownPath = false;
        out.rejoining = false;
        out.canSeparate = false;
        out.blend = 0;
      }
      return;
    }

    if (dt === 0) {
      const ph = this.phase[slot];
      out.active = ph !== FREE;
      out.ownPath = ph === INTO_SEAT || ph === SEATED || ph === RISING;
      out.rejoining = ph === REJOIN;
      out.canSeparate = ph === TO_ENTRY || ph === REJOIN;
      out.blend = this.blend[slot];
      out.x = this.x[slot];
      out.y = this.y[slot];
      out.face = this.face[slot];
      out.walking = this.walking[slot] === 1;
      out.speed = this.speed[slot];
      return;
    }

    this.at[slot] = now;
    let ph = this.phase[slot];
    const moveSpeed = Math.max(1.25, Math.min(1.95, walkSpeed * 1.2));
    const maxStep = moveSpeed * dt;
    const maxTurn = STEP_TURN * dt;

    // 1. Entering / approaching a seat.
    if (hasWant && (sitting || (ph === FREE && Math.hypot(entries[wantSeat * 2] - curX, entries[wantSeat * 2 + 1] - curY) < APPROACH_RANGE))) {
      if (ph === FREE || ph === REJOIN || (this.seat[slot] !== wantSeat && ph !== RISING)) {
        if (ph === FREE) {
          this.x[slot] = curX;
          this.y[slot] = curY;
          this.face[slot] = curFace;
        }
        this.seat[slot] = wantSeat;
        this.blend[slot] = 0;
        this.speed[slot] = walkSpeed;
        ph = TO_ENTRY;
      }
    }

    // 2. Simulation stopped sitting (or aborted approach): smoothly rise out of our own seat.
    if (!sitting && !hasWant) {
      if (ph === SEATED || ph === INTO_SEAT) {
        ph = RISING;
      } else if (ph === TO_ENTRY) {
        ph = REJOIN;
        this.seat[slot] = -1;
      }
    } else if (!sitting && hasWant && ph === SEATED) {
      ph = RISING;
    }

    if (ph === FREE) {
      out.active = false;
      out.ownPath = false;
      out.rejoining = false;
      out.canSeparate = false;
      out.blend = 0;
      return;
    }

    let x = this.x[slot], y = this.y[slot], face = this.face[slot];
    let blend = this.blend[slot];
    let moved = 0;

    if (ph === REJOIN) {
      // Keep companions cleanly spaced even when nearby bench obstacles temporarily collapse
      // file slots onto the leader: displace a crowded target toward this member's aisle lane
      // until the real formation opens behind the leader.
      let tx = rejoinX, ty = rejoinY;
      let crowded = false;
      if (priorPoses && member > 0) {
        for (let pass = 0; pass < 2; pass += 1) {
          for (let k = 0; k < member; k += 1) {
            const ox = priorPoses[k].x, oy = priorPoses[k].y;
            const ddx = tx - ox, ddy = ty - oy;
            const dd = Math.hypot(ddx, ddy);
            if (dd < MIN_SEP) {
              crowded = true;
              const px = x - ox, py = y - oy, pd = Math.hypot(px, py);
              const ux = pd > 1e-4 ? px / pd : dd > 1e-4 ? ddx / dd : Math.cos(rejoinFace + Math.PI / 2);
              const uy = pd > 1e-4 ? py / pd : dd > 1e-4 ? ddy / dd : Math.sin(rejoinFace + Math.PI / 2);
              tx = ox + ux * (MIN_SEP + 0.04);
              ty = oy + uy * (MIN_SEP + 0.04);
            }
          }
        }
      }
      const catchSpeed = Math.min(2.15, Math.max(1.55, walkSpeed * 1.35));
      const stepCap = catchSpeed * dt;
      [x, y, moved] = moveToward(x, y, tx, ty, stepCap);
      // Never step into another already-positioned companion.
      if (priorPoses && member > 0) {
        for (let k = 0; k < member; k += 1) {
          const ox = priorPoses[k].x, oy = priorPoses[k].y;
          const sx = x - ox, sy = y - oy, sd = Math.hypot(sx, sy);
          if (sd < MIN_SEP) {
            const ux = sd > 1e-4 ? sx / sd : Math.cos(rejoinFace + Math.PI / 2);
            const uy = sd > 1e-4 ? sy / sd : Math.sin(rejoinFace + Math.PI / 2);
            const wantX = ox + ux * MIN_SEP;
            const wantY = oy + uy * MIN_SEP;
            [x, y] = moveToward(this.x[slot], this.y[slot], wantX, wantY, stepCap * 1.15);
            moved = Math.hypot(x - this.x[slot], y - this.y[slot]);
          }
        }
      }
      if (moved > 0.002) {
        face = turnToward(face, Math.atan2(y - this.y[slot], x - this.x[slot]), maxTurn);
      } else {
        face = turnToward(face, rejoinFace, maxTurn);
      }
      const remain = Math.hypot(rejoinX - x, rejoinY - y);
      const bagReady = !this.bagValid[slot] || this.bagErr[slot] <= 0.02;
      const done = !crowded && rejoinClear && remain <= Math.max(0.015, stepCap * 0.6) && bagReady;
      if (done) {
        this.phase[slot] = FREE;
        this.seat[slot] = -1;
        this.bagValid[slot] = 0;
        this.bagErr[slot] = 0;
      } else {
        this.phase[slot] = REJOIN;
      }
      this.blend[slot] = 0;
      this.x[slot] = x;
      this.y[slot] = y;
      this.face[slot] = face;
      this.speed[slot] = done ? Math.max(moved / dt, walkSpeed) : moved / dt;
      out.active = true;
      out.ownPath = false;
      out.rejoining = true;
      out.canSeparate = true;
      out.blend = 0;
      out.x = x;
      out.y = y;
      out.face = face;
      this.walking[slot] = moved > 0.002 ? 1 : 0;
      out.walking = this.walking[slot] === 1;
      out.speed = this.speed[slot];
      return;
    }

    const s = this.seat[slot];
    if (s < 0 || s * 3 + 2 >= seats.length || s * 2 + 1 >= entries.length) {
      this.clear(slot, serial, now);
      out.active = false;
      out.ownPath = false;
      out.rejoining = false;
      out.canSeparate = false;
      out.blend = 0;
      return;
    }

    const sx = seats[s * 3], sy = seats[s * 3 + 1], sface = seats[s * 3 + 2];
    const ex = entries[s * 2], ey = entries[s * 2 + 1];

    if (ph === TO_ENTRY) {
      let tx = ex, ty = ey;
      const distEntry = Math.hypot(ex - x, ey - y);
      if (distEntry > 0.25 && priorPoses && member > 0) {
        for (let k = 0; k < member; k += 1) {
          const ox = priorPoses[k].x, oy = priorPoses[k].y;
          const sx = x - ox, sy = y - oy, sd = Math.hypot(sx, sy);
          if (sd < MIN_SEP + 0.08) {
            const ux = sd > 1e-4 ? sx / sd : Math.cos(face + Math.PI / 2);
            const uy = sd > 1e-4 ? sy / sd : Math.sin(face + Math.PI / 2);
            tx += ux * (MIN_SEP + 0.08 - sd) * 1.4;
            ty += uy * (MIN_SEP + 0.08 - sd) * 1.4;
          }
        }
      }
      const dx = tx - x, dy = ty - y, d = Math.hypot(dx, dy);
      if (distEntry > 0.03) {
        [x, y, moved] = moveToward(x, y, tx, ty, maxStep);
        if (d > 0.01) face = turnToward(face, Math.atan2(dy, dx), maxTurn);
      } else {
        [x, y, moved] = moveToward(x, y, ex, ey, maxStep);
        if (sitting && Math.hypot(ex - x, ey - y) <= 0.01) {
          ph = INTO_SEAT;
        } else {
          face = turnToward(face, Math.atan2(sy - ey, sx - ex), maxTurn);
        }
      }
    }

    if (ph === INTO_SEAT) {
      const dx = sx - x, dy = sy - y, d = Math.hypot(dx, dy);
      if (d > 0.015) {
        [x, y, moved] = moveToward(x, y, sx, sy, maxStep);
        face = turnToward(face, sface, maxTurn);
        const near = Math.max(0, 1 - d / 0.35);
        blend = Math.min(0.35 * near, blend + dt / SIT_SECONDS);
      } else {
        x = sx;
        y = sy;
        face = turnToward(face, sface, maxTurn);
        blend = Math.min(1, blend + dt / SIT_SECONDS);
        if (blend >= 1 && Math.abs(wrapAngle(sface - face)) < 0.04) {
          face = sface;
          blend = 1;
          ph = SEATED;
        }
      }
    } else if (ph === SEATED) {
      x = sx;
      y = sy;
      face = sface;
      blend = 1;
    } else if (ph === RISING) {
      blend = Math.max(0, blend - dt / SIT_SECONDS);
      if (blend <= 0.65) {
        const dx = ex - x, dy = ey - y, d = Math.hypot(dx, dy);
        if (d > 0.02) {
          [x, y, moved] = moveToward(x, y, ex, ey, maxStep);
          face = turnToward(face, Math.atan2(dy, dx), maxTurn);
        } else {
          [x, y, moved] = moveToward(x, y, ex, ey, maxStep);
          if (blend <= 0 && Math.hypot(ex - x, ey - y) <= 0.01) {
            ph = REJOIN;
            this.seat[slot] = -1;
          }
        }
      }
    }

    this.phase[slot] = ph;
    this.walking[slot] = moved > 0.002 ? 1 : 0;
    this.blend[slot] = blend;
    this.x[slot] = x;
    this.y[slot] = y;
    this.face[slot] = face;
    this.speed[slot] = moved / dt;

    out.active = true;
    out.ownPath = ph === INTO_SEAT || ph === SEATED || ph === RISING;
    out.rejoining = false;
    out.canSeparate = ph === TO_ENTRY;
    out.blend = blend;
    out.x = x;
    out.y = y;
    out.face = face;
    out.walking = this.walking[slot] === 1;
    out.speed = this.speed[slot];
  }

  /**
   * Smoothly slew a carry-on matrix across discrete walk/idle/park flips during seat transitions,
   * while remaining bit-identical when paused or fully settled in a seat.
   */
  smoothBag(
    id: number,
    member: number,
    serial: number,
    now: number,
    fresh: boolean,
    active: boolean,
    target: THREE.Matrix4,
    out: THREE.Matrix4,
  ): THREE.Matrix4 {
    const slot = id * MAX_PARTY_MEMBERS + Math.min(member, MAX_PARTY_MEMBERS - 1);
    if (!active) {
      this.bagValid[slot] = 0;
      this.bagErr[slot] = 0;
      return out.copy(target);
    }
    const dt = now - this.bagAt[slot];
    const snap = fresh || !this.bagValid[slot] || this.serial[slot] !== serial || !(dt >= 0 && dt <= MAX_DT);
    target.decompose(_tPos, _tQuat, _tScale);
    if (snap) {
      this.bagValid[slot] = 1;
      this.bagAt[slot] = now;
      this.bagErr[slot] = 0;
      this.bagX[slot] = _tPos.x;
      this.bagY[slot] = _tPos.y;
      this.bagZ[slot] = _tPos.z;
      this.bagQx[slot] = _tQuat.x;
      this.bagQy[slot] = _tQuat.y;
      this.bagQz[slot] = _tQuat.z;
      this.bagQw[slot] = _tQuat.w;
      return out.copy(target);
    }
    if (dt === 0) {
      if (this.bagErr[slot] === 0) return out.copy(target);
      _cPos.set(this.bagX[slot], this.bagY[slot], this.bagZ[slot]);
      _cQuat.set(this.bagQx[slot], this.bagQy[slot], this.bagQz[slot], this.bagQw[slot]);
      return out.compose(_cPos, _cQuat, _one);
    }
    this.bagAt[slot] = now;
    const dx = _tPos.x - this.bagX[slot];
    const dy = _tPos.y - this.bagY[slot];
    const dz = _tPos.z - this.bagZ[slot];
    const dist = Math.hypot(dx, dy, dz);
    const maxStep = BAG_SPEED * dt;
    let nx = _tPos.x, ny = _tPos.y, nz = _tPos.z;
    let rem = 0;
    if (dist > maxStep && dist > 1e-6) {
      const f = maxStep / dist;
      nx = this.bagX[slot] + dx * f;
      ny = this.bagY[slot] + dy * f;
      nz = this.bagZ[slot] + dz * f;
      rem = dist - maxStep;
    }
    _cQuat.set(this.bagQx[slot], this.bagQy[slot], this.bagQz[slot], this.bagQw[slot]);
    const angle = _cQuat.angleTo(_tQuat);
    const maxAngle = BAG_TURN * dt;
    if (angle > maxAngle) {
      _cQuat.rotateTowards(_tQuat, maxAngle);
      rem = Math.max(rem, (angle - maxAngle) * 0.15);
    } else {
      _cQuat.copy(_tQuat);
    }
    this.bagX[slot] = nx;
    this.bagY[slot] = ny;
    this.bagZ[slot] = nz;
    this.bagQx[slot] = _cQuat.x;
    this.bagQy[slot] = _cQuat.y;
    this.bagQz[slot] = _cQuat.z;
    this.bagQw[slot] = _cQuat.w;
    this.bagErr[slot] = rem;
    if (rem <= 0.001) {
      this.bagErr[slot] = 0;
      return out.copy(target);
    }
    _cPos.set(nx, ny, nz);
    return out.compose(_cPos, _cQuat, _one);
  }

  /** Keep all companions cleanly separated while any member is walking to or from a seat. */
  separate(
    id: number,
    count: number,
    dt: number,
    seatPoses: readonly SeatPose[],
    memberPoses: readonly MemberPose[],
  ): void {
    if (count < 2 || !(dt > 0 && dt <= MAX_DT)) return;
    const maxPush = Math.min(0.026, dt * 1.45);
    for (let pass = 0; pass < 2; pass += 1) {
      for (let i = 0; i < count; i += 1) {
        const si = id * MAX_PARTY_MEMBERS + i;
        const moveI = !seatPoses[i].active || seatPoses[i].canSeparate;
        for (let j = i + 1; j < count; j += 1) {
          const sj = id * MAX_PARTY_MEMBERS + j;
          const moveJ = !seatPoses[j].active || seatPoses[j].canSeparate;
          if (!moveI && !moveJ) continue;
          const ax = seatPoses[i].active ? this.x[si] : memberPoses[i].x;
          const ay = seatPoses[i].active ? this.y[si] : memberPoses[i].y;
          const bx = seatPoses[j].active ? this.x[sj] : memberPoses[j].x;
          const by = seatPoses[j].active ? this.y[sj] : memberPoses[j].y;
          const dx = bx - ax;
          const dy = by - ay;
          const d = Math.hypot(dx, dy);
          if (d >= MIN_SEP) continue;
          const ux = d > 1e-4 ? dx / d : Math.cos(i * 1.7 + j);
          const uy = d > 1e-4 ? dy / d : Math.sin(i * 1.7 + j);
          const push = Math.min(maxPush, (MIN_SEP - d) * 0.55);
          if (moveI && moveJ) {
            const half = push * 0.5;
            if (seatPoses[i].active) {
              this.x[si] -= ux * half;
              this.y[si] -= uy * half;
              seatPoses[i].x = this.x[si];
              seatPoses[i].y = this.y[si];
            }
            memberPoses[i].x -= ux * half;
            memberPoses[i].y -= uy * half;
            if (seatPoses[j].active) {
              this.x[sj] += ux * half;
              this.y[sj] += uy * half;
              seatPoses[j].x = this.x[sj];
              seatPoses[j].y = this.y[sj];
            }
            memberPoses[j].x += ux * half;
            memberPoses[j].y += uy * half;
          } else if (moveI) {
            if (seatPoses[i].active) {
              this.x[si] -= ux * push;
              this.y[si] -= uy * push;
              seatPoses[i].x = this.x[si];
              seatPoses[i].y = this.y[si];
            }
            memberPoses[i].x -= ux * push;
            memberPoses[i].y -= uy * push;
          } else {
            if (seatPoses[j].active) {
              this.x[sj] += ux * push;
              this.y[sj] += uy * push;
              seatPoses[j].x = this.x[sj];
              seatPoses[j].y = this.y[sj];
            }
            memberPoses[j].x += ux * push;
            memberPoses[j].y += uy * push;
          }
        }
      }
    }
  }

  private clear(slot: number, serial: number, now: number): void {
    this.serial[slot] = serial;
    this.at[slot] = now;
    this.seat[slot] = -1;
    this.phase[slot] = FREE;
    this.walking[slot] = 0;
    this.blend[slot] = 0;
    this.speed[slot] = 0;
    this.bagValid[slot] = 0;
    this.bagErr[slot] = 0;
  }
}
