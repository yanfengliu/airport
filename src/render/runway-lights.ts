// Runway lights in metres, with the FAA diagrams' dimensions kept in feet at the call sites.
// Sources: SFO Chart Supplement SW and FAA JO 6850.2C figs 2-1, 2-3, 2-4, 4-1 and 5-1,
// AC 150/5340-30J §§2.3 and 3.3, figs A-3, A-5, A-34 and A-35.
import { pointInFlatRing } from '../shared/geo.ts';
import type { Airfield, Land, RunwayEnd } from '../shared/layout.ts';

export const FT = 0.3048;
const RAD = Math.PI / 180;
const SIDES = [-1, 1] as const;
const THRESHOLD = 5 * FT;
const EDGE = 10 * FT;
const INSET = 0.018;
// Front vertex of each of the two lens faces on the Polyfork PAPI unit, plus 1 cm.
export const PAPI_FACE = { ahead: 0.2702, side: 0.23, h: 0.8449 };

interface Approach {
  system: 'REIL' | 'ALSF-2' | 'MALSR' | 'MALSF' | null;
  touchdown?: boolean;
  papi?: { angle: number; crossing: number; wide?: boolean };
}

/** P4L angles in degrees, threshold crossing heights in feet. Height group 4 spacing
 * for the main instrument approaches carrying heavy aircraft (JO 6850.2C table 5-2). */
export const SFO_APPROACH: Readonly<Record<string, Approach>> = {
  '01L': { system: 'REIL' },
  '01R': { system: 'REIL' },
  '10L': { system: 'REIL', papi: { angle: 3, crossing: 80 } },
  '10R': { system: null, papi: { angle: 3, crossing: 68 } },
  '19L': { system: 'MALSF', touchdown: true, papi: { angle: 3, crossing: 71, wide: true } },
  '19R': { system: null, papi: { angle: 3.15, crossing: 58 } },
  '28L': { system: 'MALSR', papi: { angle: 2.85, crossing: 67, wide: true } },
  '28R': { system: 'ALSF-2', touchdown: true, papi: { angle: 3, crossing: 68, wide: true } },
};

export interface SlopeUnit {
  x: number;
  y: number;
  facing: number;
  unit: number;
  end: string;
}

export function papiSetback(papi: NonNullable<Approach['papi']>): number {
  return (papi.crossing * FT - PAPI_FACE.h) / Math.tan(papi.angle * RAD) + PAPI_FACE.ahead;
}

type Filter = 'white' | 'red' | 'green' | 'yellow' | 'xenon' | 'off';
type Kind = 'edge' | 'centre' | 'threshold' | 'end' | 'touchdown' | 'approach' | 'side' | 'sequence' | 'reil' | 'papi';
export interface RunwayLamp {
  runway: string;
  end: string;
  kind: Kind;
  x: number;
  y: number;
  h: number;
  /** Lens axis points toward the arriving aircraft, in map radians. */
  aim: number;
  front: Filter;
  back: Filter;
  mount: 'inset' | 'post' | 'rack' | 'papi';
  /** Fraction of a half-second before this flash. Negative means steady. */
  flash: number;
  /** PAPI red-to-white crossover angle in radians. */
  split: number;
}

export interface LightRack {
  x: number;
  y: number;
  heading: number;
  span: number;
  /** Metres left of centre to the mapped longitudinal pier. */
  access: number;
}

export interface RunwayLighting {
  lamps: RunwayLamp[];
  racks: LightRack[];
}

/** In the last 3,000 feet the first colour of the alternating portion is red. Index
 * the pattern from the far end so that the two sides of the same inset lamp can differ. */
function centreColour(remaining: number, step: number, displaced: boolean): Filter {
  if (displaced) return 'off';
  if (remaining * step > 3000 * FT) return 'white';
  if (remaining * step <= 1000 * FT) return 'red';
  return (Math.floor(3000 * FT / step) - remaining) % 2 === 0 ? 'red' : 'white';
}

function edgeColour(remaining: number, displaced: boolean): Filter {
  return displaced ? 'red' : remaining <= 2000 * FT ? 'yellow' : 'white';
}

function overPavement(airfield: Airfield, x: number, y: number): boolean {
  for (const r of airfield.runways) {
    const [a, b] = r.ends;
    const u = (b.x - a.x) / r.length;
    const v = (b.y - a.y) / r.length;
    const d = (x - a.x) * u + (y - a.y) * v;
    if (d > -1 && d < r.length + 1 && Math.abs((y - a.y) * u - (x - a.x) * v) < r.width / 2 + 1) return true;
  }
  for (const e of airfield.edges) if (e.kind === 'twy') {
    const p = e.pts;
    for (let i = 2; i < p.length; i += 2) {
      const ax = p[i - 2], ay = p[i - 1], bx = p[i], by = p[i + 1];
      if (x < Math.min(ax, bx) - 15 || x > Math.max(ax, bx) + 15 || y < Math.min(ay, by) - 15 || y > Math.max(ay, by) + 15) continue;
      const u = bx - ax, v = by - ay;
      const t = Math.max(0, Math.min(1, ((x - ax) * u + (y - ay) * v) / (u * u + v * v || 1)));
      if (Math.hypot(x - ax - t * u, y - ay - t * v) < 15) return true;
    }
  }
  return false;
}

/** The gangways are mapped off-axis. Meet their decks rather than moving a light
 * away from the extended runway centreline. Ignore perpendicular pier branches. */
function pierAccess(land: Land, x: number, y: number, ux: number, uy: number): number {
  for (const p of land.piers) for (let i = 2; i < p.length; i += 2) {
    const ax = p[i - 2] - x, ay = p[i - 1] - y;
    const dx = p[i] - p[i - 2], dy = p[i + 1] - p[i - 1];
    const span = dx * ux + dy * uy;
    if (Math.abs(span) < 50) continue;
    const t = -(ax * ux + ay * uy) / span;
    const across = (ay + t * dy) * ux - (ax + t * dx) * uy;
    if (t >= 0 && t <= 1 && Math.abs(across) < 10) return across;
  }
  return 0;
}

export function runwayLighting(airfield: Airfield, land: Land, slopes: readonly SlopeUnit[] = []): RunwayLighting {
  const lamps: RunwayLamp[] = [], racks: LightRack[] = [];
  for (const runway of airfield.runways) {
    const [a, b] = runway.ends;
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    const edge = runway.width / 2 + EDGE;
    function from(end: RunwayEnd, other: RunwayEnd): void {
      const u = (other.x - end.x) / length, v = (other.y - end.y) / length;
      const aim = Math.atan2(-v, -u);
      const at = (s: number, left: number) => ({ x: end.x + s * u - left * v, y: end.y + s * v + left * u });
      function lamp(kind: Kind, s: number, left: number, front: Filter, back: Filter = 'off', mount: RunwayLamp['mount'] = 'inset'): RunwayLamp {
        const { x, y } = at(s, left);
        const h = mount === 'inset' ? INSET : mount === 'rack' ? 3.32 : 0.39;
        const l: RunwayLamp = { runway: runway.id, end: end.name, kind, x, y, aim, front, back, mount, h, flash: -1, split: 0 };
        lamps.push(l);
        return l;
      }
      // A physical strip has just one row of double-sided inset lights and two
      // edge rows. Maintain uniform pitch all the way across runway intersections.
      if (end === a) {
        const intervals = Math.round(length / (50 * FT));
        const pitch = length / intervals;
        for (let i = 1; i < intervals; i++) {
          const s = i * pitch;
          lamp('centre', s, 2 * FT, centreColour(intervals - i, pitch, s < a.displaced), centreColour(i, pitch, length - s < b.displaced));
        }
        const rows = Math.ceil((length + 2 * THRESHOLD) / (200 * FT));
        for (let i = 1; i < rows; i++) {
          const s = i * (length + 2 * THRESHOLD) / rows - THRESHOLD;
          for (const side of SIDES) {
            const { x, y } = at(s, side * edge);
            lamp('edge', s, side * edge, edgeColour(length - s, s < a.displaced), edgeColour(s, length - s < b.displaced),
              overPavement(airfield, x, y) ? 'inset' : 'post');
          }
        }
      }
      const { system, touchdown, papi } = SFO_APPROACH[end.name] ?? { system: null };
      const als = system === 'ALSF-2';
      const medium = system === 'MALSR' || system === 'MALSF';
      const threshold = end.displaced - THRESHOLD;
      // A displaced landing threshold has a separate red stop line at the pavement
      // end. For arrivals without approach bars, the two groups sit outside the strip.
      for (const side of SIDES) for (let i = 0; i < 4; i++) {
        if (end.displaced) lamp('end', -THRESHOLD, side * (edge - i * EDGE), 'off', 'red');
        if (!als && !medium) lamp('threshold', threshold, side * (edge + (end.displaced ? i : -i) * EDGE), 'green', end.displaced ? 'off' : 'red');
      }
      if (als || medium) {
        const spacing = (als ? 5 : 10) * FT;
        const radius = Math.round((runway.width / 2 + (als ? 45 : 10) * FT) / spacing);
        for (let k = -radius; k <= radius; k++) {
          const reverse = !end.displaced && Math.abs(k) > radius - 4;
          lamp('threshold', threshold, k * spacing, 'green', reverse ? 'red' : 'off');
        }
      }
      if (touchdown) for (let i = 1; i <= 30; i++) for (const side of SIDES) for (let k = 0; k < 3; k++) {
        const l = lamp('touchdown', end.displaced + 100 * i * FT, side * (36 + 5 * k) * FT, 'white');
        l.aim += side * 4 * RAD; // toe in toward centre
      }
      if (papi) for (const p of slopes) if (p.end === end.name) {
        const split = (papi.angle + (papi.wide ? [35, 15, -15, -35] : [30, 10, -10, -30])[p.unit] / 60) * RAD;
        for (const side of SIDES) {
          const x = p.x + PAPI_FACE.ahead * Math.cos(p.facing) - side * PAPI_FACE.side * Math.sin(p.facing);
          const y = p.y + PAPI_FACE.ahead * Math.sin(p.facing) + side * PAPI_FACE.side * Math.cos(p.facing);
          lamps.push({ x, y, h: PAPI_FACE.h, aim: p.facing, runway: runway.id, end: end.name,
            kind: 'papi', mount: 'papi', front: 'white', back: 'off', split, flash: -1 });
        }
      }
      if (system === 'REIL') for (const side of SIDES) {
        // At 10L use the allowed 30 ft downwind shift to clear the taxiway.
        // At the displaced ends clear the outboard green bars by another 10 ft.
        const l = lamp('reil', threshold - (end.name === '10L' ? 30 * FT : 0),
          side * (runway.width / 2 + (end.displaced ? 50 : 40) * FT), 'xenon', 'off', 'post');
        l.aim -= side * 15 * RAD;
        l.h = 0.65;
        l.flash = 0;
      }
      if (!als && !medium) return;
      const last = system === 'MALSF' ? 1400 : 2400;
      const firstFlash = system === 'MALSR' ? 1600 : 1000;
      for (let d = als ? 100 : 200; d <= last; d += als ? 100 : 200) {
        const s = end.displaced - d * FT;
        const { x, y } = at(s, 0);
        // At SFO the overrun and blast pads take in-pavement lamps. Fixed
        // light bars stand beyond the shoreline, on the approach piers.
        const dry = land.land.some(p => pointInFlatRing(x, y, p.outer) && !p.holes?.some(h => pointInFlatRing(x, y, h)));
        const mount = dry ? 'inset' : 'rack';
        let span = 0;
        function bar(left: number, colour: Filter = 'white'): void {
          lamp(colour === 'red' ? 'side' : 'approach', s, left * FT, colour, 'off', mount);
          span = Math.max(span, Math.abs(left) * FT);
        }
        if (als || d <= 1400) for (let k = -2; k <= 2; k++) bar(k * (als ? 40.5 / 12 : 2.5));
        for (const side of SIDES) {
          if (als && d <= 900) for (let k = 0; k < 3; k++) bar(side * (36 + 5 * k), 'red');
          if (als && d === 500) for (let k = 0; k < 4; k++) bar(side * ((36 + 6.75) / 2 + (k - 1.5) * 5));
          if (als && d === 1000) for (let k = 0; k < 8; k++) bar(side * (15 + 5 * k));
          if (medium && d === 1000) for (let k = -2; k <= 2; k++) bar(side * (28 + k * 2.5));
        }
        if (d >= firstFlash) {
          const l = lamp('sequence', s, 0, 'xenon', 'off', mount);
          if (span > 0) l.h += 0.42;
          // One sweep toward the threshold every half second. The simulated
          // pulse includes visual persistence between rendered frames.
          l.flash = (last - d) / 3000;
        }
        if (!dry) racks.push({ x, y, heading: aim, span, access: pierAccess(land, x, y, u, v) });
      }
    }
    from(a, b);
    from(b, a);
  }
  return { lamps, racks };
}
