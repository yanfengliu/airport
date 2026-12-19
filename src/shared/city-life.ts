// Pure 24-hour deterministic daily-life simulation for the surrounding Peninsula neighbourhoods
// and commercial/workplace districts around SFO (San Bruno, Millbrae, South San Francisco,
// Burlingame, West Field Cargo, and North Field Hangars).
//
// Zero Three.js or DOM dependencies: runs identically in Vitest and the live renderer, driven
// purely by simulation clock `(poseTime, secondsOfDay)` so pausing freezes every person to the
// exact pixel and airport simulation goldens remain bit-identical.

export interface SeatSpot {
  x: number;
  y: number;
  h: number;
  facing: number;
}

export interface YardPlaySpot {
  x: number;
  y: number;
  h: number;
  facing: number;
  kind: 'trampoline' | 'swings' | 'sandbox' | 'soccer' | 'kiddiePool' | 'hoop';
}

export interface YardActivitySpot {
  lotId: number;
  x: number;
  y: number;
  streetName?: string;
  /** Front door threshold + outward direction (when house has a front door). */
  door?: { x: number; y: number; fx: number; fy: number };
  /** Curb/sidewalk end of the front walkway (for walking out to the street and coming home). */
  walkwayEnd?: { x: number; y: number };
  /** Parked driveway car location (for stepping out to the car). */
  drivewayCar?: { x: number; y: number };
  /** Seated patio chair anchors around the backyard umbrella table. */
  patioSeats: SeatSpot[];
  /** Standing spot directly facing the backyard BBQ grill. */
  grill?: SeatSpot;
  /** Poolside sun loungers / standing deck spots. */
  poolSpots: SeatSpot[];
  /** Colorful Adirondack chairs encircling a backyard stone fire pit. */
  firePitSeats: SeatSpot[];
  /** Attached benches of a backyard redwood picnic table. */
  picnicSeats: SeatSpot[];
  /** Casual Adirondack/folding chairs set out on the backyard or front lawn. */
  lawnChairs: SeatSpot[];
  /** Active backyard/driveway play spots (trampoline, swings, sandbox, soccer, kiddie pool, hoop). */
  playSpots: YardPlaySpot[];
  /** Standing cornhole / yard-game player spots (pairs facing each other across boards). */
  gameSpots: SeatSpot[];
  /** Standing spot facing the raised backyard vegetable planter bed or wheelbarrow. */
  garden?: SeatSpot;
  /** Open backyard lawn spot for casual standing / backyard living. */
  lawn?: { x: number; y: number; facing: number };
}

export type CityVenueKind = 'cafe' | 'shop' | 'office' | 'hotel' | 'workplace';

export interface CityVenue {
  id: number;
  kind: CityVenueKind;
  name: string;
  streetName?: string;
  /** Optional OSM building kind (`hangar`, `cargo`, `industrial`, `office`, `hotel`, `generic`). */
  buildingKind?: string;
  /** Building facade anchor point and outward unit normal. */
  x: number;
  y: number;
  nx: number;
  ny: number;
  /** Building entrance threshold (doorway) and nearby sidewalk/approach point. */
  door: { x: number; y: number };
  approach: { x: number; y: number };
  /** Seated outdoor bistro chairs or plaza bench seats. */
  seats: SeatSpot[];
  /** Standing browsing, chatting, or freight-inspection work spots. */
  spots: SeatSpot[];
  /** Optional server path between restaurant door and patio tables. */
  serverSpots: SeatSpot[];
}

export type CityRole =
  | 'resident'
  | 'diner'
  | 'server'
  | 'shopper'
  | 'office'
  | 'hotel'
  | 'worker';

export type CityPoseMode = 'inside' | 'sit' | 'idle' | 'walk';

export interface LoopStop {
  x: number;
  y: number;
  h: number;
  facing: number;
  dwellSec: number;
  /** Hide person briefly while stepping indoors during a service/work loop. */
  inside?: boolean;
  label: string;
  walkLabel: string;
  nextLabel: string;
}

export interface ActivitySegment {
  startSec: number;
  endSec: number;
  mode: 'inside' | 'sit' | 'idle' | 'walk' | 'loop';
  x: number;
  y: number;
  h: number;
  facing: number;
  /** Target endpoint for `'walk'` segments. */
  toX?: number;
  toY?: number;
  toH?: number;
  /** Walking speed (m/s) for `'walk'` and `'loop'` segments. */
  speed?: number;
  /** Patrol / service waypoints for `'loop'` segments. */
  stops?: readonly LoopStop[];
  /** Phase offset (seconds) for `'loop'` segments so neighbours stay unsynchronized. */
  loopPhase?: number;
  /** Optional vertical bounce amplitude (metres) for kids jumping on a backyard trampoline. */
  bounceAmp?: number;
  label: string;
  nextLabel: string;
}

export interface CityPerson {
  id: number;
  name: string;
  role: CityRole;
  roleLabel: string;
  venueName: string;
  streetName?: string;
  /** Sub-hint for character cast selection (`hangar` vs `cargo`, `shopkeeper` vs `server`, etc.). */
  castGroup: 'everyday' | 'child' | 'server' | 'shopkeeper' | 'office' | 'hotel' | 'cargo' | 'hangar';
  castSeed: number;
  outfitSeed: number;
  scale: number;
  stridePhase: number;
  /** Spatial anchor for fast O(1) cell lookup (person stays within ~25 m of this point). */
  homeX: number;
  homeY: number;
  segments: readonly ActivitySegment[];
}

export interface SampledCityPerson {
  id: number;
  person: CityPerson;
  visible: boolean;
  pose: CityPoseMode;
  x: number;
  y: number;
  h: number;
  heading: number;
  strideDist: number;
  activity: string;
  nextUp: string;
}

export interface CityLifePlan {
  people: readonly CityPerson[];
  cellSize: number;
  cells: ReadonlyMap<string, readonly number[]>;
  stats: {
    total: number;
    residents: number;
    diners: number;
    servers: number;
    shoppers: number;
    office: number;
    hotel: number;
    workers: number;
  };
}

const DAY = 86_400;
const CELL_SIZE = 100;

const FIRST_NAMES = [
  'Maya', 'Carlos', 'David', 'Hannah', 'Marcus', 'Elena', 'Kenji', 'Priya',
  'Samira', 'Liam', 'Sofia', 'Daniel', 'Grace', 'Mateo', 'Chloe', 'Noah',
  'Aisha', 'Lucas', 'Naomi', 'Owen', 'Mei', 'Gabriel', 'Tessa', 'Ethan',
  'Ananya', 'Diego', 'Claire', 'Caleb', 'Yuki', 'Zoe', 'Victor', 'Rachel',
  'Julian', 'Nadia', 'Leo', 'Audrey', 'Hector', 'Sora', 'Ben', 'Camila',
] as const;

const LAST_NAMES = [
  'Chen', 'Mendez', 'Park', 'Patel', 'Brooks', 'Rossi', 'Sato', 'Nair',
  'Alvarez', 'Nguyen', 'Kim', 'Garcia', 'Miller', 'Wong', 'Rivera', 'Singh',
  'Cooper', 'Lin', 'Torres', 'Morales', 'Cho', 'Bennett', 'Diaz', 'Shah',
  'Reyes', 'Huang', 'Foster', 'Cruz', 'Tanaka', 'Reed', 'Silva', 'Wright',
] as const;

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeName(rng: () => number): string {
  const first = FIRST_NAMES[Math.floor(rng() * FIRST_NAMES.length)];
  const last = LAST_NAMES[Math.floor(rng() * LAST_NAMES.length)];
  return `${first} ${last}`;
}

function headingBetween(x0: number, y0: number, x1: number, y1: number, fallback = 0): number {
  const dx = x1 - x0;
  const dy = y1 - y0;
  return dx * dx + dy * dy > 1e-6 ? Math.atan2(dy, dx) : fallback;
}

function insideSeg(startSec: number, endSec: number, label: string, nextLabel: string, x: number, y: number): ActivitySegment {
  return { startSec, endSec, mode: 'inside', x, y, h: 0, facing: 0, label, nextLabel };
}

function walkSeg(
  startSec: number,
  endSec: number,
  x0: number,
  y0: number,
  h0: number,
  x1: number,
  y1: number,
  h1: number,
  speed: number,
  label: string,
  nextLabel: string,
): ActivitySegment {
  return {
    startSec,
    endSec,
    mode: 'walk',
    x: x0,
    y: y0,
    h: h0,
    facing: headingBetween(x0, y0, x1, y1),
    toX: x1,
    toY: y1,
    toH: h1,
    speed,
    label,
    nextLabel,
  };
}

function sitSeg(startSec: number, endSec: number, seat: SeatSpot, label: string, nextLabel: string): ActivitySegment {
  return {
    startSec,
    endSec,
    mode: 'sit',
    x: seat.x,
    y: seat.y,
    h: seat.h,
    facing: seat.facing,
    label,
    nextLabel,
  };
}

function idleSeg(startSec: number, endSec: number, spot: SeatSpot, label: string, nextLabel: string): ActivitySegment {
  return {
    startSec,
    endSec,
    mode: 'idle',
    x: spot.x,
    y: spot.y,
    h: spot.h,
    facing: spot.facing,
    label,
    nextLabel,
  };
}

/** Add a clean round-trip segment sequence: walk start -> spot, stay (sit/idle), walk spot -> end. */
function pushVisit(
  segs: ActivitySegment[],
  arriveSec: number,
  leaveSec: number,
  from: { x: number; y: number; h?: number },
  target: SeatSpot,
  mode: 'sit' | 'idle',
  speed: number,
  walkInLabel: string,
  stayLabel: string,
  walkOutLabel: string,
  afterLabel: string,
): void {
  const fh = from.h ?? 0;
  const dist = Math.hypot(target.x - from.x, target.y - from.y);
  const walkSec = Math.max(4, Math.min(45, dist / Math.max(0.6, speed)));
  const s1 = arriveSec + walkSec;
  const s2 = Math.max(s1 + 10, leaveSec - walkSec);
  if (s2 >= leaveSec) return;
  segs.push(walkSeg(arriveSec, s1, from.x, from.y, fh, target.x, target.y, target.h, speed, walkInLabel, stayLabel));
  segs.push(mode === 'sit' ? sitSeg(s1, s2, target, stayLabel, walkOutLabel) : idleSeg(s1, s2, target, stayLabel, walkOutLabel));
  segs.push(walkSeg(s2, leaveSec, target.x, target.y, target.h, from.x, from.y, fh, speed, walkOutLabel, afterLabel));
}

/** Fill any uncovered gaps across [0, 86400) with deterministic `'inside'` segments. */
function finalizeSchedule(
  raw: ActivitySegment[],
  x: number,
  y: number,
  insideLabel: string,
  nightLabel: string,
): ActivitySegment[] {
  const sorted = [...raw].sort((a, b) => a.startSec - b.startSec);
  const clean: ActivitySegment[] = [];
  let cursor = 0;
  for (const seg of sorted) {
    const s = Math.max(cursor, Math.min(DAY, seg.startSec));
    const e = Math.max(s, Math.min(DAY, seg.endSec));
    if (e <= s + 0.5) continue;
    if (s > cursor + 0.5) {
      const lbl = cursor < 6 * 3600 || cursor >= 22 * 3600 ? nightLabel : insideLabel;
      clean.push(insideSeg(cursor, s, lbl, seg.label, x, y));
    }
    clean.push(s === seg.startSec && e === seg.endSec ? seg : { ...seg, startSec: s, endSec: e });
    cursor = e;
  }
  if (cursor < DAY) {
    clean.push(insideSeg(cursor, DAY, nightLabel, clean[0]?.label ?? insideLabel, x, y));
  }
  return clean;
}

/** Build the complete deterministic 24-hour Peninsula city population from yards and commercial/workplace venues. */
export function planCityLife(
  yards: readonly YardActivitySpot[],
  venues: readonly CityVenue[],
  seed = 94128,
): CityLifePlan {
  const rng = mulberry32(seed);
  const people: CityPerson[] = [];
  const stats = {
    total: 0,
    residents: 0,
    diners: 0,
    servers: 0,
    shoppers: 0,
    office: 0,
    hotel: 0,
    workers: 0,
  };

  const addPerson = (
    role: CityRole,
    roleLabel: string,
    venueName: string,
    streetName: string | undefined,
    castGroup: CityPerson['castGroup'],
    homeX: number,
    homeY: number,
    segments: ActivitySegment[],
    scaleOverride?: number,
  ): void => {
    const id = people.length + 1;
    const isChild = castGroup === 'child';
    const person: CityPerson = {
      id,
      name: makeName(rng),
      role,
      roleLabel,
      venueName,
      streetName,
      castGroup,
      castSeed: Math.floor(rng() * 100_000),
      outfitSeed: Math.floor(rng() * 100_000),
      scale: scaleOverride ?? (isChild ? 0.88 + rng() * 0.14 : 0.94 + rng() * 0.12),
      stridePhase: rng(),
      homeX,
      homeY,
      segments,
    };
    people.push(person);
    stats.total += 1;
    if (role === 'resident') stats.residents += 1;
    else if (role === 'diner') stats.diners += 1;
    else if (role === 'server') stats.servers += 1;
    else if (role === 'shopper') stats.shoppers += 1;
    else if (role === 'office') stats.office += 1;
    else if (role === 'hotel') stats.hotel += 1;
    else if (role === 'worker') stats.workers += 1;
  };

  // ---- 1. Commercial, Dining, Office, Hotel & Workplace Venues --------------------------------
  for (const v of venues) {
    if (v.kind === 'cafe') {
      // Cafe diners: up to 2 non-overlapping waves per real chair (zero double-seating!)
      // Wave A (morning coffee + afternoon catch-up) and Wave B (peak lunch + evening dinner).
      for (let sIdx = 0; sIdx < v.seats.length; sIdx += 1) {
        const seat = v.seats[sIdx];
        const pairJitter = Math.floor(sIdx / 2) * 320 + (rng() - 0.5) * 900;

        // Diner A: morning coffee (07:30-10:25) & afternoon espresso (14:50-17:10)
        if (rng() < 0.85) {
          const segs: ActivitySegment[] = [];
          const mStart = 7.45 * 3600 + Math.max(0, pairJitter + rng() * 1600);
          const mEnd = Math.min(10.55 * 3600, mStart + (32 + rng() * 34) * 60);
          pushVisit(
            segs,
            mStart,
            mEnd,
            v.approach,
            seat,
            'sit',
            1.15,
            `Walking to patio table at ${v.name}`,
            'Morning coffee & pastry on patio',
            'Heading out after coffee',
            'Afternoon errands',
          );
          if (rng() < 0.72) {
            const aStart = 14.85 * 3600 + Math.max(0, pairJitter * 0.5 + rng() * 1400);
            const aEnd = Math.min(17.25 * 3600, aStart + (35 + rng() * 35) * 60);
            pushVisit(
              segs,
              aStart,
              aEnd,
              v.approach,
              seat,
              'sit',
              1.1,
              `Arriving at ${v.name}`,
              'Afternoon coffee & conversation',
              'Leaving cafe patio',
              'Evening at home',
            );
          }
          addPerson(
            'diner',
            'Cafe Diner',
            v.name,
            v.streetName,
            'everyday',
            seat.x,
            seat.y,
            finalizeSchedule(segs, v.door.x, v.door.y, 'Out in the neighbourhood', 'At home for the night'),
          );
        }

        // Diner B: busy lunch rush (11:20-14:25) & warm evening patio dinner (17:45-21:45)
        if (rng() < 0.92) {
          const segs: ActivitySegment[] = [];
          const lStart = 11.35 * 3600 + Math.max(0, pairJitter * 0.4 + rng() * 1500);
          const lEnd = Math.min(14.4 * 3600, lStart + (52 + rng() * 44) * 60);
          pushVisit(
            segs,
            lStart,
            lEnd,
            v.approach,
            seat,
            'sit',
            1.15,
            `Taking a patio seat at ${v.name}`,
            'Having lunch outdoors',
            'Heading back after lunch',
            'Afternoon work',
          );
          if (rng() < 0.92) {
            // Stagger evening dinner & late patio drinks across 17:45-22:20 so dusk and 20:30 stay lively.
            const dStart = (17.75 + rng() * 1.85) * 3600;
            const dEnd = Math.min(22.4 * 3600, dStart + (90 + rng() * 65) * 60);
            pushVisit(
              segs,
              dStart,
              dEnd,
              v.approach,
              seat,
              'sit',
              1.1,
              `Arriving for dinner at ${v.name}`,
              'Evening dinner & drinks on patio',
              'Walking home after dinner',
              'Heading home for the night',
            );
          }
          addPerson(
            'diner',
            'Bistro Diner',
            v.name,
            v.streetName,
            'everyday',
            seat.x,
            seat.y,
            finalizeSchedule(segs, v.door.x, v.door.y, 'Away between meals', 'At home for the night'),
          );
        }
      }

      // Bistro Server / Barista looping smoothly between doorway & outdoor tables (07:00-22:00)
      if (v.serverSpots.length > 0) {
        const stops: LoopStop[] = [
          {
            x: v.door.x,
            y: v.door.y,
            h: 0,
            facing: Math.atan2(v.ny, v.nx),
            dwellSec: 7 + rng() * 6,
            inside: true,
            label: 'Preparing orders at espresso bar',
            walkLabel: 'Returning to kitchen',
            nextLabel: 'Serving patio tables',
          },
        ];
        for (let k = 0; k < v.serverSpots.length; k += 1) {
          const sp = v.serverSpots[k];
          stops.push({
            x: sp.x,
            y: sp.y,
            h: sp.h,
            facing: sp.facing,
            dwellSec: 8 + rng() * 8,
            label: k % 2 === 0 ? 'Taking patio table orders' : 'Serving food & coffee',
            walkLabel: 'Walking to patio table',
            nextLabel: k + 1 < v.serverSpots.length ? 'Checking next table' : 'Returning to kitchen',
          });
        }
        const segs: ActivitySegment[] = [
          {
            startSec: 7 * 3600,
            endSec: 22 * 3600,
            mode: 'loop',
            x: v.door.x,
            y: v.door.y,
            h: 0,
            facing: Math.atan2(v.ny, v.nx),
            speed: 1.25,
            stops,
            loopPhase: rng() * 180,
            label: 'Serving outdoor patio',
            nextLabel: 'Closing up bistro',
          },
        ];
        addPerson(
          'server',
          'Bistro Server',
          v.name,
          v.streetName,
          'server',
          v.x,
          v.y,
          finalizeSchedule(segs, v.door.x, v.door.y, 'Preparing cafe inside', 'Off shift'),
        );
      }
      continue;
    }

    if (v.kind === 'shop') {
      // Active retail shoppers browsing storefront windows & entering/exiting shops (09:00-21:00)
      const shopperCount = v.spots.length >= 2 ? 2 : 1;
      for (let i = 0; i < shopperCount; i += 1) {
        const spot = v.spots[i % Math.max(1, v.spots.length)];
        const stops: LoopStop[] = [
          {
            x: v.approach.x,
            y: v.approach.y,
            h: 0,
            facing: headingBetween(v.approach.x, v.approach.y, v.door.x, v.door.y),
            dwellSec: 4 + rng() * 5,
            label: 'Arriving outside shop',
            walkLabel: 'Walking along storefronts',
            nextLabel: spot ? 'Window shopping' : `Entering ${v.name}`,
          },
        ];
        if (spot) {
          stops.push({
            x: spot.x,
            y: spot.y,
            h: spot.h,
            facing: spot.facing,
            dwellSec: 16 + rng() * 20,
            label: 'Window shopping',
            walkLabel: 'Walking to shop window',
            nextLabel: `Stepping into ${v.name}`,
          });
        }
        stops.push({
          x: v.door.x,
          y: v.door.y,
          h: 0,
          facing: Math.atan2(-v.ny, -v.nx),
          dwellSec: 22 + rng() * 28,
          inside: true,
          label: `Shopping inside ${v.name}`,
          walkLabel: `Entering ${v.name}`,
          nextLabel: 'Leaving with purchases',
        });
        stops.push({
          x: v.approach.x,
          y: v.approach.y,
          h: 0,
          facing: Math.atan2(v.ny, v.nx),
          dwellSec: 6 + rng() * 8,
          label: 'Heading out with purchases',
          walkLabel: `Exiting ${v.name}`,
          nextLabel: 'Continuing errands',
        });
        const startH = 9 + i * 1.5 + rng() * 1.2;
        const segs: ActivitySegment[] = [
          {
            startSec: startH * 3600,
            endSec: Math.min(21.25, startH + 9.5) * 3600,
            mode: 'loop',
            x: v.approach.x,
            y: v.approach.y,
            h: 0,
            facing: Math.atan2(-v.ny, -v.nx),
            speed: 1.12,
            stops,
            loopPhase: rng() * 240,
            label: `Shopping at ${v.name}`,
            nextLabel: 'Heading home',
          },
        ];
        addPerson(
          'shopper',
          'Local Shopper',
          v.name,
          v.streetName,
          'everyday',
          v.x,
          v.y,
          finalizeSchedule(segs, v.door.x, v.door.y, 'Running local errands', 'At home for the night'),
        );
      }

      // Occasional shopkeeper checking outside display & greeting shoppers
      if (v.spots.length > 0 && rng() < 0.38) {
        const sp = v.spots[0];
        const stops: LoopStop[] = [
          {
            x: v.door.x,
            y: v.door.y,
            h: 0,
            facing: Math.atan2(v.ny, v.nx),
            dwellSec: 28 + rng() * 25,
            inside: true,
            label: `Assisting customers inside ${v.name}`,
            walkLabel: 'Returning to counter',
            nextLabel: 'Checking storefront display',
          },
          {
            x: sp.x,
            y: sp.y,
            h: sp.h,
            facing: Math.atan2(v.ny, v.nx),
            dwellSec: 14 + rng() * 16,
            label: 'Tidying storefront & greeting shoppers',
            walkLabel: 'Stepping outside storefront',
            nextLabel: 'Back to register',
          },
        ];
        addPerson(
          'shopper',
          'Shopkeeper',
          v.name,
          v.streetName,
          'shopkeeper',
          v.x,
          v.y,
          finalizeSchedule(
            [
              {
                startSec: 9 * 3600,
                endSec: 19.5 * 3600,
                mode: 'loop',
                x: v.door.x,
                y: v.door.y,
                h: 0,
                facing: Math.atan2(v.ny, v.nx),
                speed: 1.05,
                stops,
                loopPhase: rng() * 180,
                label: `Working at ${v.name}`,
                nextLabel: 'Closing shop',
              },
            ],
            v.door.x,
            v.door.y,
            'Store closed',
            'Off shift',
          ),
        );
      }
      continue;
    }

    if (v.kind === 'office') {
      // Office workers: morning arrival, plaza bench lunch & coffee breaks, evening commute home.
      const count = Math.max(2, Math.min(4, v.seats.length + v.spots.length));
      for (let i = 0; i < count; i += 1) {
        const seat = v.seats[i];
        const spot = v.spots[i % Math.max(1, v.spots.length)];
        const segs: ActivitySegment[] = [];
        const arr = (7.9 + rng() * 1.2) * 3600;
        const walkInSec = Math.max(5, Math.hypot(v.door.x - v.approach.x, v.door.y - v.approach.y) / 1.25);
        segs.push(walkSeg(arr, arr + walkInSec, v.approach.x, v.approach.y, 0, v.door.x, v.door.y, 0, 1.25, `Arriving at ${v.name}`, 'Morning work at desk'));

        // Mid-morning coffee / phone break outside (staggered)
        if (spot && rng() < 0.7) {
          const bStart = (10.1 + rng() * 0.9) * 3600;
          const bEnd = bStart + (12 + rng() * 14) * 60;
          pushVisit(segs, bStart, bEnd, v.door, spot, 'idle', 1.18, 'Stepping outside for break', 'Taking a work call on plaza', 'Returning inside', 'Working at desk');
        }

        // Lunch break on plaza bench (guaranteed 1 worker per physical bench seat!) or outdoor spot
        const lStart = (11.8 + rng() * 0.85) * 3600;
        const lEnd = lStart + (38 + rng() * 28) * 60;
        if (seat) {
          pushVisit(segs, lStart, lEnd, v.door, seat, 'sit', 1.15, 'Heading out for lunch break', 'Eating lunch on plaza bench', 'Returning to office', 'Afternoon meetings');
        } else if (spot) {
          pushVisit(segs, lStart, lEnd, v.door, spot, 'idle', 1.15, 'Stepping out for lunch', 'Chatting with coworkers outside', 'Returning to office', 'Afternoon meetings');
        }

        // Afternoon coffee stretch
        if (seat && rng() < 0.6) {
          const pStart = (14.8 + rng() * 1.1) * 3600;
          const pEnd = pStart + (16 + rng() * 16) * 60;
          pushVisit(segs, pStart, pEnd, v.door, seat, 'sit', 1.15, 'Stepping out for afternoon coffee', 'Afternoon break on plaza bench', 'Back to desk', 'Wrapping up workday');
        }

        const dep = (16.9 + rng() * 1.5) * 3600;
        segs.push(walkSeg(dep, dep + walkInSec, v.door.x, v.door.y, 0, v.approach.x, v.approach.y, 0, 1.28, 'Heading home from work', 'Evening commute'));

        addPerson(
          'office',
          'Office Worker',
          v.name,
          v.streetName,
          'office',
          v.x,
          v.y,
          finalizeSchedule(segs, v.door.x, v.door.y, `Working inside ${v.name}`, 'At home for the night'),
        );
      }
      continue;
    }

    if (v.kind === 'hotel') {
      // Hotel guests checking out for morning flights, relaxing on plaza benches, arriving at dusk.
      const count = Math.max(2, Math.min(4, v.seats.length + 1));
      for (let i = 0; i < count; i += 1) {
        const seat = v.seats[i];
        const spot = v.spots[0];
        const segs: ActivitySegment[] = [];
        // Morning check-out / airport shuttle wait
        const mStart = (7.2 + rng() * 2.5) * 3600;
        const mEnd = mStart + (28 + rng() * 26) * 60;
        if (seat) {
          pushVisit(segs, mStart, mEnd, v.door, seat, 'sit', 1.08, 'Stepping out of hotel lobby', 'Waiting for SFO airport shuttle', 'Heading to shuttle curb', 'Flight from SFO');
        } else if (spot) {
          pushVisit(segs, mStart, mEnd, v.door, spot, 'idle', 1.08, 'Checking out of hotel', 'Waiting outside hotel canopy', 'Departing for SFO', 'Flight from SFO');
        }
        // Midday guest lounge / luggage wait outside hotel plaza
        const midStart = (11.4 + rng() * 1.6) * 3600;
        const midEnd = midStart + (42 + rng() * 38) * 60;
        if (seat) {
          pushVisit(segs, midStart, midEnd, v.door, seat, 'sit', 1.05, 'Stepping out to hotel plaza', 'Relaxing on hotel plaza bench', 'Returning to lobby', 'Afternoon in the Bay Area');
        } else if (spot) {
          pushVisit(segs, midStart, midEnd, v.door, spot, 'idle', 1.05, 'Stepping outside lobby', 'Waiting for rideshare outside hotel', 'Heading out', 'Afternoon in the Bay Area');
        }
        // Afternoon / evening check-in & terrace relaxation
        const eStart = (15.5 + rng() * 4.5) * 3600;
        const eEnd = Math.min(22.2 * 3600, eStart + (32 + rng() * 38) * 60);
        if (seat) {
          pushVisit(segs, eStart, eEnd, v.approach, seat, 'sit', 1.05, `Arriving at ${v.name}`, 'Relaxing on hotel plaza bench', 'Heading to hotel room', 'Resting for the night');
        } else if (spot) {
          pushVisit(segs, eStart, eEnd, v.approach, spot, 'idle', 1.05, `Arriving at ${v.name}`, 'Getting fresh air outside lobby', 'Entering hotel lobby', 'Resting for the night');
        }
        addPerson(
          'hotel',
          'Hotel Guest',
          v.name,
          v.streetName,
          'hotel',
          v.x,
          v.y,
          finalizeSchedule(segs, v.door.x, v.door.y, `Staying inside ${v.name}`, `Sleeping at ${v.name}`),
        );
      }
      continue;
    }

    if (v.kind === 'workplace' && v.spots.length > 0) {
      // 24/7 Cargo, Industrial & Aviation Maintenance Hangar workers across 3 real 8-hour shifts!
      const isHangar = v.buildingKind === 'hangar';
      const roleLabel = isHangar ? 'Hangar Technician' : 'Cargo Dock Worker';
      const castGroup = isHangar ? 'hangar' : 'cargo';
      const shifts: readonly [number, number, string][] = [
        [6 * 3600, 14 * 3600, 'Day shift'],
        [14 * 3600, 22 * 3600, 'Swing shift'],
        [0, 6 * 3600, 'Night freight shift'],
      ];
      // 2-3 active workers per shift on larger cargo/hangar docks, 1 on compact bays.
      const perShift = v.spots.length >= 4 ? 3 : v.spots.length >= 2 ? 2 : 1;
      for (let w = 0; w < perShift; w += 1) {
        const stops: LoopStop[] = [];
        for (let k = 0; k < v.spots.length; k += 1) {
          const sp = v.spots[(k + w) % v.spots.length];
          stops.push({
            x: sp.x,
            y: sp.y,
            h: sp.h,
            facing: sp.facing,
            dwellSec: 16 + rng() * 20,
            label: isHangar
              ? k % 2 === 0 ? 'Inspecting hangar tooling & parts' : 'Checking aircraft ground gear'
              : k % 2 === 0 ? 'Inspecting air-freight pallets' : 'Staging cargo bay shipments',
            walkLabel: isHangar ? 'Walking between hangar bays' : 'Walking along loading dock',
            nextLabel: k + 1 < v.spots.length ? 'Next bay inspection' : 'Updating manifest inside',
          });
        }
        stops.push({
          x: v.door.x,
          y: v.door.y,
          h: 0,
          facing: Math.atan2(-v.ny, -v.nx),
          dwellSec: 12 + rng() * 14,
          inside: true,
          label: isHangar ? 'Logging maintenance sheet inside' : 'Checking freight manifest inside',
          walkLabel: 'Stepping inside facility',
          nextLabel: isHangar ? 'Returning to hangar bay' : 'Returning to cargo dock',
        });

        // Create 3 distinct shift workers covering the full 24h day (night shift covers 22:00-24:00 & 00:00-06:00).
        for (let sIdx = 0; sIdx < shifts.length; sIdx += 1) {
          const [s0, s1, shiftName] = shifts[sIdx];
          const segs: ActivitySegment[] = [
            {
              startSec: s0,
              endSec: s1,
              mode: 'loop',
              x: stops[0].x,
              y: stops[0].y,
              h: 0,
              facing: stops[0].facing,
              speed: 1.22,
              stops,
              loopPhase: rng() * 220,
              label: `${shiftName} at ${v.name}`,
              nextLabel: 'Shift handover',
            },
          ];
          if (sIdx === 2) {
            // Night shift also covers 22:00-24:00!
            segs.push({
              startSec: 22 * 3600,
              endSec: DAY,
              mode: 'loop',
              x: stops[0].x,
              y: stops[0].y,
              h: 0,
              facing: stops[0].facing,
              speed: 1.22,
              stops,
              loopPhase: rng() * 220,
              label: 'Night freight shift',
              nextLabel: 'Morning shift handover',
            });
          }
          addPerson(
            'worker',
            roleLabel,
            v.name,
            v.streetName,
            castGroup,
            v.x,
            v.y,
            finalizeSchedule(segs, v.door.x, v.door.y, 'Off shift', 'Off shift'),
          );
        }
      }
    }
  }

  // ---- 2. Residential Households, Backyard Hangouts, Trampolines, Pools, Fire Pits & BBQs -----
  // Sample uniformly across ALL mapped residential yards (never stop sequentially partway through
  // the map!) so every Peninsula neighbourhood from South SF through San Bruno, Millbrae, and
  // Burlingame feels genuinely lived in across morning, midday, afternoon, and sunset.
  for (const yard of yards) {
    const hasPatio = yard.patioSeats.length > 0;
    const hasGrill = Boolean(yard.grill);
    const hasPool = yard.poolSpots.length > 0;
    const hasFirePit = yard.firePitSeats.length > 0;
    const hasPicnic = yard.picnicSeats.length > 0;
    const hasLawnChairs = yard.lawnChairs.length > 0;
    const hasPlay = yard.playSpots.length > 0;
    const hasGames = yard.gameSpots.length >= 2;
    const hasGarden = Boolean(yard.garden);
    const hasFront = Boolean(yard.door && (yard.walkwayEnd || yard.drivewayCar));

    const richCount =
      (hasPool ? 2 : 0) +
      (hasFirePit ? 2 : 0) +
      (hasPlay ? 2 : 0) +
      (hasPicnic ? 1 : 0) +
      (hasGames ? 1 : 0) +
      (hasPatio ? 1 : 0) +
      (hasGrill ? 1 : 0) +
      (hasLawnChairs ? 1 : 0);

    const keepProb = richCount >= 3 ? 0.84 : richCount >= 1 ? 0.56 : hasGarden ? 0.34 : hasFront ? 0.14 : 0;
    if (keepProb === 0 || rng() > keepProb) continue;

    const houseLabel = yard.streetName ? `Home on ${yard.streetName}` : 'Peninsula Residence';
    const doorPt = yard.door ? { x: yard.door.x, y: yard.door.y, h: 0 } : { x: yard.x, y: yard.y, h: 0 };
    const frontGoal = yard.drivewayCar ?? yard.walkwayEnd;

    // --- Resident 1: Primary Homeowner (commute/WFH, gardening, lounging, BBQ & fire pit) ---
    {
      const segs: ActivitySegment[] = [];
      const wfh = rng() < 0.52;

      if (!wfh && yard.door && frontGoal) {
        const dep = (7.1 + rng() * 1.45) * 3600;
        const walkSec = Math.max(5, Math.hypot(frontGoal.x - yard.door.x, frontGoal.y - yard.door.y) / 1.2);
        segs.push(walkSeg(dep, dep + walkSec, yard.door.x, yard.door.y, 0, frontGoal.x, frontGoal.y, 0, 1.2, 'Heading out to work', 'Commuting'));
        const ret = (16.4 + rng() * 1.1) * 3600;
        segs.push(walkSeg(ret, ret + walkSec, frontGoal.x, frontGoal.y, 0, yard.door.x, yard.door.y, 0, 1.18, 'Arriving home from work', 'Hanging out in the yard'));
      } else {
        // Morning coffee on patio, picnic table, or lawn chair
        const morningSeat = yard.patioSeats[0] ?? yard.lawnChairs[0] ?? yard.picnicSeats[0];
        if (morningSeat) {
          const s0 = (7.8 + rng() * 1.3) * 3600;
          const s1 = s0 + (45 + rng() * 45) * 60;
          segs.push(sitSeg(s0, s1, morningSeat, 'Morning coffee outside in the yard', 'Midday chores & hangout'));
        }
        // Midday hangout: pool lounger, garden/yard work, lawn chair, or picnic table
        if (hasPool) {
          const p0 = (11.2 + rng() * 2.0) * 3600;
          const p1 = p0 + (75 + rng() * 65) * 60;
          segs.push(sitSeg(p0, p1, yard.poolSpots[0], 'Lounging by the backyard pool', 'Afternoon hangout'));
        } else if (hasGarden && yard.garden && rng() < 0.55) {
          const g0 = (10.8 + rng() * 1.8) * 3600;
          const g1 = g0 + (55 + rng() * 55) * 60;
          segs.push(idleSeg(g0, g1, yard.garden, 'Tending backyard garden & yard', 'Afternoon break'));
        } else if (hasLawnChairs) {
          const l0 = (11.4 + rng() * 1.8) * 3600;
          const l1 = l0 + (75 + rng() * 60) * 60;
          segs.push(sitSeg(l0, l1, yard.lawnChairs[0], 'Relaxing in a backyard lawn chair', 'Evening hangout'));
        } else if (hasPicnic) {
          const l0 = (11.6 + rng() * 1.4) * 3600;
          const l1 = l0 + (65 + rng() * 55) * 60;
          segs.push(sitSeg(l0, l1, yard.picnicSeats[0], 'Lunch at the backyard picnic table', 'Afternoon indoors'));
        } else if (hasPatio) {
          const l0 = (11.8 + rng() * 1.4) * 3600;
          const l1 = l0 + (60 + rng() * 45) * 60;
          segs.push(sitSeg(l0, l1, yard.patioSeats[0], 'Working from backyard patio', 'Afternoon indoors'));
        } else if (hasFirePit) {
          const f0 = (12.0 + rng() * 2.0) * 3600;
          const f1 = f0 + (60 + rng() * 50) * 60;
          segs.push(sitSeg(f0, f1, yard.firePitSeats[0], 'Hanging out in Adirondack chair', 'Evening fire pit'));
        }
        if (yard.door && yard.walkwayEnd && rng() < 0.55) {
          const m0 = (14.8 + rng() * 1.4) * 3600;
          const mailSpot: SeatSpot = {
            x: yard.walkwayEnd.x,
            y: yard.walkwayEnd.y,
            h: 0,
            facing: Math.atan2(yard.door.fy, yard.door.fx),
          };
          pushVisit(segs, m0, m0 + 48, yard.door, mailSpot, 'idle', 1.1, 'Walking out to mailbox', 'Checking front mail', 'Heading back indoors', 'Evening BBQ & hangout');
        }
      }

      // Golden-hour & evening hangout (17:00-21:20): BBQ grilling, fire pit circle, picnic, patio, or pool!
      if (hasGrill && yard.grill && (hasPatio || hasPicnic)) {
        const b0 = (17.1 + rng() * 0.65) * 3600;
        const b1 = Math.min(21.2 * 3600, b0 + (125 + rng() * 65) * 60);
        const grillPt = yard.grill;
        const hostSeat = yard.patioSeats[0] ?? yard.picnicSeats[0];
        const stops: LoopStop[] = [
          {
            x: grillPt.x,
            y: grillPt.y,
            h: grillPt.h,
            facing: grillPt.facing,
            dwellSec: 26 + rng() * 18,
            label: 'Grilling dinner on backyard BBQ',
            walkLabel: 'Walking over to BBQ grill',
            nextLabel: 'Serving food & drinks',
          },
          {
            x: hostSeat.x,
            y: hostSeat.y,
            h: hostSeat.h,
            facing: hostSeat.facing,
            dwellSec: 18 + rng() * 14,
            label: 'Hanging out & serving BBQ dinner',
            walkLabel: 'Carrying plates from the grill',
            nextLabel: 'Checking the BBQ grill',
          },
        ];
        segs.push({
          startSec: b0,
          endSec: b1,
          mode: 'loop',
          x: grillPt.x,
          y: grillPt.y,
          h: grillPt.h,
          facing: grillPt.facing,
          speed: 1.0,
          stops,
          loopPhase: rng() * 90,
          label: 'Hosting backyard BBQ',
          nextLabel: 'Heading indoors for the night',
        });
      } else if (hasFirePit) {
        const d0 = (17.2 + rng() * 0.7) * 3600;
        const d1 = Math.min(21.4 * 3600, d0 + (125 + rng() * 65) * 60);
        segs.push(sitSeg(d0, d1, yard.firePitSeats[0], 'Hanging out around backyard fire pit', 'Heading indoors for the night'));
      } else if (hasGrill && yard.grill) {
        const d0 = (17.2 + rng() * 0.7) * 3600;
        const d1 = Math.min(20.9 * 3600, d0 + (95 + rng() * 55) * 60);
        segs.push(idleSeg(d0, d1, yard.grill, 'Grilling on the backyard BBQ', 'Dinner indoors'));
      } else if (hasPicnic) {
        const d0 = (17.2 + rng() * 0.8) * 3600;
        const d1 = Math.min(21.1 * 3600, d0 + (100 + rng() * 55) * 60);
        segs.push(sitSeg(d0, d1, yard.picnicSeats[0], 'Dinner at the redwood picnic table', 'Relaxing indoors'));
      } else if (hasPatio) {
        const d0 = (17.3 + rng() * 0.8) * 3600;
        const d1 = Math.min(21.1 * 3600, d0 + (95 + rng() * 55) * 60);
        segs.push(sitSeg(d0, d1, yard.patioSeats[0], 'Dinner & wine on backyard patio', 'Relaxing indoors'));
      } else if (hasLawnChairs) {
        const d0 = (17.2 + rng() * 0.8) * 3600;
        const d1 = Math.min(20.8 * 3600, d0 + (90 + rng() * 55) * 60);
        segs.push(sitSeg(d0, d1, yard.lawnChairs[0], 'Unwinding in lawn chair at dusk', 'Heading indoors'));
      } else if (hasPool) {
        const d0 = (17.2 + rng() * 0.9) * 3600;
        const d1 = Math.min(20.6 * 3600, d0 + (75 + rng() * 50) * 60);
        segs.push(sitSeg(d0, d1, yard.poolSpots[0], 'Evening unwind beside the pool', 'Heading indoors'));
      } else if (hasGarden && yard.garden) {
        const d0 = (17.3 + rng() * 0.9) * 3600;
        const d1 = Math.min(20.4 * 3600, d0 + (55 + rng() * 40) * 60);
        segs.push(idleSeg(d0, d1, yard.garden, 'Watering backyard garden at dusk', 'Heading indoors'));
      }

      addPerson(
        'resident',
        'Homeowner',
        houseLabel,
        yard.streetName,
        'everyday',
        yard.x,
        yard.y,
        finalizeSchedule(segs, doorPt.x, doorPt.y, wfh ? 'Working indoors at home' : 'Out at work', 'At home for the night'),
      );
    }

    // --- Resident 2: Partner / Family Member (seat index [1] on pool/patio/firePit/picnic/lawnChairs) ---
    if (
      yard.patioSeats.length >= 2 ||
      yard.poolSpots.length >= 2 ||
      yard.firePitSeats.length >= 2 ||
      yard.picnicSeats.length >= 2 ||
      yard.lawnChairs.length >= 2
    ) {
      const segs: ActivitySegment[] = [];
      // Midday lounging / watching kids / reading outside
      if (yard.poolSpots.length >= 2 && rng() < 0.8) {
        const p0 = (11.5 + rng() * 1.8) * 3600;
        const p1 = p0 + (80 + rng() * 65) * 60;
        segs.push(sitSeg(p0, p1, yard.poolSpots[1], 'Sunbathing on poolside lounger', 'Afternoon break'));
      } else if (yard.lawnChairs.length >= 2 && rng() < 0.72) {
        const m0 = (11.6 + rng() * 1.8) * 3600;
        const m1 = m0 + (75 + rng() * 60) * 60;
        segs.push(sitSeg(m0, m1, yard.lawnChairs[1], 'Hanging out on the lawn', 'Evening dinner'));
      } else if (yard.picnicSeats.length >= 2 && rng() < 0.65) {
        const m0 = (11.8 + rng() * 1.4) * 3600;
        const m1 = m0 + (65 + rng() * 50) * 60;
        segs.push(sitSeg(m0, m1, yard.picnicSeats[1], 'Hanging out at the picnic table', 'Afternoon indoors'));
      } else if (yard.patioSeats.length >= 2 && rng() < 0.6) {
        const m0 = (12.0 + rng() * 1.5) * 3600;
        const m1 = m0 + (55 + rng() * 45) * 60;
        segs.push(sitSeg(m0, m1, yard.patioSeats[1], 'Reading & lunch on backyard patio', 'Afternoon indoors'));
      }

      // Golden-hour / evening socializing!
      if (yard.firePitSeats.length >= 2) {
        const e0 = (17.3 + rng() * 0.65) * 3600;
        const e1 = Math.min(21.4 * 3600, e0 + (120 + rng() * 65) * 60);
        segs.push(sitSeg(e0, e1, yard.firePitSeats[1], 'Chatting & drinks by the fire pit', 'Heading indoors for the evening'));
      } else if (yard.patioSeats.length >= 2) {
        const e0 = (17.3 + rng() * 0.65) * 3600;
        const e1 = Math.min(21.2 * 3600, e0 + (115 + rng() * 60) * 60);
        segs.push(sitSeg(e0, e1, yard.patioSeats[1], hasGrill ? 'Backyard BBQ dinner with family' : 'Evening drinks on the patio', 'Heading indoors'));
      } else if (yard.picnicSeats.length >= 2) {
        const e0 = (17.3 + rng() * 0.65) * 3600;
        const e1 = Math.min(21.1 * 3600, e0 + (100 + rng() * 55) * 60);
        segs.push(sitSeg(e0, e1, yard.picnicSeats[1], 'Backyard dinner at the picnic table', 'Heading indoors'));
      } else if (yard.lawnChairs.length >= 2) {
        const e0 = (17.4 + rng() * 0.7) * 3600;
        const e1 = Math.min(20.9 * 3600, e0 + (90 + rng() * 55) * 60);
        segs.push(sitSeg(e0, e1, yard.lawnChairs[1], 'Evening chat on the backyard lawn', 'Heading indoors'));
      } else if (yard.poolSpots.length >= 2) {
        const e0 = (17.5 + rng() * 0.8) * 3600;
        const e1 = Math.min(20.6 * 3600, e0 + (70 + rng() * 45) * 60);
        segs.push(sitSeg(e0, e1, yard.poolSpots[1], 'Evening chat beside the pool', 'Heading indoors'));
      }
      if (segs.length > 0) {
        addPerson(
          'resident',
          'Household Resident',
          houseLabel,
          yard.streetName,
          'everyday',
          yard.x,
          yard.y,
          finalizeSchedule(segs, doorPt.x, doorPt.y, 'Relaxing indoors', 'At home for the night'),
        );
      }
    }

    // --- Visiting Friends / Neighbors on Fire Pit Seat [2]/[3], Picnic Seat [2]/[3], or Cornhole ---
    if (yard.firePitSeats.length >= 3 || yard.picnicSeats.length >= 3 || hasGames) {
      const friendCount = yard.firePitSeats.length >= 4 || yard.picnicSeats.length >= 4 || hasGames ? 2 : 1;
      for (let fIdx = 0; fIdx < friendCount; fIdx += 1) {
        const segs: ActivitySegment[] = [];
        const seatIdx = 2 + fIdx;
        if (hasGames && yard.gameSpots[fIdx]) {
          // Afternoon cornhole yard game!
          const g0 = (11.8 + rng() * 2.2) * 3600;
          const g1 = g0 + (65 + rng() * 55) * 60;
          segs.push(idleSeg(g0, g1, yard.gameSpots[fIdx], 'Playing backyard cornhole', 'Evening hangout'));
        }
        const eveningSeat = yard.firePitSeats[seatIdx] ?? yard.picnicSeats[seatIdx];
        if (eveningSeat) {
          const e0 = (17.4 + rng() * 0.65) * 3600;
          const e1 = Math.min(21.35 * 3600, e0 + (115 + rng() * 65) * 60);
          const lbl = yard.firePitSeats[seatIdx]
            ? 'Hanging out with neighbors by the fire pit'
            : 'Backyard cookout at the picnic table';
          segs.push(sitSeg(e0, e1, eveningSeat, lbl, 'Heading home'));
        } else if (hasGames && yard.gameSpots[fIdx]) {
          const e0 = (17.5 + rng() * 0.7) * 3600;
          const e1 = Math.min(20.6 * 3600, e0 + (75 + rng() * 50) * 60);
          segs.push(idleSeg(e0, e1, yard.gameSpots[fIdx], 'Sunset cornhole game in the yard', 'Heading home'));
        }
        if (segs.length > 0) {
          addPerson(
            'resident',
            'Visiting Neighbor',
            houseLabel,
            yard.streetName,
            'everyday',
            yard.x,
            yard.y,
            finalizeSchedule(segs, doorPt.x, doorPt.y, 'Visiting nearby', 'At home for the night'),
          );
        }
      }
    }

    // --- Kids & Teens playing on Trampolines, Swing Sets, Sandboxes, Soccer Goals, Kiddie Pools & Hoops ---
    if (hasPlay || ((yard.lawn || yard.patioSeats.length >= 3) && rng() < 0.36)) {
      const kidCount = yard.playSpots.length >= 2 && rng() < 0.68 ? 2 : 1;
      for (let kIdx = 0; kIdx < kidCount; kIdx += 1) {
        const segs: ActivitySegment[] = [];
        const play = yard.playSpots[kIdx];
        if (play) {
          const playLabel =
            play.kind === 'trampoline'
              ? 'Jumping on the backyard trampoline'
              : play.kind === 'swings'
                ? 'Playing on the backyard swing set'
                : play.kind === 'sandbox'
                  ? 'Building sandcastles in the sandbox'
                  : play.kind === 'soccer'
                    ? 'Kicking a soccer ball in the yard'
                    : play.kind === 'kiddiePool'
                      ? 'Splashing in the backyard kiddie pool'
                      : 'Shooting hoops in the driveway';
          const bounce = play.kind === 'trampoline' ? 0.42 : 0;
          // Midday play session (weekend / summer afternoon vibe!)
          const m0 = (11.2 + rng() * 2.1) * 3600;
          const m1 = m0 + (75 + rng() * 65) * 60;
          segs.push({
            startSec: m0,
            endSec: m1,
            mode: 'idle',
            x: play.x,
            y: play.y,
            h: play.h,
            facing: play.facing,
            bounceAmp: bounce,
            label: playLabel,
            nextLabel: 'Snack break indoors',
          });
          // Golden-hour / after-school play session!
          const p0 = (16.4 + rng() * 1.4) * 3600;
          const p1 = Math.min(19.6 * 3600, p0 + (75 + rng() * 55) * 60);
          segs.push({
            startSec: p0,
            endSec: p1,
            mode: 'idle',
            x: play.x,
            y: play.y,
            h: play.h,
            facing: play.facing,
            bounceAmp: bounce,
            label: playLabel,
            nextLabel: 'Backyard family dinner',
          });
        } else if (yard.lawn) {
          const lx = yard.lawn.x;
          const ly = yard.lawn.y;
          const a0 = yard.lawn.facing;
          const stops: LoopStop[] = [
            {
              x: lx + Math.cos(a0) * 1.4,
              y: ly + Math.sin(a0) * 1.4,
              h: 0,
              facing: a0 + Math.PI,
              dwellSec: 6 + rng() * 8,
              label: 'Playing in the backyard',
              walkLabel: 'Running across backyard lawn',
              nextLabel: 'Playing in the backyard',
            },
            {
              x: lx - Math.cos(a0) * 1.4,
              y: ly - Math.sin(a0) * 1.4,
              h: 0,
              facing: a0,
              dwellSec: 6 + rng() * 8,
              label: 'Playing in the backyard',
              walkLabel: 'Playing across backyard lawn',
              nextLabel: 'Family dinner on patio',
            },
          ];
          const p0 = (15.4 + rng() * 1.5) * 3600;
          const p1 = p0 + (70 + rng() * 45) * 60;
          segs.push({
            startSec: p0,
            endSec: p1,
            mode: 'loop',
            x: lx,
            y: ly,
            h: 0,
            facing: a0,
            speed: 1.35,
            stops,
            loopPhase: rng() * 40,
            label: 'Playing in backyard after school',
            nextLabel: 'Backyard family dinner',
          });
        }
        if (kIdx === 0 && yard.patioSeats.length >= 3) {
          const e0 = (19.65 + rng() * 0.25) * 3600;
          const e1 = Math.min(20.8 * 3600, e0 + (50 + rng() * 25) * 60);
          segs.push(sitSeg(e0, e1, yard.patioSeats[2], 'Family dinner on backyard patio', 'Bedtime indoors'));
        }
        if (segs.length > 0) {
          addPerson(
            'resident',
            play?.kind === 'hoop' ? 'Neighborhood Teen' : 'Neighborhood Kid',
            houseLabel,
            yard.streetName,
            play?.kind === 'hoop' ? 'everyday' : 'child',
            yard.x,
            yard.y,
            finalizeSchedule(segs, doorPt.x, doorPt.y, 'Indoors at home', 'Sleeping at home'),
          );
        }
      }
    }
  }

  // ---- 3. Spatial Grid Index (100 m cells) ----------------------------------------------------
  const cells = new Map<string, number[]>();
  for (let i = 0; i < people.length; i += 1) {
    const p = people[i];
    const key = `${Math.floor(p.homeX / CELL_SIZE)},${Math.floor(p.homeY / CELL_SIZE)}`;
    const bucket = cells.get(key) ?? (cells.set(key, []), cells.get(key)!);
    bucket.push(i);
  }

  return { people, cellSize: CELL_SIZE, cells, stats };
}

/** Find active schedule segment for `daySec` in [0, 86400) via binary search. */
function segmentAt(segments: readonly ActivitySegment[], daySec: number): ActivitySegment | null {
  let lo = 0;
  let hi = segments.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    const seg = segments[mid];
    if (daySec < seg.startSec) hi = mid - 1;
    else if (daySec >= seg.endSec) lo = mid + 1;
    else return seg;
  }
  return segments[segments.length - 1] ?? null;
}

/** Evaluate a single city person's exact world pose and current activity at `(poseTime, secondsOfDay)`. */
export function evaluateCityPerson(
  person: CityPerson,
  poseTime: number,
  secondsOfDay: number,
  out: SampledCityPerson,
): boolean {
  const daySec = ((secondsOfDay % DAY) + DAY) % DAY;
  const seg = segmentAt(person.segments, daySec);
  out.id = person.id;
  out.person = person;
  if (!seg || seg.mode === 'inside') {
    out.visible = false;
    out.pose = 'inside';
    out.x = seg ? seg.x : person.homeX;
    out.y = seg ? seg.y : person.homeY;
    out.h = seg ? seg.h : 0;
    out.heading = 0;
    out.strideDist = 0;
    out.activity = seg?.label ?? 'Indoors';
    out.nextUp = seg?.nextLabel ?? 'Later today';
    return false;
  }

  if (seg.mode === 'sit' || seg.mode === 'idle') {
    out.visible = true;
    out.pose = seg.mode;
    out.x = seg.x;
    out.y = seg.y;
    // Playful bounce on backyard trampolines driven purely by simulated `poseTime` (0 pause drift).
    const bounce =
      seg.bounceAmp && seg.bounceAmp > 0
        ? Math.abs(Math.sin(poseTime * 4.6 + person.stridePhase * Math.PI * 2)) * seg.bounceAmp
        : 0;
    out.h = seg.h + bounce;
    out.heading = seg.facing;
    out.strideDist = 0;
    out.activity = seg.label;
    out.nextUp = seg.nextLabel;
    return true;
  }

  if (seg.mode === 'walk') {
    const dur = Math.max(0.1, seg.endSec - seg.startSec);
    const t = Math.max(0, Math.min(1, (daySec - seg.startSec) / dur));
    const tx = seg.toX ?? seg.x;
    const ty = seg.toY ?? seg.y;
    const th = seg.toH ?? seg.h;
    const dist = Math.hypot(tx - seg.x, ty - seg.y);
    out.visible = true;
    out.pose = t > 0.001 && t < 0.999 && dist > 0.05 ? 'walk' : 'idle';
    out.x = seg.x + (tx - seg.x) * t;
    out.y = seg.y + (ty - seg.y) * t;
    out.h = seg.h + (th - seg.h) * t;
    out.heading = seg.facing;
    out.strideDist = dist * t;
    out.activity = seg.label;
    out.nextUp = seg.nextLabel;
    return true;
  }

  // `'loop'` mode: smooth cyclic patrol / service between stops driven deterministically by `poseTime`.
  const stops = seg.stops;
  if (!stops || stops.length === 0) {
    out.visible = false;
    out.pose = 'inside';
    return false;
  }
  const speed = Math.max(0.6, seg.speed ?? 1.15);
  const n = stops.length;
  let totalCycle = 0;
  for (let i = 0; i < n; i += 1) {
    const a = stops[i];
    const b = stops[(i + 1) % n];
    const legDist = Math.hypot(b.x - a.x, b.y - a.y);
    totalCycle += a.dwellSec + legDist / speed;
  }
  if (totalCycle <= 0.1) {
    out.visible = false;
    out.pose = 'inside';
    return false;
  }
  const rawTime = poseTime + (seg.loopPhase ?? 0);
  const cyc = ((rawTime % totalCycle) + totalCycle) % totalCycle;
  let acc = 0;
  let walkedAcc = 0;
  for (let i = 0; i < n; i += 1) {
    const a = stops[i];
    const b = stops[(i + 1) % n];
    if (cyc < acc + a.dwellSec) {
      if (a.inside) {
        out.visible = false;
        out.pose = 'inside';
        out.x = a.x;
        out.y = a.y;
        out.h = a.h;
        out.heading = a.facing;
        out.strideDist = walkedAcc;
        out.activity = a.label;
        out.nextUp = a.nextLabel;
        return false;
      }
      out.visible = true;
      out.pose = 'idle';
      out.x = a.x;
      out.y = a.y;
      out.h = a.h;
      out.heading = a.facing;
      out.strideDist = walkedAcc;
      out.activity = a.label;
      out.nextUp = a.nextLabel;
      return true;
    }
    acc += a.dwellSec;
    const legDist = Math.hypot(b.x - a.x, b.y - a.y);
    const legSec = legDist / speed;
    if (cyc < acc + legSec && legSec > 1e-4) {
      const f = (cyc - acc) / legSec;
      out.visible = true;
      out.pose = 'walk';
      out.x = a.x + (b.x - a.x) * f;
      out.y = a.y + (b.y - a.y) * f;
      out.h = a.h + (b.h - a.h) * f;
      out.heading = headingBetween(a.x, a.y, b.x, b.y, a.facing);
      out.strideDist = walkedAcc + legDist * f;
      out.activity = b.walkLabel;
      out.nextUp = b.label;
      return true;
    }
    acc += legSec;
    walkedAcc += legDist;
  }
  out.visible = false;
  out.pose = 'inside';
  return false;
}

/**
 * Sample all currently outdoor/visible city people within `radius` metres of `(focusX, focusY)`
 * into reusable buffer `out`, returning the number of active visible entries.
 */
export function sampleCityPeople(
  plan: CityLifePlan,
  poseTime: number,
  secondsOfDay: number,
  focusX: number,
  focusY: number,
  radius: number,
  out: SampledCityPerson[],
): number {
  const padRadius = radius + 28;
  const r2 = radius * radius;
  const cell = plan.cellSize;
  const gx0 = Math.floor((focusX - padRadius) / cell);
  const gx1 = Math.floor((focusX + padRadius) / cell);
  const gy0 = Math.floor((focusY - padRadius) / cell);
  const gy1 = Math.floor((focusY + padRadius) / cell);

  let count = 0;
  for (let gx = gx0; gx <= gx1; gx += 1) {
    for (let gy = gy0; gy <= gy1; gy += 1) {
      const list = plan.cells.get(`${gx},${gy}`);
      if (!list) continue;
      for (let i = 0; i < list.length; i += 1) {
        const person = plan.people[list[i]];
        if (count >= out.length) {
          out.push({
            id: 0,
            person,
            visible: false,
            pose: 'inside',
            x: 0,
            y: 0,
            h: 0,
            heading: 0,
            strideDist: 0,
            activity: '',
            nextUp: '',
          });
        }
        const slot = out[count];
        if (!evaluateCityPerson(person, poseTime, secondsOfDay, slot)) continue;
        const dx = slot.x - focusX;
        const dy = slot.y - focusY;
        if (dx * dx + dy * dy > r2) continue;
        count += 1;
      }
    }
  }
  return count;
}
