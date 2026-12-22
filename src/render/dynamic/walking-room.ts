// The route planner moves each party as a point. Let neighbouring parties
// make room for one another using the actual places of the adults, children
// and cases, without moving that point or feeding offsets back into the route.
import type { Obstacles } from '../../sim/behaviour/walking/obstacles.ts';
import type { MemberPose } from './party-members.ts';
import type { SeatPose } from './seat-transition.ts';

interface Placement extends MemberPose, Pick<SeatPose, 'active' | 'blend' | 'rejoining'> {
  adjusted: boolean;
  sidestep: number;
}

interface Step {
  frame: number;
  heading: number;
  fromX: number;
  fromY: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  yaw: number;
  speed: number;
  reach: number;
}

interface Walker {
  pose: Placement;
  step: Step;
  record: Step;
  preview: Step;
  x: number;
  y: number;
  radius: number;
  bag: boolean;
  bx: number;
  by: number;
  clear: number;
  bagClear: number;
  ahead: number;
  dx: number;
  dy: number;
  fresh: boolean;
}

class Party {
  readonly poses: Placement[] = [];
  readonly members: Walker[] = [];
  count = 0;
  floor = 0;
  height = 0;
  bounds?: Obstacles;
  reach = 0;
  x = 0;
  y = 0;
  vx = 0;
  vy = 0;
  yielding = false;
  next?: Party;
  readonly neighbours: Party[] = [];

  // Project the whole formation, with trailing bags, on a passing axis.
  edge(x: number, y: number) {
    let edge = -Infinity;
    for (let i = 0; i < this.count; i++) {
      const w = this.members[i], p = w.x * x + w.y * y;
      edge = Math.max(edge, p + w.radius);
      if (w.bag) edge = Math.max(edge, p + w.bx * x + w.by * y + BAG);
    }
    return edge;
  }

  shift(x: number, y: number) {
    this.yielding = true;
    for (let i = 0; i < this.count; i++) {
      this.members[i].x += x;
      this.members[i].y += y;
    }
    this.x += x;
    this.y += y;
  }
}

const BAG = .27;
const CELL = 5;
const MAX_REACH = 1.45;
const FADE_IN = 38;
const FADE_OUT = 55;

function clamp(t: number) {
  return Math.min(1, Math.max(0, t));
}
function ease(t: number) {
  return t * t * (3 - 2 * t);
}

// Before an encounter, estimate time to closest approach. Moving the
// whole family sideways first avoids aiming at the gap between a parent
// and their child. In a head-on tie each walker keeps to their right.
function anticipate(a: Party, b: Party, dt: number) {
  const vx = a.vx - b.vx, vy = a.vy - b.vy;
  const vv = vx * vx + vy * vy;
  if (vv < .0225) return;
  const dx = b.x - a.x, dy = b.y - a.y;
  const speed = Math.sqrt(vv), ux = vx / speed, uy = vy / speed;
  const along = dx * ux + dy * uy;
  if (along < -.75 || along > speed * 1.6 + 1.2) return;
  const left = dy * ux - dx * uy;
  if (Math.abs(left) > 3) return;
  const side = left < -.05 ? -1 : 1;
  const nx = -uy * side, ny = ux * side;
  const overlap = a.edge(nx, ny) + b.edge(-nx, -ny) + .15;
  if (overlap <= 0) return;
  const front = a.edge(ux, uy) + b.edge(-ux, -uy);
  const back = a.edge(-ux, -uy) + b.edge(ux, uy);
  if (back <= 0) return;
  const weight = ease(clamp(1 + front / (speed * 1.6))) * clamp(back / .5);
  const fresh = a.reach && a.members[0].fresh || b.reach && b.members[0].fresh;
  const push = overlap * (fresh ? weight : 1 - Math.exp(-7 * dt * weight));
  if (push <= 0) return;
  const leftShare = a.reach ? (b.reach ? b.count / (a.count + b.count) : 1) : 0;
  if (a.reach) a.shift(-nx * push * leftShare, -ny * push * leftShare);
  if (b.reach) b.shift(nx * push * (1 - leftShare), ny * push * (1 - leftShare));
}

function move(party: Party, walker: Walker, dx: number, dy: number, together: boolean) {
  party.yielding = true;
  if (together && party.count > 1) {
    party.shift(dx * .57, dy * .57);
    dx *= .43;
    dy *= .43;
  }
  walker.x += dx;
  walker.y += dy;
}

function separate(a: Party, p: Walker, b: Party, q: Walker, dx: number, dy: number, gap: number) {
  const d2 = dx * dx + dy * dy;
  if (d2 >= gap * gap) return;
  const d = Math.sqrt(d2), different = a !== b;
  if (d < .00001) {
    dx = Math.sin(p.pose.face);
    dy = -Math.cos(p.pose.face);
  } else {
    dx /= d;
    dy /= d;
  }
  const shift = (gap - d) / (a.reach && b.reach ? 2 : 1);
  if (a.reach) move(a, p, dx * shift, dy * shift, different);
  if (b.reach) move(b, q, -dx * shift, -dy * shift, different);
}

function place(a: Party, b: Party) {
  for (let i = 0; i < a.count; i++) {
    const p = a.members[i];
    for (let j = a === b ? i + 1 : 0; j < b.count; j++) {
      const q = b.members[j];
      if (Math.abs(p.x - q.x) > 2.2 || Math.abs(p.y - q.y) > 2.2) continue;
      if (p.bag) separate(a, p, b, q, p.x + p.bx - q.x, p.y + p.by - q.y, BAG + q.radius);
      if (q.bag) separate(a, p, b, q, p.x - q.x - q.bx, p.y - q.y - q.by, p.radius + BAG);
      if (p.bag && q.bag) separate(a, p, b, q, p.x + p.bx - q.x - q.bx, p.y + p.by - q.y - q.by, 2 * BAG);
      // A child following a parent needs space for the parent's backswing
      // and trailing foot even when their shoulders would fit side by side.
      const following = a === b && i < 2 && j >= 2;
      separate(a, p, b, q, p.x - q.x, p.y - q.y, p.radius + q.radius + (following ? .09 : a === b ? -.015 : .07));
    }
  }
}

function freeOfWall(level: Obstacles, p: Walker, x: number, y: number) {
  if (level.crosses(p.pose.x, p.pose.y, x, y) || level.clearance(x, y, p.clear) < p.clear - 1e-6) return false;
  if (p.ahead > 0 && (level.crosses(x, y, x + p.dx, y + p.dy)
    || level.clearance(x + p.dx, y + p.dy, p.ahead) < p.ahead - 1e-6)) return false;
  if (!p.bag) return true;
  const bx = p.pose.x + p.bx, by = p.pose.y + p.by;
  if (p.bagClear < 0) p.bagClear = level.clearance(bx, by, BAG);
  return !level.crosses(bx, by, x + p.bx, y + p.by) && level.clearance(x + p.bx, y + p.by, p.bagClear) >= p.bagClear - 1e-6;
}

// The simulated path already respects the furniture. Limit any new
// displacement to the same side of a wall, keeping shoulder clearance.
function limit(a: Party, p: Walker) {
  const x = p.pose.x, y = p.pose.y, dx = p.x - x, dy = p.y - y;
  const d2 = dx * dx + dy * dy;
  if (d2 === 0) return;
  let fraction = Math.min(1, a.reach / Math.sqrt(d2));
  const level = a.bounds;
  if (level) {
    if (p.clear < 0) {
      p.clear = level.clearance(x, y, Math.min(.29, p.radius));
      // Leave the next half-step free too. At the end of a bench the
      // closest point can be on its short end, trapping a trailing child.
      p.dx = a.vx * .48;
      p.dy = a.vy * .48;
      p.ahead = level.crosses(x, y, x + p.dx, y + p.dy) ? 0 : level.clearance(x + p.dx, y + p.dy, p.clear);
    }
    let px = x + fraction * dx, py = y + fraction * dy;
    // Keep tangential speed around an end post. A radial clamp alone
    // can move a child back to the leader as soon as they turn a corner.
    if (level.clearance(px, py, p.clear) < p.clear - 1e-6) {
      level.each(px - p.clear, py - p.clear, px + p.clear, py + p.clear, (u, v, s, t) => {
        const ex = s - u, ey = t - v;
        const k = clamp(((px - u) * ex + (py - v) * ey) / (ex * ex + ey * ey || 1));
        const rx = px - u - k * ex, ry = py - v - k * ey;
        const d = Math.sqrt(rx * rx + ry * ry);
        if (d < 1e-6 || d >= p.clear) return;
        px += rx * (p.clear / d - 1);
        py += ry * (p.clear / d - 1);
      });
    }
    if ((px - x) ** 2 + (py - y) ** 2 <= a.reach * a.reach + 1e-6
      && freeOfWall(level, p, px, py)) {
      p.x = px;
      p.y = py;
      return;
    }
    let lo = 0, hi = fraction;
    for (let i = 0; i < 8; i++) {
      const u = x + fraction * dx, v = y + fraction * dy;
      if (freeOfWall(level, p, u, v)) {
        if (!i) break;
        lo = fraction;
      } else hi = fraction;
      fraction = (lo + hi) * .5;
      if (i === 7) fraction = lo;
    }
  }
  p.x = x + fraction * dx;
  p.y = y + fraction * dy;
}

export class WalkingRoom {
  private readonly parties: Party[] = [];
  private count = 0;
  private frame = 0;
  private time = -Infinity;
  private dt = 0;
  private preview = false;
  private displayed = -Infinity;
  private elapsed = 0;
  private readonly tracks = new Map<number, Step>();
  private readonly cells = new Map<number, Party>();
  private readonly active: Party[] = [];

  begin(time: number) {
    this.frame++;
    this.dt = time - this.time;
    this.elapsed = time - this.displayed;
    this.displayed = time;
    // Between planning steps evaluate a live pose from the last settled
    // solution. Previewing an extra display frame must not apply a second
    // round of crowd pressure to a group squeezed against a wall.
    this.preview = this.dt > 0 && this.dt < 1 / 30 - 1e-8;
    if (!this.preview) this.time = time;
    this.count = this.active.length = 0;
    this.cells.clear();
    for (const [key, step] of this.tracks) if (step.frame !== this.frame - 1) this.tracks.delete(key);
  }

  /** Reuse this frame's pose storage as the two drawing passes advance. */
  hold(count: number, members: MemberPose[], seats: SeatPose[]) {
    const party = this.parties[this.count] ??= new Party();
    this.count++;
    party.count = count;
    for (let i = 0; i < count; i++) {
      const p = members[i], s = seats[i];
      const out = party.poses[i] ??= { ...p, active: false, blend: 0, rejoining: false, adjusted: false, sidestep: 0 };
      out.x = p.x;
      out.y = p.y;
      out.face = p.face;
      out.speed = p.speed;
      out.walked = p.walked;
      out.walking = p.walking;
      out.traits = p.traits;
      out.active = s.active;
      out.blend = s.blend;
      out.rejoining = s.rejoining;
      out.adjusted = false;
      out.sidestep = 0;
    }
    return party;
  }

  add(a: Party, serial: number, floor: number, bounds: Obstacles | undefined, range2: number,
    free: boolean, vx: number, vy: number, luggage: number, height = 0) {
    if (range2 >= FADE_OUT * FADE_OUT) return;
    const fade = ease(clamp((FADE_OUT - Math.sqrt(range2)) / (FADE_OUT - FADE_IN)));
    a.reach = free ? MAX_REACH * fade : 0;
    a.floor = floor;
    a.height = height;
    a.bounds = bounds;
    a.vx = free ? vx : 0;
    a.vy = free ? vy : 0;
    a.yielding = false;
    a.neighbours.length = 0;
    a.x = a.y = 0;
    for (let i = 0; i < a.count; i++) {
      const pose = a.poses[i], key = serial * 4 + i;
      let step = this.tracks.get(key);
      const fresh = !step || this.dt < 0 || this.dt > .8 || step.frame !== this.frame - 1
        || Math.abs(pose.x - step.fromX) + Math.abs(pose.y - step.fromY) > 4;
      if (!step) {
        step = { frame: 0, heading: pose.face, fromX: 0, fromY: 0, x: 0, y: 0, vx: 0, vy: 0, yaw: 0, speed: 0, reach: 0 };
        this.tracks.set(key, step);
      }
      const p = a.members[i] ??= { pose, step, record: step, preview: { ...step }, x: 0, y: 0, radius: i >= 2 ? .33 : .43,
        bag: false, bx: 0, by: 0, clear: -1, bagClear: -1, ahead: 0, dx: 0, dy: 0, fresh };
      p.step = p.record = step;
      p.clear = p.bagClear = -1;
      p.fresh = fresh || !step.reach || (!this.dt && (pose.x !== step.fromX || pose.y !== step.fromY || step.reach !== a.reach));
      if (this.preview && !p.fresh) {
        step.frame = this.frame;
        p.step = Object.assign(p.preview, step);
      }
      const retain = p.fresh || !a.reach ? 0 : Math.exp(-.95 * this.dt);
      if (retain && Math.abs(step.x) + Math.abs(step.y) > .001) a.yielding = true;
      p.x = pose.x + retain * step.x;
      p.y = pose.y + retain * step.y;
      p.bag = i < luggage;
      if (p.bag) {
        // The case is an extra footprint. Its final transform still comes
        // from the submitted hand pose and the model's own wheel contact.
        const face = pose.face + (p.fresh ? 0 : step.yaw);
        const c = Math.cos(face), s = Math.sin(face);
        const back = pose.walking ? .62 : -.05, right = pose.walking ? .51 : .42;
        p.bx = -back * c + right * s;
        p.by = -back * s - right * c;
      }
      a.x += p.x / a.count;
      a.y += p.y / a.count;
    }
    // Bound the work even if many parties have spawned at one point.
    // At five metres a cell, one ring includes an oncoming pair's lookahead.
    const cell = Math.floor(a.x / CELL) + Math.floor(a.y / CELL) * 4096 + floor * 16777216;
    for (let y = -1; y <= 1; y++) for (let x = -1; x <= 1; x++) {
      let b = this.cells.get(cell + x + y * 4096);
      for (let i = 0; b && i < 16; i++, b = b.next) {
        if (!(a.reach || b.reach) || a.floor !== b.floor || Math.abs(a.height - b.height) > 1.5) continue;
        if ((a.x - b.x) ** 2 + (a.y - b.y) ** 2 > CELL * CELL) continue;
        a.neighbours.push(b);
      }
    }
    a.next = this.cells.get(cell);
    this.cells.set(cell, a);
    this.active.push(a);
  }

  resolve() {
    for (const a of this.active) for (const b of a.neighbours) anticipate(a, b, this.dt);
    for (let k = 0; k < 5; k++) {
      for (const a of this.active) {
        for (const b of a.neighbours) place(a, b);
        if (a.yielding && a.count > 1) place(a, a);
      }
      for (const a of this.active) if (a.reach) {
        for (let i = 0; i < a.count; i++) limit(a, a.members[i]);
      }
    }
    for (const a of this.active) {
      for (let i = 0; i < a.count; i++) this.finish(a, a.members[i]);
    }
  }

  private finish(a: Party, p: Walker) {
    const pose = p.pose, step = p.step;
    step.frame = this.frame;
    step.reach = a.reach;
    const dt = this.dt;
    if (p.fresh || !a.reach || (!a.yielding && dt > 0)) {
      step.x = a.yielding ? p.x - pose.x : 0;
      step.y = a.yielding ? p.y - pose.y : 0;
      step.vx = a.vx;
      step.vy = a.vy;
      step.yaw = p.fresh || !a.reach ? 0 : step.yaw * Math.exp(-5 * dt);
      step.speed = pose.speed;
    } else if (dt > 0) {
      // Limit the world step, including a change of formation or a child
      // rounding the end of a row of seats, not only the extra side step.
      const fromX = step.fromX + step.x, fromY = step.fromY + step.y;
      const dx = p.x - fromX, dy = p.y - fromY;
      const pace = Math.sqrt(a.vx * a.vx + a.vy * a.vy);
      const rate = Math.max(dt, Math.sqrt(dx * dx + dy * dy) / Math.max(1.8, pace + .7));
      const ax = dx / rate - step.vx, ay = dy / rate - step.vy;
      const gain = Math.min(1, 5.5 * dt / (Math.sqrt(ax * ax + ay * ay) || 1e-6));
      if (rate > dt || (gain < 1 && (p.x !== pose.x || p.y !== pose.y || step.x || step.y))) {
        p.x = fromX + (step.vx + ax * gain) * dt;
        p.y = fromY + (step.vy + ay * gain) * dt;
        // Anticipation is a target. Only present contact can override the
        // speed bound on this frame.
        p.ahead = 0;
        limit(a, p);
      }
      step.vx = (p.x - fromX) / dt;
      step.vy = (p.y - fromY) / dt;
      const excess = Math.sqrt(step.vx ** 2 + step.vy ** 2) / Math.max(1.8, pace + .7);
      if (excess > 1) {
        step.vx /= excess;
        step.vy /= excess;
      }
      step.x = p.x - pose.x;
      step.y = p.y - pose.y;
      step.speed += (Math.hypot(step.vx, step.vy) - step.speed) * (1 - Math.exp(-12 * dt));
      const yaw = Math.atan2(a.vx * step.vy - a.vy * step.vx, a.vx * step.vx + a.vy * step.vy);
      const aim = Math.max(-.38, Math.min(.38, yaw));
      step.yaw += (aim - step.yaw) * (1 - Math.exp(-5 * dt));
    }
    step.fromX = pose.x;
    step.fromY = pose.y;
    if (Math.abs(step.x) + Math.abs(step.y) + Math.abs(step.yaw) < 1e-6) {
      p.record.heading = pose.face;
      return;
    }
    pose.x += step.x;
    pose.y += step.y;
    const angle = pose.face + step.yaw - p.record.heading;
    const turn = Math.atan2(Math.sin(angle), Math.cos(angle));
    const arc = p.fresh || this.elapsed < 0 ? Math.PI : 4 * this.elapsed;
    pose.face = p.record.heading += Math.max(-arc, Math.min(arc, turn));
    pose.speed = step.speed;
    pose.walking ||= step.speed > .18;
    pose.adjusted = true;
    pose.sidestep = ease(clamp(Math.sqrt(step.x * step.x + step.y * step.y) / .45));
  }
}
