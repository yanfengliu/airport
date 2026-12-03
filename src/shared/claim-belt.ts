// Simulation, baggage feed, and hand pickup use the same closed path. Both kinds
// run counterclockwise in plan, with passengers outside the belt to its right.
import { pointOnClaimRing, type ClaimTrack } from './claim-track.ts';
import { ODD_SIZE, oddKindOf } from './odd-size.ts';
import { placesFor } from '../sim/behaviour/baggage/odd-size.ts';

interface Belt { x: number; y: number; heading: number; width: number; length: number; track?: ClaimTrack }
type Location = [number, number, number];
const feeds = new WeakMap<ClaimTrack, number>();

/**
 * How a case came to rest on the sloping plates after tumbling off the feed: how far ahead of the
 * middle of its slot it lies (m), how far it is turned from lying square across the belt with its
 * handle to the aisle (rad, towards the way the belt runs when positive), how far up the plates
 * from the lip it stopped (m), and how far its handle is from its middle (m). Most slide down until
 * they meet the lip; a few are held higher. An odd-size item lies along the belt over more than one
 * slot, its middle ahead of the first of them by a negative amount.
 */
export interface CaseLie { ahead: number; turn: number; caught: number; grip: number }

/** Metres between the places on a belt for one case each, at least: as many as a belt has room for. */
export const CASE_PITCH = 1.25;

/** How far either way of the middle of its slot a case lies: two cases, each at most 0.74 m long at any turn, keep apart on slots 1.25 m apart. */
export const CASE_AHEAD = 0.2;
/** Of cases, those turned less than 25° from square, and those less than 70° (the rest lie up to 100°, nearly along the belt). */
const SQUARE = 0.3, ASKEW = 0.72;
/** The share of cases held up the slope, and how far up at most. */
const HELD = 0.25, HELD_UP = 0.08;
/** Metres from the middle of a case lying on the belt to the top of its handle, as the checked cases are on average (from 0.18 m for a valise to 0.31 m for a suitcase). */
export const HANDLE_FROM_MIDDLE = 0.28;

/** Metres kept clear at either end of an odd-size item lying along a belt, from what lies in the places either side; it lies at most `ODD_AHEAD` either way of the middle of its places. */
export const ODD_CLEAR = 0.15, ODD_AHEAD = 0.1;

/** How many of a belt's places a case takes: one, or as many as an odd-size item lying along it needs. */
export function placesOf(id: number): number {
  const odd = oddKindOf(id);
  return odd ? placesFor(ODD_SIZE[odd].length, CASE_PITCH, ODD_CLEAR) : 1;
}

/** Fixed numbers in [0, 1) for one case, independent of each other, from its id. */
function draw(id: number, k: number): number {
  let x = Math.imul((id ^ Math.imul(k + 1, 0x9e3779b9)) >>> 0, 0x85ebca6b);
  x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35);
  return ((x ^ (x >>> 16)) >>> 0) / 4294967296;
}

/** How this case lies on any belt it rides, from its id, so the simulation and the drawing agree. */
export function caseLie(id: number): CaseLie {
  const odd = oddKindOf(id);
  if (odd) {
    // Along the belt, too long to lie any other way: over its places, its middle at theirs or a
    // little either way, a few degrees off straight, its handle first or last; down against the lip.
    const degrees = 84 + 12 * draw(id, 1);
    const turn = (draw(id, 2) < 0.5 ? -1 : 1) * degrees * Math.PI / 180;
    return { ahead: -(placesOf(id) - 1) / 2 * CASE_PITCH + (draw(id, 3) * 2 - 1) * ODD_AHEAD, turn, caught: 0, grip: ODD_SIZE[odd].grip };
  }
  const kind = draw(id, 0), within = draw(id, 1);
  const degrees = kind < SQUARE ? 25 * within : kind < ASKEW ? 25 + 45 * within : 70 + 30 * within;
  const turn = (draw(id, 2) < 0.5 ? -1 : 1) * degrees * Math.PI / 180;
  return { ahead: (draw(id, 3) * 2 - 1) * CASE_AHEAD, turn, caught: draw(id, 4) < HELD ? draw(id, 5) * HELD_UP : 0, grip: HANDLE_FROM_MIDDLE };
}

/** Metres ahead of the middle of its slot at which the handle of a case lying so passes those at the belt. */
export function handleAhead(lie: CaseLie): number {
  return lie.ahead + lie.grip * Math.sin(lie.turn);
}

function feedDistance(track: ClaimTrack): number {
  const cached = feeds.get(track);
  if (cached !== undefined) return cached;
  let along = 0, longest = 0, start = 0;
  const r = track.path;
  for (let i = 0; i < r.length; i += 2) {
    const j = (i+2)%r.length;
    const length = Math.hypot(r[j]-r[i], r[j+1]-r[i+1]);
    if (length > longest) { longest = length; start = along + length/2; }
    along += length;
  }
  feeds.set(track, start);
  return start;
}

export function claimBeltLength(c: Belt): number {
  return c.track?.perimeter ?? 2 * (c.length - c.width) + Math.PI * (c.width - 1.2);
}

/** At phase zero the case reaches the public belt from the island feed. */
export function claimBeltPoint(c: Belt, phase: number): Location {
  const length = claimBeltLength(c);
  if (c.track) return pointOnClaimRing(c.track.path, length, feedDistance(c.track) + phase * length);
  const straight = c.length-c.width, radius = c.width/2-0.6;
  let d = ((phase * length + straight/2) % length + length) % length;
  let u, v, heading;
  if (d < straight) { u = -straight/2 + d; v = -radius; heading = 0; }
  else if ((d -= straight) < Math.PI*radius) {
    heading = d/radius; u = straight/2 + Math.sin(heading)*radius; v = -Math.cos(heading)*radius;
  } else if ((d -= Math.PI*radius) < straight) { u = straight/2-d; v = radius; heading = Math.PI; }
  else {
    const a = (d-straight)/radius;
    u = -straight/2-Math.sin(a)*radius; v = Math.cos(a)*radius; heading = Math.PI+a;
  }
  const cx=Math.cos(c.heading), cy=Math.sin(c.heading);
  return [c.x+cx*u-cy*v,c.y+cy*u+cx*v,c.heading+heading];
}

/**
 * How far in from the belt's run a point in plan is, towards the island (m; out towards the rim
 * when negative), as its plates are laid and slope up: square to the nearest side of a surveyed
 * outline, every outline being convex and each side's plates meeting the next one's at the
 * corner, or out from the line between the middles of a belt's round ends.
 */
export function claimBeltIn(c: Belt, x: number, y: number): number {
  if (c.track) {
    const r = c.track.path;
    let least = Infinity;
    for (let i = 0; i < r.length; i += 2) {
      const j = (i + 2) % r.length, dx = r[j] - r[i], dy = r[j + 1] - r[i + 1];
      // The island is on the left of the way the ring is walked.
      least = Math.min(least, ((x - r[i]) * -dy + (y - r[i + 1]) * dx) / Math.hypot(dx, dy));
    }
    return least;
  }
  const cx = Math.cos(c.heading), cy = Math.sin(c.heading), u = (x - c.x) * cx + (y - c.y) * cy, v = -(x - c.x) * cy + (y - c.y) * cx;
  return c.width / 2 - 0.6 - Math.hypot(Math.max(0, Math.abs(u) - (c.length - c.width) / 2), v);
}

/** Where someone stands to take a case off the belt at `phase`, facing it: 0.46 m out from its rim, or `closer` than that to reach a handle lying further in. */
export function claimPickupSpot(c: Belt, phase: number, closer = 0): Location {
  const [x,y,heading] = claimBeltPoint(c,phase);
  const nx=Math.sin(heading), ny=-Math.cos(heading);
  let rim=0.6;
  if (c.track) {
    const r=c.track.outline;
    let nearest=Infinity;
    for (let i=0;i<r.length;i+=2) {
      const j=(i+2)%r.length, dx=r[j]-r[i],dy=r[j+1]-r[i+1], den=nx*dy-ny*dx;
      if(Math.abs(den)<1e-8) continue;
      const ax=r[i]-x, ay=r[i+1]-y, u=(ax*ny-ay*nx)/den, d=(ax*dy-ay*dx)/den;
      if (u>=0 && u<=1 && d>0) nearest=Math.min(nearest,d);
    }
    if (Number.isFinite(nearest)) rim=nearest;
  }
  return [x+(rim+0.46-closer)*nx,y+(rim+0.46-closer)*ny,heading+Math.PI/2];
}
