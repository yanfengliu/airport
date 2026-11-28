// Simulation, baggage feed, and hand pickup use the same closed path. Both kinds
// run counterclockwise in plan, with passengers outside the belt to its right.
import { pointOnClaimRing, type ClaimTrack } from './claim-track.ts';

interface Belt { x: number; y: number; heading: number; width: number; length: number; track?: ClaimTrack }
type Location = [number, number, number];
const feeds = new WeakMap<ClaimTrack, number>();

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

export function claimPickupSpot(c: Belt, phase: number): Location {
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
  return [x+(rim+0.46)*nx,y+(rim+0.46)*ny,heading+Math.PI/2];
}
