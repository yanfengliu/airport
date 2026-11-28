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

export function turningParty(people: People, id: number, x: number, y: number, height: number): Turn | null {
  if (!people.bridge[id]) return null;
  const points = people.bridgePoints(id);
  if (!points || points.length < 2) return null;
  const door = people.boardingDoor(id);
  if (!door && people.size[id] < 2) return null;
  // The whole file straightens before its leader enters the narrow aircraft doorway and
  // stays centred until its last suitcase has crossed.
  const fileLength = (people.size[id] - 1) * BRIDGE_FILE_SPACING;
  let near = door ? Math.max(0, Math.hypot(x - door.x, y - door.y) - fileLength) : Infinity;
  for (let i = 1; i + 1 < points.length; i++) {
    const a = points[i - 1], b = points[i], c = points[i + 1];
    const ax = b.x - a.x, ay = b.y - a.y, bx = c.x - b.x, by = c.y - b.y;
    if (ax * bx + ay * by < 0.85 * Math.hypot(ax, ay) * Math.hypot(bx, by)) near = Math.min(near, Math.hypot(x - b.x, y - b.y));
  }
  if (near >= 3.15) return null;
  const step = people.bridge[id] === BRIDGE_FLOW.arriving ? -1 : 1;
  let closest = Infinity, start = 0, along = 0;
  for (let i = 1; i < points.length; i++) {
    const j = step === 1 ? i - 1 : i;
    const a = points[j], b = points[j + step], dx = b.x - a.x, dy = b.y - a.y, dh = b.height - a.height;
    const length = Math.hypot(dx, dy, dh);
    if (length < 0.001) continue;
    const s = Math.max(0, Math.min(length, ((x - a.x) * dx + (y - a.y) * dy + (height - a.height) * dh) / length));
    const t = s / length;
    const distance = Math.hypot(x - a.x - t * dx, y - a.y - t * dy, height - a.height - t * dh);
    if (distance < closest) { closest = distance; start = j; along = s; }
  }
  return { points, step, start, along, narrow: Math.min(1, 3.15 - near) };
}

export function memberOnTurn(turn: Turn, member: number, size: number): { x: number; y: number; feet: number; face: number } {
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
  return { x: a.x + t * dx - Math.sin(face) * left, y: a.y + t * dy + Math.cos(face) * left, feet: a.height + t * dh, face };
}
