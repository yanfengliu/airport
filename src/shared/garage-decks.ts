// Shared roof-deck geometry for SFO's multi-storey car parks (pure TypeScript, zero three.js or
// DOM). Provides the single source of truth for both static parked cars (src/render/static/) and
// dynamic garage parking & walking (src/sim/terminal/garage-walk.ts), guaranteeing open stalls for
// dynamic cars never collide with static parked cars or obstacles on any garage deck.

import { KIT_BUILDINGS, kitBuildings, type KitPlacement } from './kit-buildings.ts';
import type { Building, Layout, PolygonData } from './layout.ts';
import { LINE_WIDTH, OUT_MOST, PARKED_MODELS, STALL, doorFinder, inPolygon, layOutStalls, parkedCars, type ParkingLot, type Stall } from './parking.ts';

/**
 * Bounding box of Polyfork's `multi-storey-car-park-021465` model as converted (`public/models/index.json`).
 * Held exact against the GLB mesh by `test/garage-decks.test.ts`.
 */
export const KIT_GARAGE_BOX: readonly [number, number, number, number, number, number] = [-24, 0, -16, 48, 21.729999542236328, 32];

/**
 * The kit car park's top deck in the model's own frame (x across its front, z from back to front),
 * metres: its height; where a row's stalls begin, at the aisle, and end, at the parapet; the lines
 * painted across a row, either side of the middle, which the stalls lie between; where the front
 * row's paint ends short of the stair core; and the central ramp geometry (climbing from x = -12,
 * y = 12.05 up to x = +12, y = 16.05).
 */
export const KIT_DECK = {
  height: 16.05,
  aisle: 10.87,
  parapet: 15.7,
  lines: [2.75, 5.25, 10.75, 13.25, 18.75, 21.25],
  frontEnd: 15.7,
  rampX0: -12,
  rampX1: 12,
  rampLowY: 12.05,
  rampHalfZ: 2.95,
  coreX0: 16,
  coreZ0: 10.75,
} as const;

/** The narrowest stall the kit's deck has as painted, metres: the end of a row cut shorter than this is no stall. */
const KIT_NARROWEST = 2.3;
/** A car takes a stall only if it is this much narrower than it, metres: matches `parking.ts`. */
const DOOR_ROOM = 0.2;
/** Shortest front pull-up clearance from the stall's far line, metres: matches `parking.ts`. */
const SHORT_MIN = 0.15;

/**
 * The stalls of a row of the kit's deck, the front row or the back: each one's middle and width
 * along x. A gap of two stalls' width between lines is two stalls; the front row stops at the stair
 * core, its last stall as wide as the paint leaves it.
 */
export function kitRow(front: boolean): { x: number; width: number }[] {
  const lines = [...KIT_DECK.lines.map((x) => -x).reverse(), ...KIT_DECK.lines];
  const end = front ? KIT_DECK.frontEnd : Infinity;
  const row: { x: number; width: number }[] = [];
  for (let i = 1; i < lines.length; i += 1) {
    const gap = lines[i] - lines[i - 1];
    const stalls = gap > 4 ? 2 : 1;
    for (let k = 0; k < stalls; k += 1) {
      const from = lines[i - 1] + (k * gap) / stalls;
      const to = Math.min(end, from + gap / stalls);
      if (to - from >= KIT_NARROWEST) row.push({ x: (from + to) / 2, width: to - from });
    }
  }
  return row;
}

/** A roof is the last deck of a car park to fill: between these shares of its stalls. */
export const ROOF_FULL: readonly [number, number] = [0.2, 0.7];
/**
 * The kit paints its stalls shorter than a stall is, and shorter still where the model is fitted to
 * a narrow footprint. A car stands in one as in a stall of the usual depth, its end out past the
 * paint by the difference, up to this many metres: beyond that only shorter cars take the stall.
 */
export const KIT_OUT_MOST = 0.8;

/** SFO's three terminal parking garages that connect directly to the passenger terminals. */
export const TERMINAL_GARAGES = ['Domestic Garage', 'Garage A', 'Garage G'] as const;

/**
 * The roof of every multi-storey car park as a lot: for one drawn with the kit's model (`placements`,
 * `replaced`), the stalls its model paints; for the rest, stalls by rule over the mapped outline.
 * A roof's number as a lot is below zero, from its building's place in the layout.
 */
export function garageRoofs(layout: Pick<Layout, 'buildings' | 'terminals'>, placements: readonly KitPlacement[], replaced: ReadonlySet<Building>): ParkingLot[] {
  const doors = doorFinder(layout);
  const rows = [
    { front: 1, stalls: kitRow(true) },
    { front: -1, stalls: kitRow(false) },
  ];
  const lots: ParkingLot[] = [];
  layout.buildings.buildings.forEach((b, index) => {
    if (b.kind !== 'garage' || (b.minHeight ?? 0) > 0) return;
    const surface = -1 - index;
    if (!replaced.has(b)) {
      const stalls = layOutStalls(b.poly);
      if (stalls.length) lots.push({ surface, name: b.name, poly: b.poly, stalls, doors: doors(stalls, b.poly), h: b.height, full: ROOF_FULL });
      return;
    }
    const stalls: Stall[] = [];
    let h = b.height;
    // As far out as the deepest of its stalls lets a car stand: a copy cut back across, to lie
    // within the footprint, paints its stalls shallower, and they take only the shorter cars.
    let out = Infinity;
    for (const p of placements) {
      if (p.building !== b || p.id !== KIT_BUILDINGS.garage.id) continue;
      h = p.h + KIT_DECK.height * p.sy;
      out = Math.min(out, KIT_OUT_MOST, Math.max(OUT_MOST, STALL.depth - (KIT_DECK.parapet - KIT_DECK.aisle) * p.sz));
      // The model's +z runs along the way it faces, its +x to the left of that.
      const [fx, fy] = [Math.cos(p.facing), Math.sin(p.facing)];
      const z = ((KIT_DECK.aisle + KIT_DECK.parapet) / 2) * p.sz;
      const depth = (KIT_DECK.parapet - KIT_DECK.aisle) * p.sz;
      for (const row of rows) {
        for (const stall of row.stalls) {
          const x = stall.x * p.sx;
          // The model's paint is as wide as a line is and scales with the model, so what is clear
          // between its lines is given as a stall's width between lines of the usual width.
          const width = (stall.width - LINE_WIDTH) * p.sx + LINE_WIDTH;
          stalls.push({ x: p.x - fy * x + fx * z * row.front, y: p.y + fx * x + fy * z * row.front, heading: p.facing + (row.front === 1 ? 0 : Math.PI), width, depth });
        }
      }
    }
    if (stalls.length) lots.push({ surface, name: b.name, poly: b.poly, stalls, doors: doors(stalls, b.poly), h, full: ROOF_FULL, painted: true, out });
  });
  return lots;
}

/** One unoccupied stall on a kit garage module's top deck, guaranteed free of static parked cars. */
export interface OpenStall {
  /** Global stall index in this garage's `ParkingLot.stalls`. */
  stallIndex: number;
  /** Front row (+1, facing +z) or back row (-1, facing -z). */
  row: 1 | -1;
  /** Local x centre of this stall in the model's frame, metres. */
  mx: number;
  /** Local z centre of this stall in the model's frame, metres. */
  mz: number;
  /** World centre of the stall. */
  x: number;
  y: number;
  /** World nose-in heading, radians from east. */
  heading: number;
  /** World width and depth of the painted stall, metres. */
  width: number;
  depth: number;
  /** Indices into `PARKED_MODELS` that fit cleanly inside this stall's painted lines. */
  fittingModels: readonly number[];
  /** Whether the immediate neighbouring stall toward -x / +x has a static parked car. */
  staticLeft: boolean;
  staticRight: boolean;
}

/** One unobstructed kit module on a terminal garage's top deck, with its open stalls and ramp/core anchors. */
export interface GarageModule {
  /** Module index within this garage's kit placements. */
  index: number;
  /** World origin of the module. */
  x: number;
  y: number;
  h: number;
  facing: number;
  sx: number;
  sy: number;
  sz: number;
  /** Unit vector along model +z (facing). */
  fx: number;
  fy: number;
  /** Unit vector along model +x (left of facing). */
  lx: number;
  ly: number;
  /** World elevation of the top deck slab, metres. */
  deckH: number;
  /** Maximum stall overhang allowed on this deck, metres. */
  out: number;
  /** Open stalls on this module that have zero static parked cars and at least one fitting car model. */
  openStalls: readonly OpenStall[];
}

/** Top deck of one SFO terminal parking garage (`Domestic Garage`, `Garage A`, `Garage G`). */
export interface GarageDeck {
  name: string;
  buildingIndex: number;
  surface: number;
  h: number;
  out: number;
  poly: PolygonData;
  modules: readonly GarageModule[];
}

/** Convert local kit-module coordinates `(mx, my, mz)` into world `(x, y, h)`. */
export function localToWorld(mod: Pick<GarageModule, 'x' | 'y' | 'h' | 'sx' | 'sy' | 'sz' | 'fx' | 'fy' | 'lx' | 'ly'>, mx: number, my: number, mz: number): { x: number; y: number; h: number } {
  return {
    x: mod.x + mod.lx * (mx * mod.sx) + mod.fx * (mz * mod.sz),
    y: mod.y + mod.ly * (mx * mod.sx) + mod.fy * (mz * mod.sz),
    h: mod.h + my * mod.sy,
  };
}

/** Surface height (model Y) along the module's central sloped ramp at local `mx ∈ [-12, +12]`. */
export function rampSurfaceY(mx: number): number {
  const t = Math.max(0, Math.min(1, (mx - KIT_DECK.rampX0) / (KIT_DECK.rampX1 - KIT_DECK.rampX0)));
  return KIT_DECK.rampLowY + t * (KIT_DECK.height - KIT_DECK.rampLowY);
}

/** Whether `(x, y)` lies on `mod`'s top concrete deck slab (within `margin` model metres of the `48 × 32` footprint). */
export function onGarageModuleDeck(
  mod: Pick<GarageModule, 'x' | 'y' | 'sx' | 'sz' | 'fx' | 'fy' | 'lx' | 'ly'>,
  x: number,
  y: number,
  margin = 0.25,
): boolean {
  const dx = x - mod.x;
  const dy = y - mod.y;
  const mx = (dx * mod.lx + dy * mod.ly) / mod.sx;
  const mz = (dx * mod.fx + dy * mod.fy) / mod.sz;
  return Math.abs(mx) <= 24 + margin && Math.abs(mz) <= 16 + margin;
}

/** Whether a point `(x, y, h)` stands on top of any terminal garage's roof deck. */
export function isOnGarageDeck(decks: readonly GarageDeck[], x: number, y: number, h: number): boolean {
  for (const deck of decks) {
    if (Math.abs(h - deck.h) > 0.35) continue;
    for (const mod of deck.modules) {
      if (onGarageModuleDeck(mod, x, y, 0.4)) return true;
    }
    if (inPolygon(deck.poly, x, y)) return true;
  }
  return false;
}

const DECK_CACHE = new WeakMap<object, GarageDeck[]>();

/**
 * Open roof decks for SFO's terminal parking garages (`Domestic Garage`, `Garage A`, `Garage G`).
 * Reuses the exact kit placement and `parkedCars` static assignment so every returned `OpenStall`
 * is strictly unoccupied by static cars and every returned module is clear of tall elevator towers.
 */
export function terminalGarageDecks(layout: Pick<Layout, 'buildings' | 'terminals' | 'airfield' | 'roads'>): GarageDeck[] {
  const cached = DECK_CACHE.get(layout.buildings);
  if (cached) return cached;

  const boxes = new Map<string, readonly number[]>([[KIT_BUILDINGS.garage.id, KIT_GARAGE_BOX]]);
  const kit = kitBuildings(layout, boxes);
  const roofs = garageRoofs(layout, kit.placements, kit.replaced);
  const staticCars = parkedCars(roofs);
  const staticTaken = new Set<string>();
  for (const car of staticCars) staticTaken.add(`${car.lot}:${car.stall}`);

  const frontRow = kitRow(true);
  const backRow = kitRow(false);
  const rowDefs: readonly { row: 1 | -1; stalls: readonly { x: number; width: number }[] }[] = [
    { row: 1, stalls: frontRow },
    { row: -1, stalls: backRow },
  ];
  const perModule = frontRow.length + backRow.length;
  const localStallZ = (KIT_DECK.aisle + KIT_DECK.parapet) / 2;
  const wantedNames = new Set<string>(TERMINAL_GARAGES);

  const decks: GarageDeck[] = [];
  for (const lot of roofs) {
    if (!lot.painted || !lot.name || !wantedNames.has(lot.name)) continue;
    const buildingIndex = -1 - lot.surface;
    const b = layout.buildings.buildings[buildingIndex];
    if (!b) continue;
    const deckH = lot.h ?? b.height;
    const out = lot.out ?? OUT_MOST;
    // Tall neighbouring structures (e.g. Domestic Garage's mapped elevator towers) that pierce this deck.
    const tallOthers = layout.buildings.buildings.filter(
      (other) => other !== b && !kit.replaced.has(other) && other.height > deckH && (other.minHeight ?? 0) < deckH + 3,
    );
    const placements = kit.placements.filter((p) => p.building === b && p.id === KIT_BUILDINGS.garage.id);
    const modules: GarageModule[] = [];

    placements.forEach((p, mi) => {
      const fx = Math.cos(p.facing);
      const fy = Math.sin(p.facing);
      const lx = -fy;
      const ly = fx;
      // Skip any module pierced by a tall external building (such as Domestic Garage's elevator towers).
      let obstructed = false;
      for (let mx = -22; !obstructed && mx <= 22; mx += 5.5) {
        for (let mz = -14; !obstructed && mz <= 14; mz += 4.5) {
          const wx = p.x + lx * (mx * p.sx) + fx * (mz * p.sz);
          const wy = p.y + ly * (mx * p.sx) + fy * (mz * p.sz);
          if (tallOthers.some((o) => inPolygon(o.poly, wx, wy))) obstructed = true;
        }
      }
      if (obstructed) return;

      const openStalls: OpenStall[] = [];
      let localIdx = 0;
      for (const def of rowDefs) {
        for (let rIdx = 0; rIdx < def.stalls.length; rIdx += 1) {
          const stallIndex = mi * perModule + localIdx;
          const prevIdx = rIdx > 0 ? stallIndex - 1 : -1;
          const nextIdx = rIdx + 1 < def.stalls.length ? stallIndex + 1 : -1;
          localIdx += 1;
          if (staticTaken.has(`${lot.surface}:${stallIndex}`)) continue;
          const s = lot.stalls[stallIndex];
          if (!s) continue;
          const wide = s.width ?? STALL.width;
          const deep = s.depth ?? STALL.depth;
          const fittingModels: number[] = [];
          for (let m = 0; m < PARKED_MODELS.length; m += 1) {
            const sort = PARKED_MODELS[m];
            if (sort.width <= wide - DOOR_ROOM && sort.length <= deep + out - SHORT_MIN) fittingModels.push(m);
          }
          if (!fittingModels.length) continue;
          openStalls.push({
            stallIndex,
            row: def.row,
            mx: def.stalls[rIdx].x,
            mz: def.row * localStallZ,
            x: s.x,
            y: s.y,
            heading: s.heading,
            width: wide,
            depth: deep,
            fittingModels,
            staticLeft: prevIdx >= 0 && staticTaken.has(`${lot.surface}:${prevIdx}`),
            staticRight: nextIdx >= 0 && staticTaken.has(`${lot.surface}:${nextIdx}`),
          });
        }
      }
      if (!openStalls.length) return;
      modules.push({
        index: mi,
        x: p.x,
        y: p.y,
        h: p.h,
        facing: p.facing,
        sx: p.sx,
        sy: p.sy,
        sz: p.sz,
        fx,
        fy,
        lx,
        ly,
        deckH: p.h + KIT_DECK.height * p.sy,
        out,
        openStalls,
      });
    });

    if (modules.length) {
      decks.push({
        name: lot.name,
        buildingIndex,
        surface: lot.surface,
        h: deckH,
        out,
        poly: b.poly,
        modules,
      });
    }
  }

  DECK_CACHE.set(layout.buildings, decks);
  return decks;
}
