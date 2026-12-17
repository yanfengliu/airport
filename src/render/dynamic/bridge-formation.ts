// Through a swivel, families tuck into single file. A trailing member follows the
// same bend as the leader rather than stepping backwards through the wall at the corner.
import { JET_BRIDGE, type WalkwayPoint } from '../../shared/jet-bridge.ts';
import { bridgeOffset, BRIDGE_FILE_SPACING, BRIDGE_FLOW, BRIDGE_ROW_DEPTH, type People } from '../../sim/terminal/people.ts';

interface Turn {
  points: readonly WalkwayPoint[];
  step: number;
  start: number;
  along: number;
  narrow: number;
  bags: number;
  bends?: Bend[];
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
const FILE_AT = 2.15;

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
  if (!people.bridge[id] && people.size[id] < 2) return null;
  const passage = people.bridge[id] ? people.bridgePoints(id) : undefined;
  const points = people.readerWalk(id) ?? passage;
  if (!points || points.length < 2) return null;
  const door = people.boardingDoor(id);
  if (!door && people.size[id] < 2) return null;
  // The whole file straightens before its leader enters the narrow aircraft doorway and
  // stays centred until its last suitcase has crossed.
  const bags = Math.max(people.luggage[id], people.cabinLuggage[id]);
  const fileLength = bridgeOffset(people.size[id] - 1, bags);
  const step = people.bridge[id] === BRIDGE_FLOW.arriving ? -1 : 1;
  const first = points.length - (passage?.length ?? 2);
  const entrance = step === -1 ? points.at(-1)! : points[first];
  const sill = door ?? entrance;
  let near = Math.min(Math.hypot(x - sill.x, y - sill.y), Math.hypot(x - entrance.x, y - entrance.y));
  // Stay in file until the last arrival has cleared the cab. Starting
  // to walk abreast here brings the follower's hand into a backpack.
  if (passage && step < 0) near -= JET_BRIDGE.door - JET_BRIDGE.drum - FILE_AT;
  near = passage ? Math.max(0, near - fileLength) : 0;
  for (let i = first + 1; i + 1 < points.length; i++) {
    const a = points[i - 1], b = points[i], c = points[i + 1];
    const ax = b.x - a.x, ay = b.y - a.y, bx = c.x - b.x, by = c.y - b.y;
    if (ax * bx + ay * by < 0.85 * Math.hypot(ax, ay) * Math.hypot(bx, by)) near = Math.min(near, Math.hypot(x - b.x, y - b.y));
  }
  if (near >= FILE_AT + 1) return null;
  // A reader can be closer to the turn than the length of a single stride. Follow
  // the distance walked so the family cannot jump across a bend between ticks.
  let start = step < 0 ? points.length - 1 : first;
  let along = passage ? people.bridgeDistance(id, alpha) : Math.hypot(x - entrance.x, y - entrance.y);
  while (points[start + 2 * step]) {
    const a = points[start], b = points[start + step];
    const length = Math.hypot(b.x - a.x, b.y - a.y, b.height - a.height);
    if (along <= length) break;
    along -= length;
    start += step;
  }
  const turn: Turn = { points, step, start, along, narrow: Math.min(1, FILE_AT + 1 - near), bags };
  if (fileLength) turn.bends = bendsBehind(turn, fileLength);
  return turn;
}

export function memberOnTurn(turn: Turn, member: number, size: number) {
  const { points, step, narrow } = turn;
  let start = turn.start;
  const back = (1 - narrow) * Math.floor(member / 2) * BRIDGE_ROW_DEPTH + narrow * bridgeOffset(member, turn.bags);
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
  if (turn.bends) for (const b of turn.bends) {
    const s = b.back - back;
    if (Math.abs(s) >= 1) continue;
    const yaw = b.face + b.turn * Math.max(0, Math.min(1, 0.5 + s / (2 * PIVOT)));
    const outside = narrow * b.outward * Math.min(1, (1 - Math.abs(s)) / FADE);
    x += outside * Math.sin(yaw);
    y -= outside * Math.cos(yaw);
    if (Math.abs(s) < PIVOT) face = yaw;
  }
  const left = (1 - narrow) * (member % 2 - (Math.min(size, 2) - 1) / 2) * 0.62;
  return {
    x: x - Math.sin(face) * left, y: y + Math.cos(face) * left, feet: a.height + t * dh, face,
    // Arriving companions are still inside until each reaches the aircraft door in turn.
    inside: step < 0 && along < -0.0001,
  };
}
