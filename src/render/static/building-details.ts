// Architectural detailing for mapped polygon buildings around SFO: commercial/hotel rooftop
// mechanical penthouses and HVAC units, cargo/industrial loading dock bays and accent fascia,
// hangar bay doors and vaulted/monitored roofs, conical fuel tank domes, and polygon-box fitting.

import { closestOnSegment, pointInRing, ringArea, type Vec2 } from '../../shared/geo.ts';
import type { Building, Flat, PolygonData } from '../../shared/layout.ts';
import { MeshBuilder, box, mix, rgb, shade, wallPolygon, type RGB } from '../builder.ts';

export interface OrientedBox {
  cx: number;
  cy: number;
  hl: number;
  hw: number;
  rot: number;
  area: number;
  rectangularity: number;
}

const HVAC_METAL = rgb(0xaeb3b8);
const HVAC_DARK = rgb(0x52575e);
const PENTHOUSE_WALL = rgb(0x989ca0);
const SKYLIGHT_GLASS = rgb(0x5e7688);
const DOCK_DOOR = rgb(0xd4d7da);
const DOCK_SEAL = rgb(0x2d3035);
const HANGAR_DOOR = rgb(0x525c68);
const HANGAR_TRACK = rgb(0x363b42);
const COPING_METAL = rgb(0x7c8085);

const CARGO_ACCENTS: RGB[] = [0x3b5878, 0x4b5c69, 0x7b4e42, 0x3f615d, 0x565c64].map(rgb);

function frac(v: number): number {
  return v - Math.floor(v);
}

/** Decode a flat coordinate array into Vec2 points. */
export function ringVecs(flat: Flat): Vec2[] {
  const out: Vec2[] = [];
  for (let i = 0; i < flat.length; i += 2) out.push([flat[i], flat[i + 1]]);
  return out;
}

/** Smallest oriented bounding rectangle of a polygon ring, plus its fill ratio (rectangularity). */
export function fitOrientedBox(flat: Flat): OrientedBox {
  const ring = ringVecs(flat);
  const polyArea = Math.abs(ringArea(ring));
  let best = { cx: 0, cy: 0, hl: 0, hw: 0, rot: 0, boxArea: Infinity };
  for (let i = 0; i < ring.length; i += 1) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (len < 0.4) continue;
    const ux = (b[0] - a[0]) / len;
    const uy = (b[1] - a[1]) / len;
    let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity;
    for (const p of ring) {
      const u = p[0] * ux + p[1] * uy;
      const v = -p[0] * uy + p[1] * ux;
      if (u < minU) minU = u;
      if (u > maxU) maxU = u;
      if (v < minV) minV = v;
      if (v > maxV) maxV = v;
    }
    const boxArea = (maxU - minU) * (maxV - minV);
    if (boxArea < best.boxArea) {
      const mu = (minU + maxU) / 2;
      const mv = (minV + maxV) / 2;
      best = {
        cx: mu * ux - mv * uy,
        cy: mu * uy + mv * ux,
        hl: (maxU - minU) / 2,
        hw: (maxV - minV) / 2,
        rot: Math.atan2(uy, ux),
        boxArea,
      };
    }
  }
  if (!Number.isFinite(best.boxArea) || best.boxArea <= 0) {
    return { cx: 0, cy: 0, hl: 0, hw: 0, rot: 0, area: 0, rectangularity: 0 };
  }
  // Normalise so hl >= hw (rot runs along the longer axis).
  if (best.hw > best.hl) {
    return {
      cx: best.cx,
      cy: best.cy,
      hl: best.hw,
      hw: best.hl,
      rot: best.rot + Math.PI / 2,
      area: polyArea,
      rectangularity: Math.min(1, polyArea / best.boxArea),
    };
  }
  return {
    cx: best.cx,
    cy: best.cy,
    hl: best.hl,
    hw: best.hw,
    rot: best.rot,
    area: polyArea,
    rectangularity: Math.min(1, polyArea / best.boxArea),
  };
}

function minEdgeDistance(p: Vec2, ring: readonly Vec2[]): number {
  let best = Infinity;
  for (let i = 0; i < ring.length; i += 1) {
    const d = closestOnSegment(p, ring[i], ring[(i + 1) % ring.length]).distance;
    if (d < best) best = d;
  }
  return best;
}

/** True iff an oriented box sits strictly inside `outer`, outside every hole, with edge clearance >= `margin`. */
export function boxFitsInPolygon(
  cx: number,
  cy: number,
  hl: number,
  hw: number,
  rot: number,
  outer: readonly Vec2[],
  holes: readonly (readonly Vec2[])[],
  margin: number,
): boolean {
  const ux = Math.cos(rot), uy = Math.sin(rot);
  const nx = -uy, ny = ux;
  const pts: Vec2[] = [
    [cx, cy],
    [cx + ux * hl + nx * hw, cy + uy * hl + ny * hw],
    [cx - ux * hl + nx * hw, cy - uy * hl + ny * hw],
    [cx - ux * hl - nx * hw, cy - uy * hl - ny * hw],
    [cx + ux * hl - nx * hw, cy + uy * hl - ny * hw],
    [cx + ux * hl, cy + uy * hl],
    [cx - ux * hl, cy - uy * hl],
    [cx + nx * hw, cy + ny * hw],
    [cx - nx * hw, cy - ny * hw],
  ];
  for (const p of pts) {
    if (!pointInRing(p[0], p[1], outer)) return false;
    if (minEdgeDistance(p, outer) < margin) return false;
    for (const hole of holes) {
      if (pointInRing(p[0], p[1], hole)) return false;
      if (minEdgeDistance(p, hole) < margin) return false;
    }
  }
  return true;
}

/** Add rooftop mechanical penthouses, HVAC units, and skylights strictly inside a flat-roofed building polygon. */
export function addRooftopEquipment(
  trim: MeshBuilder,
  b: Building,
  ob: OrientedBox,
  h: number,
  wallColor: RGB,
): void {
  if (b.minHeight || ob.area < 140) return;
  const outer = ringVecs(b.poly.outer);
  const holes = (b.poly.holes ?? []).map(ringVecs);
  const ux = Math.cos(ob.rot), uy = Math.sin(ob.rot);
  const nx = -uy, ny = ux;
  const at = (u: number, v: number): [number, number] => [ob.cx + ux * u + nx * v, ob.cy + uy * u + ny * v];
  const roofH = b.height;

  // Taller hotels, offices, and large buildings get a central elevator/mechanical penthouse.
  if (b.kind === 'hotel' || b.kind === 'office' || (b.kind === 'generic' && b.height >= 10) || (b.kind === 'house' && ob.area >= 450)) {
    const pHL = Math.min(5.2, Math.max(2.2, ob.hl * 0.24));
    const pHW = Math.min(3.8, Math.max(1.8, ob.hw * 0.24));
    const pH = b.height >= 16 ? 3.1 : 2.2;
    const candidates: [number, number][] = [
      [ob.hl * (frac(h * 7.3) - 0.5) * 0.3, ob.hw * (frac(h * 11.7) - 0.5) * 0.3],
      [0, 0],
      [ob.hl * 0.28, 0],
      [-ob.hl * 0.28, 0],
    ];
    for (const [cu, cv] of candidates) {
      const [px, py] = at(cu, cv);
      if (!boxFitsInPolygon(px, py, pHL, pHW, ob.rot, outer, holes, 1.8)) continue;
      const pWall = mix(wallColor, PENTHOUSE_WALL, 0.55);
      box(trim, px, py, roofH, roofH + pH, pHL, pHW, ob.rot, pWall, shade(pWall, 0.88));
      // Coping rim & louver vent strip on penthouse.
      box(trim, px, py, roofH + pH, roofH + pH + 0.18, pHL + 0.08, pHW + 0.08, ob.rot, COPING_METAL, COPING_METAL);
      box(trim, px, py, roofH + pH * 0.45, roofH + pH * 0.78, pHL + 0.05, pHW * 0.72, ob.rot, HVAC_DARK, HVAC_DARK);
      break;
    }
  }

  // Rooftop HVAC RTU units (2 to 6 units depending on building area) strictly inside the roof.
  const unitCount = Math.min(6, Math.max(1, Math.floor(ob.area / 420)));
  let placed = 0;
  const slots: [number, number][] = [
    [-ob.hl * 0.42, -ob.hw * 0.32],
    [ob.hl * 0.42, ob.hw * 0.32],
    [-ob.hl * 0.42, ob.hw * 0.32],
    [ob.hl * 0.42, -ob.hw * 0.32],
    [0, -ob.hw * 0.42],
    [0, ob.hw * 0.42],
  ];
  for (let i = 0; i < slots.length && placed < unitCount; i += 1) {
    const idx = (i + Math.floor(frac(h * 19.1) * slots.length)) % slots.length;
    const [su, sv] = slots[idx];
    const [uxPos, uyPos] = at(su, sv);
    const rtuHL = 1.15 + frac(h * (13 + i * 3)) * 0.55;
    const rtuHW = 0.85 + frac(h * (17 + i * 5)) * 0.35;
    const rtuH = 0.95 + frac(h * (23 + i * 7)) * 0.55;
    if (!boxFitsInPolygon(uxPos, uyPos, rtuHL, rtuHW, ob.rot, outer, holes, 1.5)) continue;
    box(trim, uxPos, uyPos, roofH, roofH + rtuH, rtuHL, rtuHW, ob.rot, HVAC_METAL, shade(HVAC_METAL, 0.92));
    // Dark fan grille inset on top.
    box(trim, uxPos, uyPos, roofH + rtuH, roofH + rtuH + 0.08, rtuHL * 0.65, rtuHW * 0.65, ob.rot, HVAC_DARK, HVAC_DARK);
    placed += 1;
  }

  // Cargo & industrial warehouses also get linear roof skylights when large enough.
  if ((b.kind === 'cargo' || b.kind === 'industrial') && ob.area >= 900) {
    const rows = ob.hw >= 14 ? [-ob.hw * 0.34, ob.hw * 0.34] : [0];
    const cols = ob.hl >= 22 ? [-ob.hl * 0.45, 0, ob.hl * 0.45] : [-ob.hl * 0.3, ob.hl * 0.3];
    for (const sv of rows) {
      for (const su of cols) {
        const [sx, sy] = at(su, sv);
        const skHL = Math.min(3.2, ob.hl * 0.14);
        const skHW = Math.min(1.4, ob.hw * 0.12);
        if (!boxFitsInPolygon(sx, sy, skHL, skHW, ob.rot, outer, holes, 2.0)) continue;
        box(trim, sx, sy, roofH, roofH + 0.24, skHL, skHW, ob.rot, COPING_METAL, SKYLIGHT_GLASS);
      }
    }
  }
}

/** Add flush-mounted loading dock bay doors & bumpers along long straight walls of cargo/industrial warehouses. */
export function addLoadingDocks(trim: MeshBuilder, b: Building, h: number): void {
  if (b.minHeight || b.height < 5.5) return;
  const ring = ringVecs(b.poly.outer);
  if (ring.length < 3) return;
  const ccw = ringArea(ring) > 0;
  // Pick up to the 2 longest straight edges >= 18 m for loading dock bays.
  const edges: { i: number; len: number; ax: number; ay: number; bx: number; by: number }[] = [];
  for (let i = 0; i < ring.length; i += 1) {
    const a = ring[i];
    const next = ring[(i + 1) % ring.length];
    const len = Math.hypot(next[0] - a[0], next[1] - a[1]);
    if (len >= 18) edges.push({ i, len, ax: a[0], ay: a[1], bx: next[0], by: next[1] });
  }
  edges.sort((p, q) => q.len - p.len);
  const maxEdges = b.kind === 'cargo' ? 2 : 1;
  const accent = CARGO_ACCENTS[Math.floor(frac(h * 13.3) * CARGO_ACCENTS.length)];

  for (let e = 0; e < Math.min(maxEdges, edges.length); e += 1) {
    const edge = edges[e];
    const ux = (edge.bx - edge.ax) / edge.len;
    const uy = (edge.by - edge.ay) / edge.len;
    // Outward normal: right of CCW edge, left of CW edge.
    const nx = ccw ? uy : -uy;
    const ny = ccw ? -ux : ux;
    const rot = Math.atan2(uy, ux);
    const margin = 4.5;
    const span = edge.len - margin * 2;
    const spacing = 5.4;
    const bays = Math.min(12, Math.floor(span / spacing));
    if (bays < 2) continue;
    const start = (edge.len - (bays - 1) * spacing) / 2;
    const dockBottom = 1.05;
    const dockTop = Math.min(b.height - 1.2, 4.15);
    // Continuous thin protective steel header strip over the dock row (proud by only 14 cm).
    const midX = (edge.ax + edge.bx) / 2 + nx * 0.08;
    const midY = (edge.ay + edge.by) / 2 + ny * 0.08;
    const stripHL = ((bays - 1) * spacing) / 2 + 1.9;
    box(trim, midX, midY, dockTop + 0.06, dockTop + 0.42, stripHL, 0.1, rot, accent, shade(accent, 0.85));

    for (let k = 0; k < bays; k += 1) {
      const d = start + k * spacing;
      const dx = edge.ax + ux * d;
      const dy = edge.ay + uy * d;
      // Dark dock seal surround + roll-up white/silver sectional door proud by 6-9 cm.
      box(trim, dx + nx * 0.04, dy + ny * 0.04, dockBottom - 0.05, dockTop + 0.05, 1.55, 0.05, rot, DOCK_SEAL, DOCK_SEAL);
      box(trim, dx + nx * 0.06, dy + ny * 0.06, dockBottom + 0.04, dockTop - 0.04, 1.32, 0.04, rot, DOCK_DOOR, DOCK_DOOR);
      // Concrete dock bumper below door.
      box(trim, dx + nx * 0.06, dy + ny * 0.06, 0, dockBottom, 1.45, 0.08, rot, rgb(0x7c7f82), rgb(0x7c7f82));
    }
  }
}

/** Add giant sliding hangar bay doors and a curved barrel-vault or stepped truss roof to aircraft hangars. */
export function addHangarDetails(
  trim: MeshBuilder,
  roofs: MeshBuilder,
  b: Building,
  ob: OrientedBox,
  roofColor: RGB,
): void {
  const ring = ringVecs(b.poly.outer);
  if (ring.length < 3) return;
  const ccw = ringArea(ring) > 0;

  // Giant sliding hangar bay doors along the longest straight edge.
  let bestEdge = { len: 0, ax: 0, ay: 0, bx: 0, by: 0 };
  for (let i = 0; i < ring.length; i += 1) {
    const a = ring[i];
    const next = ring[(i + 1) % ring.length];
    const len = Math.hypot(next[0] - a[0], next[1] - a[1]);
    if (len > bestEdge.len) bestEdge = { len, ax: a[0], ay: a[1], bx: next[0], by: next[1] };
  }
  if (bestEdge.len >= 20) {
    const ux = (bestEdge.bx - bestEdge.ax) / bestEdge.len;
    const uy = (bestEdge.by - bestEdge.ay) / bestEdge.len;
    const nx = ccw ? uy : -uy;
    const ny = ccw ? -ux : ux;
    const rot = Math.atan2(uy, ux);
    const doorSpan = bestEdge.len * 0.78;
    const doorH = Math.min(b.height * 0.72, 22);
    const mx = (bestEdge.ax + bestEdge.bx) / 2;
    const my = (bestEdge.ay + bestEdge.by) / 2;
    // Heavy overhead door track girder.
    box(trim, mx + nx * 0.14, my + ny * 0.14, doorH, doorH + 0.9, doorSpan / 2 + 1.2, 0.18, rot, HANGAR_TRACK, HANGAR_TRACK);
    // Segmented sliding steel door leaves with vertical joints.
    const leaves = Math.max(4, Math.min(8, Math.round(doorSpan / 10)));
    const leafW = doorSpan / leaves;
    for (let k = 0; k < leaves; k += 1) {
      const offset = -doorSpan / 2 + (k + 0.5) * leafW;
      const lx = mx + ux * offset + nx * 0.08;
      const ly = my + uy * offset + ny * 0.08;
      const leafShade = k % 2 === 0 ? HANGAR_DOOR : shade(HANGAR_DOOR, 0.93);
      box(trim, lx, ly, 0, doorH, leafW * 0.48, 0.08, rot, leafShade, leafShade);
    }
  }

  // Shallow arched barrel-vault / pitched truss roof over the hangar footprint.
  const outer = ring;
  const holes = (b.poly.holes ?? []).map(ringVecs);
  const vaultHL = ob.hl * 0.92;
  const vaultHW = ob.hw * 0.88;
  const rise = Math.min(5.5, Math.max(2.0, ob.hw * 0.14));
  if (ob.rectangularity >= 0.84 && boxFitsInPolygon(ob.cx, ob.cy, vaultHL, vaultHW, ob.rot, outer, holes, 0.2)) {
    const ux = Math.cos(ob.rot), uy = Math.sin(ob.rot);
    const nx = -uy, ny = ux;
    const segs = 6;
    const base = b.height;
    for (let s = 0; s < segs; s += 1) {
      const t0 = s / segs;
      const t1 = (s + 1) / segs;
      const v0 = -vaultHW + t0 * 2 * vaultHW;
      const v1 = -vaultHW + t1 * 2 * vaultHW;
      const h0 = base + Math.sin(t0 * Math.PI) * rise;
      const h1 = base + Math.sin(t1 * Math.PI) * rise;
      const p00 = [ob.cx - ux * vaultHL + nx * v0, ob.cy - uy * vaultHL + ny * v0] as const;
      const p10 = [ob.cx + ux * vaultHL + nx * v0, ob.cy + uy * vaultHL + ny * v0] as const;
      const p11 = [ob.cx + ux * vaultHL + nx * v1, ob.cy + uy * vaultHL + ny * v1] as const;
      const p01 = [ob.cx - ux * vaultHL + nx * v1, ob.cy - uy * vaultHL + ny * v1] as const;
      const dv = v1 - v0, dh = h1 - h0;
      const slopeLen = Math.hypot(dv, dh);
      const rnx = (-dh / slopeLen) * nx;
      const rny = (-dh / slopeLen) * ny;
      const rnz = dv / slopeLen;
      const c = shade(roofColor, 0.96 + 0.06 * Math.sin(((t0 + t1) / 2) * Math.PI));
      const va = roofs.vertex(p00[0], p00[1], h0, rnx, rny, rnz, c, 0, t0 * vaultHW * 2);
      const vb = roofs.vertex(p10[0], p10[1], h0, rnx, rny, rnz, c, vaultHL * 2, t0 * vaultHW * 2);
      const vc = roofs.vertex(p11[0], p11[1], h1, rnx, rny, rnz, c, vaultHL * 2, t1 * vaultHW * 2);
      const vd = roofs.vertex(p01[0], p01[1], h1, rnx, rny, rnz, c, 0, t1 * vaultHW * 2);
      roofs.quad(va, vb, vc, vd);
      // End tympanum strips.
      for (const end of [-1, 1] as const) {
        const eu = end * vaultHL;
        const e0 = [ob.cx + ux * eu + nx * v0, ob.cy + uy * eu + ny * v0] as const;
        const e1 = [ob.cx + ux * eu + nx * v1, ob.cy + uy * eu + ny * v1] as const;
        const ea = trim.vertex(e0[0], e0[1], base, ux * end, uy * end, 0, shade(roofColor, 0.85));
        const eb = trim.vertex(e1[0], e1[1], base, ux * end, uy * end, 0, shade(roofColor, 0.85));
        const ec = trim.vertex(e1[0], e1[1], h1, ux * end, uy * end, 0, shade(roofColor, 0.85));
        const ed = trim.vertex(e0[0], e0[1], h0, ux * end, uy * end, 0, shade(roofColor, 0.85));
        if (end > 0) trim.quad(ea, eb, ec, ed);
        else trim.quad(eb, ea, ed, ec);
      }
    }
  } else {
    // Non-rectangular hangar (e.g. Superbay): stepped central roof monitor/truss bay inside footprint.
    const monHL = ob.hl * 0.56;
    const monHW = ob.hw * 0.34;
    if (boxFitsInPolygon(ob.cx, ob.cy, monHL, monHW, ob.rot, outer, holes, 1.5)) {
      box(trim, ob.cx, ob.cy, b.height, b.height + 2.4, monHL, monHW, ob.rot, shade(roofColor, 0.88), roofColor);
    }
  }
}

/** Add a conical domed roof, top rim ring, and central pressure vent stack to an aviation fuel storage tank. */
export function addTankDome(trim: MeshBuilder, roofs: MeshBuilder, poly: PolygonData, h: number, roofColor: RGB): void {
  const ring = ringVecs(poly.outer);
  if (ring.length < 3) return;
  let cx = 0, cy = 0;
  for (const p of ring) {
    cx += p[0];
    cy += p[1];
  }
  cx /= ring.length;
  cy /= ring.length;
  let avgR = 0;
  for (const p of ring) avgR += Math.hypot(p[0] - cx, p[1] - cy);
  avgR /= ring.length;
  const rise = Math.min(2.1, Math.max(0.65, avgR * 0.14));
  const peak = h + rise;
  const ccw = ringArea(ring) > 0;

  // Shallow conical dome panels meeting at apex.
  for (let i = 0; i < ring.length; i += 1) {
    const a = ccw ? ring[i] : ring[(i + 1) % ring.length];
    const bb = ccw ? ring[(i + 1) % ring.length] : ring[i];
    const mx = (a[0] + bb[0]) / 2 - cx;
    const my = (a[1] + bb[1]) / 2 - cy;
    const rLen = Math.max(0.1, Math.hypot(mx, my));
    const slope = Math.hypot(rLen, rise);
    const nx = (mx / rLen) * (rise / slope);
    const ny = (my / rLen) * (rise / slope);
    const nz = rLen / slope;
    const va = roofs.vertex(a[0], a[1], h, nx, ny, nz, roofColor, a[0], a[1]);
    const vb = roofs.vertex(bb[0], bb[1], h, nx, ny, nz, roofColor, bb[0], bb[1]);
    const vp = roofs.vertex(cx, cy, peak, nx, ny, nz, shade(roofColor, 1.03), cx, cy);
    roofs.tri(va, vb, vp);
  }
  // Rim safety handrail ring + central roof pressure vent stack.
  wallPolygon(trim, poly, h, h + 0.55, shade(roofColor, 0.85));
  box(trim, cx, cy, peak - 0.1, peak + 0.9, 0.55, 0.55, 0, COPING_METAL, HVAC_DARK);
}

/** Pick an architectural accent fascia band colour for cargo/industrial buildings. */
export function cargoAccentColor(h: number): RGB {
  return CARGO_ACCENTS[Math.floor(frac(h * 13.3) * CARGO_ACCENTS.length)];
}
