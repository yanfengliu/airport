// Outdoor urban venues attached to real mapped surrounding buildings: sidewalk cafes and bistro
// patios with umbrellas, chairs, awnings, planters, and warm dusk lighting; retail shopfronts;
// office and hotel entry canopies with plaza benches; and cargo/industrial/hangar loading-dock
// pallet bays — plus exact activity anchors shared with src/shared/city-life.ts.

import * as THREE from 'three';
import type { CityVenue, CityVenueKind, SeatSpot } from '../../shared/city-life.ts';
import type { Building, Layout } from '../../shared/layout.ts';
import { ELEVATED_FROM, roadWidth } from '../../shared/road-spec.ts';
import { MeshBuilder, rgb, shade, type RGB } from '../builder.ts';
import { yardPavingTexture } from '../textures.ts';
import type { NightGlow } from './buildings.ts';
import { ORDER, decalMaterial, decalMesh, ofTheGround, solidMesh } from './common.ts';
import {
  UMBRELLA_COLOURS,
  addPatioChair,
  addPatioUmbrella,
} from './residential-yards.ts';
import type { YardPlan } from './yard-layout.ts';

export type { CityVenue, CityVenueKind };

export interface CityVenuesBuilt {
  group: THREE.Group;
  glows: NightGlow[];
  venues: CityVenue[];
  stats: {
    cafes: number;
    shops: number;
    offices: number;
    hotels: number;
    workplaces: number;
    seats: number;
  };
}

const AWNING_COLOURS: RGB[] = [
  0x9e3f32, // bistro terracotta
  0x2c4b66, // coastal navy
  0x2e583d, // forest green
  0x782e39, // wine burgundy
  0x4f443d, // espresso brown
  0x8a6434, // warm ochre
].map(rgb);

const PATIO_DECK_COLOURS: RGB[] = [0xc2b29a, 0xb8ad9e, 0xc7bfb2].map(rgb);

const CAFE_NAMES = [
  'Millbrae Ave Bistro', 'El Camino Coffee Roasters', 'Peninsula Bakehouse', 'San Bruno Taqueria',
  'Bayshore Noodle House', 'Burlingame Deli & Grill', 'Coastside Espresso Bar', 'Cypress Patio Cafe',
  'Golden Gate Kitchen', 'Oceanside Ramen', 'Linden Street Bakery', 'Parkside Wine & Tapas',
];
const SHOP_NAMES = [
  'Peninsula Market', 'El Camino Books', 'San Bruno Hardware', 'Millbrae Pharmacy',
  'Bay Area Florist', 'Coastside Outfitters', 'Burlingame Dry Goods', 'Caltrain News & Sundries',
  'Peninsula Cycle Shop', 'San Mateo Optical', 'Bayshore Grocers', 'Pacific Home Goods',
];
const OFFICE_NAMES = [
  'Peninsula Business Center', 'Millbrae Plaza Offices', 'Bayshore Executive Suites',
  'San Bruno Tech Park', 'Airport Blvd Offices', 'El Camino Professional Building',
];
const HOTEL_NAMES = [
  'Airport Plaza Hotel', 'Millbrae Inn & Suites', 'Bayshore Suites', 'Peninsula Gateway Hotel',
];
const WORKPLACE_NAMES = [
  'SFO Cargo Facility', 'West Field Air Freight', 'Peninsula Logistics Depot',
  'Bayshore Distribution Center', 'Pacific Freight Terminal', 'San Bruno Industrial Park',
];
const HANGAR_NAMES = [
  'Aviation Maintenance Hangar', 'North Field Jet Maintenance', 'Airframe Service Hangar',
  'SFO Technical Operations', 'Peninsula Aircraft Maintenance',
];

function hash2(x: number, y: number): number {
  const v = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453;
  return v - Math.floor(v);
}

function frac(v: number): number {
  return v - Math.floor(v);
}

function pick<T>(list: readonly T[], r: number): T {
  return list[Math.min(list.length - 1, Math.floor(frac(r) * list.length))];
}

function signedArea(ring: readonly number[]): number {
  let a = 0;
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
    a += ring[j] * ring[i + 1] - ring[i] * ring[j + 1];
  }
  return a * 0.5;
}

/** Add a small oriented box in local (tangent t, normal n) frame around origin (ox, oy). */
function orientedBox(
  b: MeshBuilder,
  ox: number,
  oy: number,
  tx: number,
  ty: number,
  nx: number,
  ny: number,
  t0: number,
  t1: number,
  n0: number,
  n1: number,
  h0: number,
  h1: number,
  sideColor: RGB,
  topColor = sideColor,
): void {
  if (t1 <= t0 + 0.02 || n1 <= n0 + 0.02 || h1 <= h0 + 0.01) return;
  const at = (t: number, n: number): [number, number] => [ox + tx * t + nx * n, oy + ty * t + ny * n];
  const p0 = at(t0, n0);
  const p1 = at(t1, n0);
  const p2 = at(t1, n1);
  const p3 = at(t0, n1);
  const pts = [p0, p1, p2, p3];
  const nms: [number, number][] = [[-nx, -ny], [tx, ty], [nx, ny], [-tx, -ty]];
  const ccwFrame = tx * ny - ty * nx >= 0;
  for (let i = 0; i < 4; i += 1) {
    const a = pts[i];
    const bb = pts[(i + 1) % 4];
    const v0 = b.vertex(a[0], a[1], h0, nms[i][0], nms[i][1], 0, shade(sideColor, 0.92));
    const v1 = b.vertex(bb[0], bb[1], h0, nms[i][0], nms[i][1], 0, shade(sideColor, 0.92));
    const v2 = b.vertex(bb[0], bb[1], h1, nms[i][0], nms[i][1], 0, sideColor);
    const v3 = b.vertex(a[0], a[1], h1, nms[i][0], nms[i][1], 0, sideColor);
    if (ccwFrame) b.quad(v0, v1, v2, v3);
    else b.quad(v0, v3, v2, v1);
  }
  const tp0 = b.vertex(p0[0], p0[1], h1, 0, 0, 1, topColor);
  const tp1 = b.vertex(p1[0], p1[1], h1, 0, 0, 1, topColor);
  const tp2 = b.vertex(p2[0], p2[1], h1, 0, 0, 1, topColor);
  const tp3 = b.vertex(p3[0], p3[1], h1, 0, 0, 1, topColor);
  if (ccwFrame) b.quad(tp0, tp1, tp2, tp3);
  else b.quad(tp0, tp3, tp2, tp1);
}

/** Add a flat ground decal quad in local (t, n) frame with strictly upward normal (+Z). */
function orientedQuad(
  b: MeshBuilder,
  ox: number,
  oy: number,
  tx: number,
  ty: number,
  nx: number,
  ny: number,
  t0: number,
  t1: number,
  n0: number,
  n1: number,
  color: RGB,
): void {
  if (t1 <= t0 + 0.05 || n1 <= n0 + 0.05) return;
  const at = (t: number, n: number): [number, number] => [ox + tx * t + nx * n, oy + ty * t + ny * n];
  const p0 = at(t0, n0);
  const p1 = at(t1, n0);
  const p2 = at(t1, n1);
  const p3 = at(t0, n1);
  // Ensure CCW winding regardless of (t x n) sign.
  const cross = tx * ny - ty * nx;
  const v0 = b.vertex(p0[0], p0[1], 0, 0, 0, 1, color, t0, n0);
  const v1 = b.vertex(p1[0], p1[1], 0, 0, 0, 1, color, t1, n0);
  const v2 = b.vertex(p2[0], p2[1], 0, 0, 0, 1, color, t1, n1);
  const v3 = b.vertex(p3[0], p3[1], 0, 0, 0, 1, color, t0, n1);
  if (cross >= 0) b.quad(v0, v1, v2, v3);
  else b.quad(v0, v3, v2, v1);
}

/** Add a sloped canvas storefront awning projecting `depth` metres from wall n = 0. */
function addAwning(
  b: MeshBuilder,
  glow: MeshBuilder | null,
  ox: number,
  oy: number,
  tx: number,
  ty: number,
  nx: number,
  ny: number,
  t0: number,
  t1: number,
  depth: number,
  hLow: number,
  hHigh: number,
  color: RGB,
): void {
  const at = (t: number, n: number): [number, number] => [ox + tx * t + nx * n, oy + ty * t + ny * n];
  const cross = tx * ny - ty * nx;
  const w0 = at(t0, 0.02);
  const w1 = at(t1, 0.02);
  const e0 = at(t0, depth);
  const e1 = at(t1, depth);
  const slopeLen = Math.hypot(depth, hHigh - hLow) || 1;
  const snx = (nx * (hHigh - hLow)) / slopeLen;
  const sny = (ny * (hHigh - hLow)) / slopeLen;
  const snz = depth / slopeLen;
  const a0 = b.vertex(w0[0], w0[1], hHigh, snx, sny, snz, shade(color, 1.04));
  const a1 = b.vertex(w1[0], w1[1], hHigh, snx, sny, snz, shade(color, 1.04));
  const a2 = b.vertex(e1[0], e1[1], hLow, snx, sny, snz, color);
  const a3 = b.vertex(e0[0], e0[1], hLow, snx, sny, snz, color);
  if (cross >= 0) b.quad(a0, a1, a2, a3);
  else b.quad(a0, a3, a2, a1);
  // Crisp front valance drop (0.22 m).
  orientedBox(b, ox, oy, tx, ty, nx, ny, t0, t1, depth - 0.04, depth + 0.02, hLow - 0.22, hLow, shade(color, 0.88), color);
  // Warm glowing bistro string-light bulbs along the cafe awning front valance (visible from every angle at dusk/night).
  if (glow) {
    const warm = rgb(0xffe19c);
    const span = t1 - t0;
    const bulbCount = Math.max(3, Math.min(10, Math.floor(span / 1.15)));
    const step = span / (bulbCount + 1);
    for (let i = 1; i <= bulbCount; i += 1) {
      const bt = t0 + i * step;
      orientedBox(glow, ox, oy, tx, ty, nx, ny, bt - 0.06, bt + 0.06, depth + 0.01, depth + 0.13, hLow - 0.25, hLow - 0.11, warm, warm);
    }
  }
}

/** Add a crisp 1.8 m wooden/steel plaza bench facing outward along (nx, ny) and record its 2 seats. */
function addPlazaBench(
  b: MeshBuilder,
  ox: number,
  oy: number,
  tx: number,
  ty: number,
  nx: number,
  ny: number,
  tCenter: number,
  nDist: number,
  seats: SeatSpot[],
): void {
  const wood = rgb(0x8a6142);
  const iron = rgb(0x3a3d42);
  orientedBox(b, ox, oy, tx, ty, nx, ny, tCenter - 0.88, tCenter + 0.88, nDist - 0.22, nDist + 0.22, 0.38, 0.45, wood, wood);
  orientedBox(b, ox, oy, tx, ty, nx, ny, tCenter - 0.88, tCenter + 0.88, nDist - 0.26, nDist - 0.17, 0.45, 0.84, wood, wood);
  orientedBox(b, ox, oy, tx, ty, nx, ny, tCenter - 0.82, tCenter - 0.7, nDist - 0.2, nDist + 0.18, 0, 0.38, iron, iron);
  orientedBox(b, ox, oy, tx, ty, nx, ny, tCenter + 0.7, tCenter + 0.82, nDist - 0.2, nDist + 0.18, 0, 0.38, iron, iron);
  const face = Math.atan2(ny, nx);
  for (const off of [-0.44, 0.44]) {
    seats.push({
      x: ox + tx * (tCenter + off) + nx * (nDist + 0.04),
      y: oy + ty * (tCenter + off) + ny * (nDist + 0.04),
      h: 0,
      facing: face,
    });
  }
}

/** Add a wrapped wooden pallet / cargo crate stack beside a loading dock bay. */
function addFreightPallet(
  b: MeshBuilder,
  ox: number,
  oy: number,
  tx: number,
  ty: number,
  nx: number,
  ny: number,
  tCenter: number,
  nDist: number,
  hSeed: number,
): void {
  const pallet = rgb(0x9b7a52);
  const crate = pick([rgb(0xc6ab85), rgb(0xb8a27e), rgb(0x7c8ea0), rgb(0xd2cfc7)], hSeed);
  const stackH = 0.75 + frac(hSeed * 13.7) * 0.55;
  orientedBox(b, ox, oy, tx, ty, nx, ny, tCenter - 0.58, tCenter + 0.58, nDist - 0.48, nDist + 0.48, 0, 0.14, pallet, pallet);
  orientedBox(b, ox, oy, tx, ty, nx, ny, tCenter - 0.52, tCenter + 0.52, nDist - 0.42, nDist + 0.42, 0.14, 0.14 + stackH, crate, shade(crate, 1.06));
}

/**
 * Build outdoor commercial, dining, office, hotel, and cargo/hangar life venues around mapped
 * surrounding buildings, returning both static 3D meshes and pure CityVenue activity descriptors.
 */
export function buildCityVenues(
  layout: Layout,
  buildings: readonly Building[],
  yardPlan: YardPlan,
): CityVenuesBuilt {
  return drawCityVenues(venueMeshes(layout, buildings, yardPlan));
}

export function venueMeshes(layout: Layout, buildings: readonly Building[], yardPlan: YardPlan) {
  const decks = new MeshBuilder();
  const furniture = new MeshBuilder();
  const glowBuilder = new MeshBuilder();
  const venues: CityVenue[] = [];

  // Fast spatial lookup for nearest ground street name & distance (for street-facing commercial fronts).
  const CELL = 50;
  interface StreetRec { x0: number; y0: number; x1: number; y1: number; half: number; name?: string; }
  const streetList: StreetRec[] = [];
  const streetGrid = new Map<string, number[]>();
  for (const e of layout.roads.edges) {
    if (e.tunnel || e.cls === 'airside' || e.cls.startsWith('motorway')) continue;
    const half = roadWidth(e) / 2 + 1.2;
    for (let i = 3; i < e.pts.length; i += 3) {
      if (e.pts[i - 1] > ELEVATED_FROM || e.pts[i + 2] > ELEVATED_FROM) continue;
      const x0 = e.pts[i - 3];
      const y0 = e.pts[i - 2];
      const x1 = e.pts[i];
      const y1 = e.pts[i + 1];
      const id = streetList.length;
      streetList.push({ x0, y0, x1, y1, half, name: e.name });
      for (let gx = Math.floor(Math.min(x0, x1) / CELL) - 1; gx <= Math.floor(Math.max(x0, x1) / CELL) + 1; gx += 1) {
        for (let gy = Math.floor(Math.min(y0, y1) / CELL) - 1; gy <= Math.floor(Math.max(y0, y1) / CELL) + 1; gy += 1) {
          const k = `${gx},${gy}`;
          const arr = streetGrid.get(k) ?? (streetGrid.set(k, []), streetGrid.get(k)!);
          arr.push(id);
        }
      }
    }
  }

  // Fast AABB + polygon test for mapped surface parking lots so office/hotel people & benches
  // never spawn inside parked cars.
  interface ParkingBox { minX: number; maxX: number; minY: number; maxY: number; outer: readonly number[]; }
  const parkingBoxes: ParkingBox[] = [];
  for (const area of layout.land.surfaces) {
    if (area.kind !== 'parking') continue;
    const outer = area.poly.outer;
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (let i = 0; i < outer.length; i += 2) {
      if (outer[i] < minX) minX = outer[i];
      if (outer[i] > maxX) maxX = outer[i];
      if (outer[i + 1] < minY) minY = outer[i + 1];
      if (outer[i + 1] > maxY) maxY = outer[i + 1];
    }
    parkingBoxes.push({ minX, maxX, minY, maxY, outer });
  }
  const inParking = (px: number, py: number): boolean => {
    for (const p of parkingBoxes) {
      if (px < p.minX - 0.5 || px > p.maxX + 0.5 || py < p.minY - 0.5 || py > p.maxY + 0.5) continue;
      let inside = false;
      const r = p.outer;
      for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) {
        const ax = r[j], ay = r[j + 1], bx = r[i], by = r[i + 1];
        if (by > py !== ay > py && px < ((ax - bx) * (py - by)) / (ay - by) + bx) inside = !inside;
      }
      if (inside) return true;
    }
    return false;
  };

  // Keep cargo/hangar dock props strictly clear of active runways and taxiways.
  const airfieldSegs: [number, number, number, number][] = [];
  for (const e of layout.airfield.edges) {
    for (let i = 2; i < e.pts.length; i += 2) {
      airfieldSegs.push([e.pts[i - 2], e.pts[i - 1], e.pts[i], e.pts[i + 1]]);
    }
  }
  const clearOfAirfield = (px: number, py: number, margin: number): boolean => {
    for (const [x0, y0, x1, y1] of airfieldSegs) {
      if (px < Math.min(x0, x1) - margin || px > Math.max(x0, x1) + margin || py < Math.min(y0, y1) - margin || py > Math.max(y0, y1) + margin) {
        continue;
      }
      const dx = x1 - x0;
      const dy = y1 - y0;
      const l2 = dx * dx + dy * dy || 1;
      const t = Math.max(0, Math.min(1, ((px - x0) * dx + (py - y0) * dy) / l2));
      if (Math.hypot(px - (x0 + dx * t), py - (y0 + dy * t)) < margin) return false;
    }
    return true;
  };

  const nearestStreet = (px: number, py: number): { dist: number; cx: number; cy: number; name?: string } => {
    const cx = Math.floor(px / CELL);
    const cy = Math.floor(py / CELL);
    let bestD = Infinity;
    let bestX = px;
    let bestY = py;
    let bestName: string | undefined;
    for (let gx = cx - 1; gx <= cx + 1; gx += 1) {
      for (let gy = cy - 1; gy <= cy + 1; gy += 1) {
        const list = streetGrid.get(`${gx},${gy}`);
        if (!list) continue;
        for (const id of list) {
          const s = streetList[id];
          const dx = s.x1 - s.x0;
          const dy = s.y1 - s.y0;
          const l2 = dx * dx + dy * dy || 1;
          const t = Math.max(0, Math.min(1, ((px - s.x0) * dx + (py - s.y0) * dy) / l2));
          const sx = s.x0 + dx * t;
          const sy = s.y0 + dy * t;
          const d = Math.hypot(px - sx, py - sy) - s.half;
          if (d < bestD) {
            bestD = d;
            bestX = sx;
            bestY = sy;
            bestName = s.name;
          }
        }
      }
    }
    return { dist: bestD, cx: bestX, cy: bestY, name: bestName };
  };

  const stats = { cafes: 0, shops: 0, offices: 0, hotels: 0, workplaces: 0, seats: 0 };

  for (const b of buildings) {
    if (b.minHeight && b.minHeight > 0.5) continue;
    if (b.kind !== 'generic' && b.kind !== 'office' && b.kind !== 'hotel' && b.kind !== 'cargo' && b.kind !== 'industrial' && b.kind !== 'hangar') {
      continue;
    }
    const outer = b.poly.outer;
    const n = outer.length / 2;
    if (n < 3 || b.height < 3.4) continue;
    const ccw = signedArea(outer) > 0;
    const isWorkplace = b.kind === 'cargo' || b.kind === 'industrial' || b.kind === 'hangar';

    // Pick the best street-facing (or dock-facing) unobstructed facade edge of length >= 6.5 m.
    let bestEdge: {
      mx: number;
      my: number;
      tx: number;
      ty: number;
      nx: number;
      ny: number;
      len: number;
      streetDist: number;
      streetName?: string;
    } | null = null;
    let bestScore = Infinity;

    for (let i = 0; i < n; i += 1) {
      const j = (i + 1) % n;
      const x0 = outer[i * 2];
      const y0 = outer[i * 2 + 1];
      const x1 = outer[j * 2];
      const y1 = outer[j * 2 + 1];
      const len = Math.hypot(x1 - x0, y1 - y0);
      if (len < 6.5) continue;
      const tx = (x1 - x0) / len;
      const ty = (y1 - y0) / len;
      // Outward normal: for CCW outer ring, right-hand normal (ty, -tx) points outside.
      const nx = ccw ? ty : -ty;
      const ny = ccw ? -tx : tx;
      const mx = (x0 + x1) * 0.5;
      const my = (y0 + y1) * 0.5;

      // Probe 1.8 m out from the facade to verify space clears roads and neighbouring buildings.
      const px = mx + nx * 1.8;
      const py = my + ny * 1.8;
      if (!yardPlan.clearOfRoads(px, py, 0.45) || !yardPlan.clearOfBuildings(px, py, 0.35, -1)) continue;
      if (isWorkplace && !clearOfAirfield(px, py, 24)) continue;

      const st = nearestStreet(mx, my);
      if (!isWorkplace && st.dist > 34) continue;
      // Prefer edges whose outward normal faces toward the nearest street.
      const toSx = st.cx - mx;
      const toSy = st.cy - my;
      const toSL = Math.hypot(toSx, toSy) || 1;
      const align = (toSx * nx + toSy * ny) / toSL;
      if (!isWorkplace && align < 0.25) continue;
      const score = isWorkplace ? -len * 0.15 + Math.min(40, st.dist) : st.dist - align * 8 - Math.min(20, len) * 0.15;
      if (score < bestScore) {
        bestScore = score;
        bestEdge = { mx, my, tx, ty, nx, ny, len, streetDist: st.dist, streetName: st.name };
      }
    }

    if (!bestEdge) continue;
    const { mx, my, tx, ty, nx, ny, len, streetName } = bestEdge;
    const h = hash2(mx, my);
    const venueId = venues.length;
    const outAng = Math.atan2(ny, nx);
    const inAng = Math.atan2(-ny, -nx);

    // Verify if we have room 3.2 m out for an outdoor patio/terrace.
    const checkClear = (t: number, nDist: number, rad: number): boolean => {
      const px = mx + tx * t + nx * nDist;
      const py = my + ty * t + ny * nDist;
      if (!yardPlan.clearOfRoads(px, py, rad) || !yardPlan.clearOfBuildings(px, py, Math.min(rad, 0.3), -1)) return false;
      if (isWorkplace && !clearOfAirfield(px, py, 22)) return false;
      return true;
    };

    const seats: SeatSpot[] = [];
    const spots: SeatSpot[] = [];
    const serverSpots: SeatSpot[] = [];
    const doorT = Math.max(-len * 0.32, Math.min(len * 0.32, (frac(h * 17.3) - 0.5) * len * 0.4));
    const door = { x: mx + tx * doorT + nx * 0.55, y: my + ty * doorT + ny * 0.55 };
    const approachDist = Math.min(Math.max(2.6, bestEdge.streetDist + 0.4), 5.5);
    const straightApp = { x: mx + tx * doorT + nx * approachDist, y: my + ty * doorT + ny * approachDist };
    // If straight out from the facade enters a parking lot, walk along the building apron sidewalk instead.
    const sideDir = doorT <= 0 ? 1 : -1;
    const sideT = Math.max(-len * 0.44, Math.min(len * 0.44, doorT + sideDir * Math.min(4.2, len * 0.32)));
    const sideApp = { x: mx + tx * sideT + nx * 1.15, y: my + ty * sideT + ny * 1.15 };
    const approach = inParking(straightApp.x, straightApp.y) ? sideApp : straightApp;

    if (isWorkplace) {
      // Cargo / industrial / hangar dock bays: concrete loading pad + freight pallets + active workers.
      const bayCount = Math.min(4, Math.max(2, Math.floor((len - 3) / 7)));
      const span = (bayCount - 1) * 5.8;
      let placedPallet = false;
      for (let k = 0; k < bayCount; k += 1) {
        const bt = -span * 0.5 + k * 5.8;
        if (checkClear(bt, 1.05, 0.65)) {
          addFreightPallet(furniture, mx, my, tx, ty, nx, ny, bt, 1.05, h * (11.3 + k * 7.1));
          placedPallet = true;
        }
        if (checkClear(bt + 1.1, 2.05, 0.55)) {
          spots.push({
            x: mx + tx * (bt + 1.1) + nx * 2.05,
            y: my + ty * (bt + 1.1) + ny * 2.05,
            h: 0,
            facing: inAng,
          });
        }
      }
      if (!spots.length) continue;
      if (placedPallet) {
        orientedQuad(decks, mx, my, tx, ty, nx, ny, -span * 0.5 - 1.8, span * 0.5 + 1.8, 0.04, 3.1, rgb(0xb8b7b0));
      }
      stats.workplaces += 1;
      venues.push({
        id: venueId,
        kind: 'workplace',
        name: b.name || pick(b.kind === 'hangar' ? HANGAR_NAMES : WORKPLACE_NAMES, h * 31.1),
        streetName,
        buildingKind: b.kind,
        x: mx,
        y: my,
        nx,
        ny,
        door,
        approach,
        seats,
        spots,
        serverSpots,
      });
      continue;
    }

    const canPatio = len >= 9.2 && checkClear(0, 2.8, 0.7) && checkClear(-2.6, 2.6, 0.6) && checkClear(2.6, 2.6, 0.6);
    const isCafe =
      canPatio &&
      ((b.kind === 'generic' && frac(h * 19.7) < 0.44) || (b.kind === 'hotel' && frac(h * 23.3) < 0.38));

    if (isCafe) {
      const patioHalf = Math.min(len * 0.42, 6.2);
      const patioDepth = 3.1;
      const tableCount = patioHalf >= 4.9 ? 3 : 2;
      const tStep = (patioHalf * 1.45) / tableCount;
      const tStart = -((tableCount - 1) * tStep) * 0.5;
      const baseAng = Math.atan2(ty, tx);

      // Pre-validate tables and chair clearances BEFORE drawing patio deck/awning so we never
      // leave an empty deck or double-draw a storefront awning on fallback.
      interface PlannedTable { tt: number; ux: number; uy: number; chairs: { cx: number; cy: number; face: number }[]; }
      const plannedTables: PlannedTable[] = [];
      for (let k = 0; k < tableCount; k += 1) {
        const tt = tStart + k * tStep;
        if (!checkClear(tt, 1.85, 0.95)) continue;
        const ux = mx + tx * tt + nx * 1.85;
        const uy = my + ty * tt + ny * 1.85;
        const chairs: { cx: number; cy: number; face: number }[] = [];
        for (const offA of [0, Math.PI]) {
          const ang = baseAng + offA;
          const cx = ux + Math.cos(ang) * 0.86;
          const cy = uy + Math.sin(ang) * 0.86;
          if (yardPlan.clearOfRoads(cx, cy, 0.35) && yardPlan.clearOfBuildings(cx, cy, 0.25, -1)) {
            chairs.push({ cx, cy, face: ang + Math.PI });
          }
        }
        if (chairs.length >= 2) plannedTables.push({ tt, ux, uy, chairs });
      }

      if (plannedTables.length >= 1) {
        const awningCol = pick(AWNING_COLOURS, h * 29.3);
        orientedQuad(decks, mx, my, tx, ty, nx, ny, -patioHalf, patioHalf, 0.04, patioDepth, pick(PATIO_DECK_COLOURS, h * 37.1));
        addAwning(furniture, glowBuilder, mx, my, tx, ty, nx, ny, -patioHalf + 0.4, patioHalf - 0.4, 1.15, 2.82, 3.3, awningCol);

        // Low cedar/iron planter barrier boxes framing both ends of the sidewalk cafe patio.
        for (const endT of [-patioHalf + 0.32, patioHalf - 0.32]) {
          orientedBox(furniture, mx, my, tx, ty, nx, ny, endT - 0.28, endT + 0.28, 0.35, patioDepth - 0.15, 0, 0.56, rgb(0x52463c), rgb(0x463a30));
          orientedBox(furniture, mx, my, tx, ty, nx, ny, endT - 0.2, endT + 0.2, 0.45, patioDepth - 0.25, 0.56, 0.88, rgb(0x366430), rgb(0x447539));
        }

        const umbCol = pick(UMBRELLA_COLOURS, h * 43.9);
        const lanternWarm = rgb(0xffd78a);
        for (const tbl of plannedTables) {
          addPatioUmbrella(furniture, tbl.ux, tbl.uy, 0, umbCol);
          // Warm glowing tabletop bistro candle-lantern right on the table surface (0.74..0.92 m).
          orientedBox(glowBuilder, tbl.ux, tbl.uy, tx, ty, nx, ny, 0.14, 0.26, -0.06, 0.06, 0.74, 0.92, lanternWarm, lanternWarm);
          if (checkClear(tbl.tt, 0.9, 0.32)) {
            serverSpots.push({
              x: mx + tx * tbl.tt + nx * 0.9,
              y: my + ty * tbl.tt + ny * 0.9,
              h: 0,
              facing: outAng,
            });
          }
          for (const ch of tbl.chairs) {
            addPatioChair(furniture, ch.cx, ch.cy, 0, ch.face, rgb(0x3a3a3d), rgb(0x885c3e));
            seats.push({ x: ch.cx, y: ch.cy, h: 0, facing: ch.face });
          }
        }

        const appN = checkClear(0, patioDepth + 0.75, 0.3) ? patioDepth + 0.75 : patioDepth + 0.15;
        stats.cafes += 1;
        stats.seats += seats.length;
        venues.push({
          id: venueId,
          kind: 'cafe',
          name: b.name || pick(CAFE_NAMES, h * 53.1),
          streetName,
          buildingKind: b.kind,
          x: mx,
          y: my,
          nx,
          ny,
          door: { x: mx + tx * (-patioHalf + 0.9) + nx * 0.55, y: my + ty * (-patioHalf + 0.9) + ny * 0.55 },
          approach: { x: mx + nx * appN, y: my + ny * appN },
          seats,
          spots,
          serverSpots,
        });
        continue;
      }
    }

    if (b.kind === 'hotel' || b.kind === 'office') {
      // Sleek architectural lobby canopy + outdoor plaza benches for resting office workers & hotel guests.
      const canopyCol = b.kind === 'hotel' ? rgb(0x3b4856) : rgb(0x4a525a);
      const canopyHalf = Math.min(len * 0.26, 2.8);
      orientedBox(furniture, mx, my, tx, ty, nx, ny, doorT - canopyHalf, doorT + canopyHalf, 0.02, 1.45, 3.05, 3.28, canopyCol, shade(canopyCol, 1.08));
      for (const colT of [doorT - canopyHalf + 0.16, doorT + canopyHalf - 0.16]) {
        orientedBox(furniture, mx, my, tx, ty, nx, ny, colT - 0.08, colT + 0.08, 1.24, 1.4, 0, 3.05, rgb(0x6c7278));
      }
      // 1-2 plaza benches beside the entrance where space permits (strictly outside parking stalls).
      for (const side of [-1, 1] as const) {
        const bt = doorT + side * (canopyHalf + 1.45);
        const bx = mx + tx * bt + nx * 0.88;
        const by = my + ty * bt + ny * 0.88;
        if (Math.abs(bt) + 1.0 < len * 0.48 && checkClear(bt, 1.15, 0.55) && !inParking(bx, by)) {
          addPlazaBench(furniture, mx, my, tx, ty, nx, ny, bt, 0.88, seats);
        }
      }
      const spotX = mx + tx * (doorT + 1.1) + nx * 1.45;
      const spotY = my + ty * (doorT + 1.1) + ny * 1.45;
      if (checkClear(doorT + 1.1, 1.45, 0.4) && !inParking(spotX, spotY)) {
        spots.push({ x: spotX, y: spotY, h: 0, facing: outAng });
      }
      if (b.kind === 'hotel') stats.hotels += 1;
      else stats.offices += 1;
      stats.seats += seats.length;
      venues.push({
        id: venueId,
        kind: b.kind === 'hotel' ? 'hotel' : 'office',
        name: b.name || pick(b.kind === 'hotel' ? HOTEL_NAMES : OFFICE_NAMES, h * 61.3),
        streetName,
        x: mx,
        y: my,
        nx,
        ny,
        door,
        approach,
        seats,
        spots,
        serverSpots,
      });
      continue;
    }

    // Retail storefront: crisp shop awning + glazed window-shopping spots + active entrance.
    const shopHalf = Math.min(len * 0.3, 2.6);
    addAwning(furniture, null, mx, my, tx, ty, nx, ny, doorT - shopHalf, doorT + shopHalf, 0.95, 2.85, 3.28, pick(AWNING_COLOURS, h * 71.9));
    for (const off of [-shopHalf * 0.65, shopHalf * 0.65]) {
      if (checkClear(doorT + off, 1.15, 0.45)) {
        spots.push({
          x: mx + tx * (doorT + off) + nx * 1.15,
          y: my + ty * (doorT + off) + ny * 1.15,
          h: 0,
          facing: inAng,
        });
      }
    }
    stats.shops += 1;
    venues.push({
      id: venueId,
      kind: 'shop',
      name: b.name || pick(SHOP_NAMES, h * 79.1),
      streetName,
      x: mx,
      y: my,
      nx,
      ny,
      door,
      approach,
      seats,
      spots,
      serverSpots,
    });
  }

  return { decks, furniture, glowBuilder, venues, stats };
}

export function drawCityVenues(data: ReturnType<typeof venueMeshes>): CityVenuesBuilt {
  const { decks, furniture, glowBuilder, venues, stats } = data;
  const group = new THREE.Group();
  group.name = 'city-venues';
  const glows: NightGlow[] = [];
  if (decks.vertexCount) {
    group.add(decalMesh(decks, ORDER.surface + 0.75, ofTheGround(decalMaterial({ map: yardPavingTexture() })), 'city-venue-decks'));
  }
  if (furniture.vertexCount) {
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, metalness: 0.04 });
    group.add(solidMesh(furniture, mat, 'city-venue-furniture', false));
  }
  if (glowBuilder.vertexCount) {
    const glowMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      emissive: 0xffd28a,
      emissiveIntensity: 0,
      roughness: 0.6,
      metalness: 0,
    });
    group.add(solidMesh(glowBuilder, glowMat, 'city-venue-glow', false));
    glows.push({ material: glowMat, strength: 2.2 });
  }

  return { group, glows, venues, stats };
}
