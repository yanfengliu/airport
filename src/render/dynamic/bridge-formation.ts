// Through a swivel, families tuck into single file. A trailing member follows the
// same bend as the leader rather than stepping backwards through the wall at the corner.
import type { WalkwayPoint } from '../../shared/jet-bridge.ts';
import { BRIDGE_FILE_SPACING, BRIDGE_FLOW, BRIDGE_ROW_DEPTH, type People } from '../../sim/terminal/people.ts';

interface Turn {
  points: readonly WalkwayPoint[];
  step: number;
  start: number;
  along: number;
  narrow: number;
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
  const fileLength = (people.size[id] - 1) * BRIDGE_FILE_SPACING;
  const step = people.bridge[id] === BRIDGE_FLOW.arriving ? -1 : 1;
  const first = points.length - (passage?.length ?? 2);
  const entrance = step === -1 ? points.at(-1)! : points[first];
  const sill = door ?? entrance;
  let near = Math.min(Math.hypot(x - sill.x, y - sill.y), Math.hypot(x - entrance.x, y - entrance.y));
  near = passage ? Math.max(0, near - fileLength) : 0;
  for (let i = first + 1; i + 1 < points.length; i++) {
    const a = points[i - 1], b = points[i], c = points[i + 1];
    const ax = b.x - a.x, ay = b.y - a.y, bx = c.x - b.x, by = c.y - b.y;
    if (ax * bx + ay * by < 0.85 * Math.hypot(ax, ay) * Math.hypot(bx, by)) near = Math.min(near, Math.hypot(x - b.x, y - b.y));
  }
  if (near >= 3.15) return null;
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
  return { points, step, start, along, narrow: Math.min(1, 3.15 - near) };
}

export function memberOnTurn(turn: Turn, member: number, size: number) {
  const { points, step, narrow } = turn;
  let start = turn.start;
  const back = (1 - narrow) * Math.floor(member / 2) * BRIDGE_ROW_DEPTH + narrow * member * BRIDGE_FILE_SPACING;
  let along = turn.along - back;
  while (along < 0 && points[start - step]) {
    const current = points[start], prev = points[start - step];
    along += Math.hypot(current.x - prev.x, current.y - prev.y, current.height - prev.height);
    start -= step;
  }
  const a = points[start], b = points[start + step];
  const dx = b.x - a.x, dy = b.y - a.y, dh = b.height - a.height;
  const t = Math.max(0, along) / (Math.hypot(dx, dy, dh) || 1);
  const face = Math.atan2(dy, dx);
  const left = (1 - narrow) * (member % 2 - (Math.min(size, 2) - 1) / 2) * 0.62;
  return {
    x: a.x + t * dx - Math.sin(face) * left, y: a.y + t * dy + Math.cos(face) * left, feet: a.height + t * dh, face,
    // Arriving companions are still inside until each reaches the aircraft door in turn.
    inside: step < 0 && along < -0.0001,
  };
}
