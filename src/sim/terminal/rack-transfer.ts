// Every lane of the two-tier early store shares its transfer table with
// all the lanes farther down the same cross-conveyor.
import {
  EARLY_STORE, storeLane, storeBayOffset, type BhsHall, type SampledPose,
} from '../../shared/baggage-network.ts';
import { CONFIG } from '../config.ts';
import type { TrackedLogisticsBag } from './baggage-logistics.ts';

const { entry, exit, depth, deck, roller, sorter, lanes } = EARLY_STORE;
const { beltSpacing, conveyorSpeed } = CONFIG.baggageLogistics;
const rise = deck - roller;
// Keep a full number of ticks and enough time for both end ramps.
// Travel in the route and table reservations measures uniform progress
// through this stroke. Convert to physical height only when sampling.
const period = (1 + Math.floor(rise / (conveyorSpeed * CONFIG.dt))) * CONFIG.dt;
const ramp = Math.min(period / 2, period - rise / conveyorSpeed);
const cruise = rise / (period - ramp);
const advance = rise / period;
const cross = Array.from({ length: lanes }, (_, lane) => sorter - storeLane(lane));

interface RackTable {
  previous: number;
  travel: number;
  owner?: number;
  occupied: boolean;
  gap: number;
}

export interface RackTransfer {
  start: number;
  end: number;
  entry: RackTable[];
  exit: RackTable[];
}

export interface RackRoute {
  rack: RackTransfer;
  hall: BhsHall;
  lane: number;
  upper: boolean;
  deep: boolean;
  outbound: boolean;
  start: number;
  table: number;
  level: number;
  end: number;
}

/** The table surface and load share a single height on the simulation
 * clock. Renderers interpolate the same two samples as for the case. */
export function rackTransfer(now: number): RackTransfer {
  const tables = () => Array.from({ length: lanes }, () => ({
    previous: 0, travel: 0, occupied: false, gap: Infinity,
  }));
  return { start: now, end: now, entry: tables(), exit: tables() };
}

export function rackRoute(b: TrackedLogisticsBag, hall: BhsHall, rack: RackTransfer, start: number, outbound: boolean): RackRoute {
  const deep = b.ebsSlot === depth * 2;
  const lane = deep ? 0 : b.ebsLane;
  const upper = !deep && b.ebsSlot >= depth;
  const centre = EARLY_STORE.u + storeBayOffset(b.ebsSlot % depth);
  const extension = storeLane(0) - EARLY_STORE.deep;
  const table = start + (outbound ? (deep ? extension : exit - centre) : cross[lane]);
  const level = table + (upper ? rise : 0);
  const end = level + (outbound ? cross[lane] : deep ? extension : centre - entry);
  return { rack, hall, lane, upper, deep, outbound, start, table, level, end };
}

/** Integral of the rounded speed ramp 3u² − 2u³. Both acceleration
 * and speed meet the stationary and cruising segments continuously. */
function rampHeight(seconds: number): number {
  const u = seconds / ramp;
  return cruise * ramp * u * u * u * (1 - u / 2);
}

export function rackElevation(travel: number): number {
  if (travel <= 0) return 0;
  if (travel >= rise) return rise;
  const t = travel / advance;
  if (t < ramp) return rampHeight(t);
  if (t > period - ramp) return rise - rampHeight(period - t);
  return cruise * (t - ramp / 2);
}

/** Loads move sideways without turning at the distributor. */
export function infeedPose(r: RackRoute, d: number, p: SampledPose): void {
  const { hall } = r, c = Math.cos(hall.heading), s = Math.sin(hall.heading);
  const u = r.deep ? entry : entry + Math.max(0, d - r.level);
  const v = sorter - Math.min(d - r.start, r.deep ? sorter - EARLY_STORE.deep : cross[r.lane]);
  p.x = hall.x + c * u - s * v;
  p.y = hall.y + s * u + c * v;
  p.h = hall.h + roller + rackElevation(Math.min(d, r.level) - r.table);
  p.pitch = 0;
  p.heading = hall.heading;
  p.cosH = c;
  p.sinH = s;
}

function crossing(r: RackRoute, lane: number): number {
  return r.outbound ? r.end - cross[lane] : r.start + cross[lane];
}

export function resetTables(rack: RackTransfer, start: number, end: number): void {
  rack.start = start;
  rack.end = end;
  for (const side of [rack.entry, rack.exit]) for (const table of side) {
    table.previous = table.travel;
    table.owner = undefined;
    table.occupied = false;
    table.gap = Infinity;
  }
}

/** A case crossing an intermediate lane must never drive over a hole.
 * Reserve its whole footprint on the lower surface, then reserve raised
 * tables for loads already on them before granting a new request. */
export function markTables(r: RackRoute, id: number, d: number): void {
  const tables = r.outbound ? r.rack.exit : r.rack.entry;
  for (let i = r.lane; i < lanes; i++) {
    if (i === r.lane && r.upper) {
      if (d >= r.table && d < r.level + beltSpacing) {
        tables[i].owner = id;
        tables[i].occupied = true;
      }
      continue;
    }
    if (Math.abs(d - crossing(r, i)) < beltSpacing - 1e-6) tables[i].occupied = true;
  }
}

/** Raise an empty table while the next upper-bay case approaches. No
 * second load can use the platform before its predecessor clears it. */
export function requestTable(r: RackRoute, id: number, d: number): void {
  if (!r.upper || !r.outbound || d >= r.table) return;
  const table = r.rack.exit[r.lane];
  if (table.occupied || r.table - d >= table.gap) return;
  table.owner = id;
  table.gap = r.table - d;
}

export function moveTables(rack: RackTransfer): void {
  const step = (rack.end - rack.start) * advance;
  for (const side of [rack.entry, rack.exit]) for (const table of side) {
    if (table.owner === undefined) table.travel = Math.max(0, table.travel - step);
    else if (side === rack.exit && !table.occupied) table.travel = Math.min(rise, table.travel + step);
  }
}

/** Stop at the centre and at both limits. No interpolation segment
 * straddles a horizontal handoff and a vertical motion. The approach
 * to a vacant table is occupied for the whole tick in which it returns. */
export function rackLimit(r: RackRoute, id: number, d: number, target: number): number {
  if (d < r.start) return Math.min(r.start, target);
  if (d >= r.end) return r.outbound ? target : r.end;
  const tables = r.outbound ? r.rack.exit : r.rack.entry;
  for (let i = r.lane; i < lanes; i++) {
    const own = i === r.lane;
    const limit = own ? r.table : crossing(r, i);
    if (d >= limit || target <= limit - beltSpacing) continue;
    const table = tables[i];
    const needed = r.upper && r.outbound && own ? rise : 0;
    if (table.previous !== needed || table.travel !== needed
      || (table.owner !== undefined && table.owner !== id)) {
      target = Math.max(d, limit - beltSpacing);
    }
  }
  if (d < r.table) return Math.min(target, r.table);
  if (d < r.level) {
    const next = d + (target - d) * advance / conveyorSpeed;
    return next < r.level - 1e-8 ? next : r.level;
  }
  return Math.min(target, r.end);
}

/** Once occupied, travel the admitted vertical distance with the case,
 * even if another conveyor has held it short of its requested pose. */
export function loadTable(r: RackRoute, d: number): void {
  if (!r.upper || d < r.table || d >= r.level + beltSpacing) return;
  const tables = r.outbound ? r.rack.exit : r.rack.entry;
  tables[r.lane].travel = d >= r.level ? (r.outbound ? 0 : rise)
    : r.outbound ? r.level - d : d - r.table;
}
