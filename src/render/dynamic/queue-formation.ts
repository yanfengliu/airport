// A party is one simulation point. Guide each walker and their case around
// the inside of the same queue, using only the positions already visited.
import { Obstacles } from '../../sim/behaviour/walking/obstacles.ts';
import type { People } from '../../sim/terminal/people.ts';
import { LANE_WIDTH, ROPE_FOOT, ROUND_OUT, SPACING, TURN_IN, type ServiceQueue } from '../../sim/terminal/queue.ts';
import { ease } from '../models/cabin-rig.ts';

interface Point { x: number; y: number; weight: number }
export interface QueueTow { weight: number; bend: number; compact: boolean }
interface Place extends Point, QueueTow { face: number; corner: number }
const make = (): Point => ({ x: 0, y: 0, weight: 0 });

// With a higher grip and bent elbow the outside wheel of a full-sized
// roller reaches about 64 cm from its owner. Move just far enough left
// to clear a post base, leaving the other sleeve inside its belt.
const LEFT = Math.max(0, .641 + ROPE_FOOT - TURN_IN);

// Guide the two ends of a simulation step. When sampling an individual
// place, project the chord through a bend onto its circular path too.
function guide(q: ServiceQueue, x: number, y: number, direct: boolean, p: Point | Place, leader = false) {
  const slot = 'face' in p ? p : undefined;
  const { shape, lanes } = q;
  const c = Math.cos(shape.heading), s = Math.sin(shape.heading);
  const a = (x - shape.x) * c + (y - shape.y) * s;
  const b = (y - shape.y) * c - (x - shape.x) * s;
  const end = shape.length / 2, last = lanes - 1;
  const first = -last * TURN_IN;
  // Walking around the outside of the enclosure is different from
  // walking through a lane. Never draw that walk across a side belt.
  if (Math.abs(b) >= -first + TURN_IN) {
    if (slot) { slot.bend = 0; slot.corner = 0; }
    else { p.x = x; p.y = y; p.weight = 0; }
    return;
  }
  const lane = Math.max(0, Math.min(last, Math.round((b - first) / LANE_WIDTH)));
  const mid = first + lane * LANE_WIDTH, sign = lane % 2 ? -1 : 1;
  // On a short line the way in is around the back rope, into the
  // first lane. Bring the case in before reaching that corner.
  const outside = Math.abs(a) - end;
  const across = b - mid;
  const entry = lane === 0 && direct && a < 0 || lane === last && a * sign < 0;
  const opening = entry && outside > -TURN_IN;
  const boundary = ease((TURN_IN - first - Math.abs(b)) / .35);
  const w = boundary * (opening
    ? ease(1 + (ROUND_OUT - outside) / .9) * ease((1 - Math.abs(across)) / .86)
    : ease(1 - Math.max(0, outside) / ROUND_OUT));
  const firstHalf = a * sign >= 0;
  const join = firstHalf ? lane > 0 : lane < last;
  const curved = join && !entry && outside > -LANE_WIDTH && outside <= 0 && boundary > 0;
  if (slot) {
    const roped = !entry && join && outside < 0;
    slot.bend = roped && a > 0 ? ease((outside + 2.1) / .87) : 0;
    slot.corner = roped ? ease((outside + 3.2) / 1.35) : 0;
    if (!curved) return;
  }
  const straighten = ease((ROUND_OUT - outside) / (TURN_IN + ROUND_OUT));
  let targetA = a, targetB = b + w * (sign * LEFT - across * straighten);
  // Round a hairpin about the last post, keeping a familiar pace
  // on the outside and taking shorter steps on the inside.
  if (curved) {
    const pivot = mid + (firstHalf ? -TURN_IN : TURN_IN);
    const side = Math.sign(a);
    const angle = Math.atan2(outside + LANE_WIDTH, b - pivot);
    let radius = TURN_IN + side * LEFT;
    if (slot) {
      slot.face = shape.heading + (side > 0 ? -angle : Math.PI + angle);
      if (side < 0) {
        // The axle passes the outside post about 30° after the body.
        // Cut slightly inside, lifting the handle as the wheels pass.
        const arc = (angle - 2 * Math.PI / 3) ** 2;
        if (leader) radius -= .045 * Math.exp(-arc / .42);
        slot.bend = -Math.exp(-arc / .17);
      }
    }
    targetA += boundary * (side * (end - LANE_WIDTH + radius * Math.sin(angle)) - targetA);
    targetB += boundary * (pivot + radius * Math.cos(angle) - targetB);
  }
  p.x = shape.x + c * targetA - s * targetB;
  p.y = shape.y + s * targetA + c * targetB;
  p.weight = w;
}

class Trail {
  serial = 0;
  direct = false;
  queue!: ServiceQueue;
  swing = 0;
  seen = 0;
  at = -Infinity;
  fromX = NaN;
  fromY = NaN;
  readonly previous: Point[] = [];
  readonly head = make();
  readonly next = make();
  face = 0;
  readonly places: Place[] = [];

  advance(p: People, id: number, q: ServiceQueue, alpha: number, now: number, fresh: boolean, face: number) {
    const px = p.px[id], py = p.py[id];
    const { shape } = q;
    const c = Math.cos(shape.heading), s = Math.sin(shape.heading);
    if (fresh || this.queue !== q || p.serial[id] !== this.serial || now < this.at || now - this.at > .65
      || Math.hypot(this.head.x - px, this.head.y - py) > 2) {
      this.previous.length = 0;
      const across = (py - shape.y) * c - (px - shape.x) * s;
      this.direct = Math.abs(across + (q.lanes - 1) * TURN_IN) < .31 && Math.cos(face - shape.heading) > .94;
      this.fromX = NaN;
    }
    this.queue = q;
    const a = (px - shape.x) * c + (py - shape.y) * s;
    if (a < -shape.length / 2) this.direct = p.queueAhead[id] <= shape.length - LANE_WIDTH;
    const direct = this.direct;
    this.at = now;
    this.serial = p.serial[id];
    if (this.fromX !== px || this.fromY !== py) {
      this.fromX = px;
      this.fromY = py;
      // Keep a bounded history in simulation ticks, never display frames.
      const from = this.previous.length >= 14 ? this.previous.pop()! : make();
      guide(q, px, py, direct, from);
      this.previous.unshift(from);
    }
    const from = this.previous[0], to = this.next;
    guide(q, p.x[id], p.y[id], direct, to);
    this.head.x = from.x + alpha * (to.x - from.x);
    this.head.y = from.y + alpha * (to.y - from.y);
    this.head.weight = from.weight + alpha * (to.weight - from.weight);
    const dx = to.x - from.x, dy = to.y - from.y;
    const quarter = Math.PI / 2;
    const straight = q.shape.heading + Math.round((face - q.shape.heading) / quarter) * quarter;
    // An outside turn needs a little more trailing room for the case.
    // After a .96 m separation still leave .66 m for the next party.
    const along = (this.head.x - shape.x) * c + (this.head.y - shape.y) * s;
    this.swing = Math.min(.33, Math.max(0, p.room(id) - 1.62)) * ease((along - shape.length / 2 + 2.9) / 1.5);
    this.face = Math.hypot(dx, dy) > .02 ? Math.atan2(dy, dx) : face + (straight - face) * this.head.weight;
  }

  place(member: number, depth: number, size: number) {
    const out = this.places[member] ??= { ...make(), face: 0, bend: 0, corner: 0, compact: false };
    // Feet and packs take more space between two adults. In a tight
    // four-person file use part of the shorter children's gap, keeping
    // the total length and the next party's place unchanged.
    const spare = size === 4 ? Math.max(0, Math.min(depth - .55, (SPACING - depth) * .9)) : 0;
    const extra = member === 1 ? .4 * spare : member === 2 ? spare : 0;
    let tail = this.head, face = this.face, remaining = member * depth + extra + (size === 2 && member ? this.swing : 0);
    let weight = tail.weight;
    for (const last of this.previous) {
      if (!member) break;
      const dx = tail.x - last.x, dy = tail.y - last.y, span = Math.hypot(dx, dy);
      if (span < .0001) continue;
      face = Math.atan2(dy, dx);
      weight = tail.weight + (last.weight - tail.weight) * Math.min(1, remaining / span);
      if (span >= remaining) break;
      remaining -= span;
      tail = last;
    }
    const beside = member >= 2 ? .075 * weight : 0;
    out.x = tail.x - remaining * Math.cos(face) - Math.sin(face) * beside;
    out.y = tail.y - remaining * Math.sin(face) + Math.cos(face) * beside;
    out.face = face;
    out.weight = weight;
    guide(this.queue, out.x, out.y, this.direct, out, member === 0);
    if (member === 0 && !out.corner) this.swing = 0;
    return out;
  }
}

/** Release a trail as soon as its party leaves the near pass. */
export class QueueFormation {
  private readonly paths = new Map<number, Trail>();
  private readonly entries = new WeakMap<ServiceQueue, { level: Obstacles; version: number; open: Obstacles; ax: number; ay: number }>();
  private frame = 0;

  begin() { this.frame++; }

  end() {
    for (const [id, path] of this.paths) if (path.seen !== this.frame) this.paths.delete(id);
  }

  // The walking grid closes the back of the first lane to passers-by.
  // A short queue admits its own parties there. Until the last companion
  // steps through, keep all real obstacles and omit just that virtual edge.
  entering(level: Obstacles, queue: ServiceQueue, x: number, y: number) {
    if (queue.lanes < 2) return level;
    const cached = this.entries.get(queue);
    if (cached?.level === level && cached.version === level.version) {
      return Math.abs(x - cached.ax) <= 4 && Math.abs(y - cached.ay) <= 4 ? cached.open : level;
    }
    const [ax, ay, bx, by] = queue.firstLaneBack();
    // Four people, their stagger, and shoulder clearance fit inside
    // the extra five metres. A segment may appear in several buckets.
    const open = new Obstacles(), seen = new Set<string>();
    level.each(ax - 9, ay - 9, ax + 9, ay + 9, (a, b, c, d) => {
      if (a === ax && b === ay && c === bx && d === by) return;
      const key = [a, b, c, d].join(',');
      if (seen.has(key)) return;
      seen.add(key);
      open.add(a, b, c, d);
    });
    this.entries.set(queue, { level, version: level.version, open, ax, ay });
    return Math.abs(x - ax) <= 4 && Math.abs(y - ay) <= 4 ? open : level;
  }

  follow(p: People, id: number, alpha: number, now: number, fresh: boolean, face: number) {
    const queue = p.queueAt(p.queue[id]);
    if (!queue || !queue.inside(p.px[id], p.py[id], -2.2)) return;
    let path = this.paths.get(id);
    if (!path) {
      path = new Trail();
      this.paths.set(id, path);
    }
    path.seen = this.frame;
    path.advance(p, id, queue, alpha, now, fresh, face);
    return path;
  }
}
