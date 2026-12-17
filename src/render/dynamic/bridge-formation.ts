// Through a swivel, families tuck into single file. A trailing member follows the
// same bend as the leader rather than stepping backwards through the wall at the corner.
import { JET_BRIDGE, type WalkwayPoint } from '../../shared/jet-bridge.ts';
import { bridgeOffset, BRIDGE_FILE_SPACING, BRIDGE_FLOW, type People } from '../../sim/terminal/people.ts';

interface Turn {
  points: readonly WalkwayPoint[];
  step: number;
  start: number;
  along: number;
  bags: number;
  bends?: Bend[];
  door: number;
  spread: number;
  link?: number;
  entered: number;
  swivel?: { point: WalkwayPoint; from: number; half: number; distance: number };
}

interface Bend {
  back: number;
  face: number;
  turn: number;
  outward: number;
}

// A file spaced along a centreline can still fold into itself. For two people astride
// a corner the shortest chord is spacing × cos(turn / 2). Move both steps a little
// towards the outside of the turn to recover the missing distance. The change is
// shared between the two legs and tapers back to the centreline within one metre.
const BODY_GAP = 0.475;
const PIVOT = 0.39;
const FADE = 0.58;
const CAB = JET_BRIDGE.door - JET_BRIDGE.drum;
const LANDING = JET_BRIDGE.drum - JET_BRIDGE.tunnel[1];
const ARC = 0.72;

/** The last three points of a docked walkway give the level cab and
 * plate. A boarding party may also have a private leg past the door. */
export function bridgeCab(people: People, id: number): number {
  const points = people.bridgePoints(id);
  if (!points) return 0;
  const end = people.boardingDoor(id)?.index ?? points.length - 1;
  if (end < 3) return 0;
  const pivot = points[end - 2], face = points[end - 1], sill = points[end];
  if (Math.abs(Math.hypot(pivot.x - face.x, pivot.y - face.y) - CAB) > 0.001) return 0;
  return CAB + Math.hypot(sill.x - face.x, sill.y - face.y);
}

function bendsBehind(turn: Turn, file: number): Bend[] | undefined {
  const { points, start, step } = turn;
  let back = turn.along;
  let bends: Bend[] | undefined;
  for (let i = start; points[i - step] && back < file + 1; i -= step) {
    const a = points[i - step], b = points[i], c = points[i + step];
    const dx = b.x - a.x, dy = b.y - a.y, ex = c.x - b.x, ey = c.y - b.y;
    const dot = dx * ex + dy * ey;
    if (dot < 0) {
      const angle = Math.atan2(dx * ey - dy * ex, dot);
      const missing = BODY_GAP - BRIDGE_FILE_SPACING * Math.cos(angle / 2);
      if (missing > 0) {
        // Ease in when a leader starts a new leg. At a scanner that next leg is
        // recorded as the leader walks, so there may be no advance sight of it.
        const outward = Math.min(1, back / 0.28) * missing / (2 * Math.sin(angle / 2));
        (bends ??= []).push({ back, face: Math.atan2(dy, dx), turn: angle, outward });
      }
    }
    back += Math.hypot(dx, dy, b.height - a.height);
  }
  return bends;
}

export function turningParty(people: People, id: number, x: number, y: number, alpha: number): Turn | null {
  if (people.size[id] < 2) return null;
  const passage = people.bridge[id] ? people.bridgePoints(id) : undefined;
  const points = people.readerWalk(id) ?? passage;
  if (!points || points.length < 2) return null;
  const door = people.boardingDoor(id);
  // The whole file straightens before its leader enters the narrow aircraft doorway and
  // stays centred until its last suitcase has crossed.
  const bags = Math.max(people.luggage[id], people.cabinLuggage[id]);
  const fileLength = bridgeOffset(people.size[id] - 1, bags);
  const step = people.bridge[id] === BRIDGE_FLOW.arriving ? -1 : 1;
  const first = points.length - (passage?.length ?? 2);
  const entrance = step === -1 ? points.at(-1)! : points[first];
  // The flight plan already reserves one place per companion. Keep
  // that longitudinal spacing when spreading into the wider tunnel.
  const end = door ? first + door.index : points.length - 1;
  const pivot = points[end - 2], outer = points[end - 1], sill = points[end];
  const drum = passage && end >= 3 && Math.abs(Math.hypot(pivot.x - outer.x, pivot.y - outer.y) - CAB) < 0.001;
  let spread = passage ? 1 : 0;
  for (let i = first + 1; i + 1 < points.length; i++) {
    if (drum && i === end - 2) continue;
    const a = points[i - 1], b = points[i], c = points[i + 1];
    const ax = b.x - a.x, ay = b.y - a.y, bx = c.x - b.x, by = c.y - b.y;
    if (ax * bx + ay * by < 0.85 * Math.hypot(ax, ay) * Math.hypot(bx, by)) {
      spread = Math.min(spread, Math.hypot(x - b.x, y - b.y) - fileLength - 1);
    }
  }
  // A reader can be closer to the turn than the length of a single stride. Follow
  // the distance walked so the family cannot jump across a bend between ticks.
  let start = step < 0 ? points.length - 1 : first;
  let along = passage ? people.bridgeDistance(id, alpha) : Math.hypot(x - entrance.x, y - entrance.y);
  const entered = step > 0 ? along - (first ? fileLength + 2.15 : 0) : Infinity;
  while (points[start + 2 * step]) {
    const a = points[start], b = points[start + step];
    const length = Math.hypot(b.x - a.x, b.y - a.y, b.height - a.height);
    if (along <= length) break;
    along -= length;
    start += step;
  }
  const turn: Turn = {
    points, step, start, along, bags, spread, entered,
    door: passage ? -step * people.strideFromDoor(id, 0, alpha) : 0,
  };
  if (drum) {
    if (end >= 5) {
      // The fixed passage and rotunda have less room than the tunnel.
      // Measure from the sill to the first full-width tunnel section.
      const start = points[end - 4], finish = points[end - 3];
      turn.link = CAB + Math.hypot(sill.x - outer.x, sill.y - outer.y)
        + Math.hypot(pivot.x - finish.x, pivot.y - finish.y)
        + Math.hypot(finish.x - start.x, finish.y - start.y, finish.height - start.height);
    }
    const a = points[end - 2 - step], b = points[end - 2 + step];
    const from = Math.atan2(pivot.y - a.y, pivot.x - a.x), to = Math.atan2(b.y - pivot.y, b.x - pivot.x);
    const half = Math.atan2(Math.sin(to - from), Math.cos(to - from)) / 2;
    if (Math.abs(half) > 0.01) {
      turn.swivel = { point: pivot, from, half, distance: CAB + Math.hypot(sill.x - outer.x, sill.y - outer.y) };
    }
  }
  if (fileLength) turn.bends = bendsBehind(turn, fileLength);
  return turn;
}

export function memberOnTurn(turn: Turn, member: number, size: number) {
  const { points, step, swivel } = turn;
  let start = turn.start;
  const back = bridgeOffset(member, turn.bags);
  let along = turn.along - back;
  while (along < 0 && points[start - step]) {
    const current = points[start], prev = points[start - step];
    along += Math.hypot(current.x - prev.x, current.y - prev.y, current.height - prev.height);
    start -= step;
  }
  const a = points[start], b = points[start + step];
  const dx = b.x - a.x, dy = b.y - a.y, dh = b.height - a.height;
  const t = Math.max(0, along) / (Math.hypot(dx, dy, dh) || 1);
  let face = Math.atan2(dy, dx);
  let x = a.x + t * dx, y = a.y + t * dy;
  const distance = turn.door + step * back;
  const s = swivel ? step * (swivel.distance - distance) : Infinity;
  if (Math.abs(s) >= 1 && turn.bends) for (const b of turn.bends) {
    const offset = b.back - back;
    if (Math.abs(offset) >= 1) continue;
    const yaw = b.face + b.turn * Math.max(0, Math.min(1, 0.5 + offset / (2 * PIVOT)));
    const outside = b.outward * Math.min(1, (1 - Math.abs(offset)) / FADE);
    x += outside * Math.sin(yaw);
    y -= outside * Math.cos(yaw);
    if (Math.abs(offset) < PIVOT) face = yaw;
  }
  // Each roller trails to its owner's right. Leave room for it
  // between the adults and keep the first child clear of a second bag.
  const lane = member === 0 ? (turn.bags ? -0.17 : -0.37) : member === 1 ? 0.46
    : member === 2 ? (turn.bags > 1 ? 0.44 : -0.22) : 0.03;
  const u = size > 1 ? Math.max(0, Math.min(turn.spread, turn.entered - back,
    (distance - (swivel?.distance ?? CAB + 0.3)) / LANDING)) : 0;
  const open = u * u * (3 - 2 * u);
  // The tightest tested link leaves 0.72 m to the wall, including
  // 0.425 m for the shoulder. Open up after passing the rotunda.
  const tLink = turn.link === undefined ? 1 : Math.min(1, Math.max(0, (turn.link - distance - 0.425) / LANDING));
  const width = 0.28 + (0.46 - 0.28) * tLink * tLink * (3 - 2 * tLink);
  let left = Math.max(-width, Math.min(width, lane)) * open;
  if (swivel && Math.abs(s) < ARC + 0.90) {
    // Replace the point turn with a short circular arc. Its tangent
    // joins each straight leg at an outside offset. Blend that offset
    // into the walking lane so it cannot push a case through the rail.
    const h = swivel.half, mid = swivel.from + h;
    const radius = ARC * (1 + 0.22 * Math.abs(h)) / h;
    const outside = radius - ARC / Math.tan(h);
    if (Math.abs(s) <= ARC) {
      face = mid + h * s / ARC;
      const origin = ARC / Math.sin(h);
      x = swivel.point.x + radius * Math.sin(face) - origin * Math.sin(mid);
      y = swivel.point.y - radius * Math.cos(face) + origin * Math.cos(mid);
      left += open * outside;
    } else {
      const fade = 1 - (Math.abs(s) - ARC) / 0.90;
      left -= outside * fade * (1 - open);
    }
  }
  return {
    x: x - Math.sin(face) * left, y: y + Math.cos(face) * left, feet: a.height + t * dh, face,
    // Arriving companions are still inside until each reaches the aircraft door in turn.
    inside: step < 0 && along < -0.0001,
  };
}
