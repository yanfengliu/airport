// Shorten a pair of dipped beams at the vehicle in front. Store every nearby
// car before casting so that draw order, a crossing lane and an approaching
// queue all give the same answer. All horizontal coordinates are map metres.
import { Matrix4, Vector3 } from 'three';
import { VEHICLE_LENGTH, type Vehicle } from '../../sim/roads/traffic.ts';
import type { Pose } from '../../sim/roads/pose.ts';
import type { VehicleLights } from '../models/vehicle-lights.ts';
import { BEAM_DISTANCE, BEAM_REACH, type HeadlightBeams } from './headlight-beams.ts';
import type { RoadContact } from './road-contact.ts';

const REACH = BEAM_REACH + Math.max(...Object.values(VEHICLE_LENGTH));
const CELL = REACH + 2;
const key = (i: number, j: number) => i * 65536 + j;

class Body {
  x = 0;
  y = 0;
  h = 0;
  halfLength = 0;
  halfWidth = 0;
  height = 0;
  c = 0;
  s = 0;
  pitch = 0;
  grade = 0;
  roll = 0;
  lensX = 0;
  lensY = 0;
  lensH = 0;
  span = 0;
  next?: Body;
}

/** The first side of the other vehicle met by the central ray in plan.
 * Exclude the street below a bridge and opposing lanes separated by a median. */
function contact(a: Body, b: Body, limit: number): number {
  const dx = b.x - a.lensX, dy = b.y - a.lensY;
  if (Math.abs(dx) > REACH || Math.abs(dy) > REACH) return limit;
  const u = dx * b.c + dy * b.s, v = dy * b.c - dx * b.s;
  const du = a.c * b.c + a.s * b.s, dv = a.s * b.c - a.c * b.s;
  let enter = 0, leave = limit;
  if (Math.abs(du) < 1e-7) {
    if (Math.abs(u) > b.halfLength) return limit;
  } else {
    enter = Math.max(enter, u / du - b.halfLength / Math.abs(du));
    leave = Math.min(leave, u / du + b.halfLength / Math.abs(du));
  }
  if (Math.abs(dv) < 1e-7) {
    if (Math.abs(v) > b.halfWidth) return limit;
  } else {
    enter = Math.max(enter, v / dv - b.halfWidth / Math.abs(dv));
    leave = Math.min(leave, v / dv + b.halfWidth / Math.abs(dv));
  }
  if (enter >= leave) return limit;
  const base = b.h + (enter * du - u) * b.grade;
  const above = a.lensH + enter * a.grade - base;
  if (above < -0.1 || above > b.height + 0.2) return limit;
  return enter;
}

export class BeamObstacles {
  private readonly cells = new Map<number, Body>();
  private readonly cars: Body[] = [];
  private count = 0;
  private eye?: Vector3;
  private readonly left = new Vector3();
  private readonly right = new Vector3();

  begin(eye?: Vector3): void {
    this.count = 0;
    this.cells.clear();
    this.eye = eye;
  }

  add(v: Vehicle, pose: Pose, ground: Pick<RoadContact, 'height' | 'pitch' | 'roll'>,
    front: VehicleLights['front'], matrix: Matrix4): void {
    const { x, y } = pose;
    if (front.length < 2) return;
    const eye = this.eye;
    if (eye && (x - eye.x) ** 2 + (y + eye.z) ** 2 + (ground.height - eye.y) ** 2 > (BEAM_DISTANCE + REACH) ** 2) return;
    const a = this.cars[this.count] ??= new Body();
    this.count++;
    a.x = x;
    a.y = y;
    a.h = ground.height;
    a.pitch = ground.pitch;
    a.grade = Math.tan(a.pitch);
    a.roll = ground.roll;
    a.c = Math.cos(pose.heading);
    a.s = Math.sin(pose.heading);
    const left = this.left.copy(front[0]).applyMatrix4(matrix);
    const right = this.right.copy(front[1]).applyMatrix4(matrix);
    a.lensX = (left.x + right.x) / 2;
    a.lensY = -(left.z + right.z) / 2;
    a.lensH = (left.y + right.y) / 2;
    a.span = left.distanceTo(right) / 2;
    a.halfLength = v.length * Math.cos(a.pitch) / 2;
    // Approximate the opaque cross-section. A truck blocks along the trailer too.
    const large = v.kind === 'truck' || v.kind === 'bus' || v.kind === 'shuttle';
    a.halfWidth = large ? 1.23 : Math.max(0.9, a.span + 0.18);
    a.height = large ? 3.2 : v.kind === 'van' ? 2.15 : 1.55;
    const cell = key(Math.floor(x / CELL), Math.floor(y / CELL));
    a.next = this.cells.get(cell);
    this.cells.set(cell, a);
  }

  project(beams: Pick<HeadlightBeams, 'add'>): void {
    const eye = this.eye;
    for (let n = 0; n < this.count; n++) {
      const a = this.cars[n];
      if (eye && (a.lensX - eye.x) ** 2 + (a.lensY + eye.z) ** 2 + (a.lensH - eye.y) ** 2 >= BEAM_DISTANCE ** 2) continue;
      const bx = Math.floor(a.lensX / CELL), by = Math.floor(a.lensY / CELL);
      let limit = BEAM_REACH * Math.cos(a.pitch);
      for (let i = bx - 1; i <= bx + 1; i++) for (let j = by - 1; j <= by + 1; j++) {
        for (let b = this.cells.get(key(i, j)); b; b = b.next) {
          if (a !== b) limit = contact(a, b, limit);
        }
      }
      beams.add(a.lensX, a.lensY, a.lensH, a.c, a.s, a.pitch, a.span, a.roll, limit / Math.cos(a.pitch));
    }
  }
}
