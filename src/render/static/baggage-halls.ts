// Static 3D hardware for SFO's Baggage Handling System (BHS) built from generalized Polyfork
// 3D-maker models (`roller-conveyor-run-738ae2`, `x-ray-baggage-conveyor-b3d1cc`,
// `walk-through-security-arch-5c2a43`, `computer-bench-run-lit-87d9cf`, `packing-bench-302f02`,
// `office-desk-021eb3`, `desk-monitor-32cfce`, `shipping-label-printer-ba8a6a`,
// `carton-flow-rack-da4815`, `rack-end-guard-98aff9`, `overhead-wayfinding-sign-64d4e8`,
// `dock-bumper-94978d`, `dock-traffic-light-7ccd77`):
// - Departures cutaway: smooth Polyfork rear check-in collector conveyors & upper glass chute mouths.
// - Arrivals cutaway: short inbound feeder belt stub inside each claimFeed hood.
// - Baggage cutaway: full road-cutout concrete basement/apron slabs under all SFO terminal buildings,
//   enclosed mezzanine transfer bridge decks over International Terminal access roads, all five
//   apron-level SFO BHS halls (T1, T2, T3, Intl A, Intl G), smooth spline-bent Polyfork conveyors,
//   and all 27 gentle-slope inbound claim-intake docks & feeders.

import * as THREE from 'three';
import {
  buildPath3D,
  samplePath3DInto,
  type BaggageNetwork,
  type BhsHall,
  type Path3D,
  type Pt3,
  type SampledPose,
} from '../../shared/baggage-network.ts';
import type { Layout } from '../../shared/layout.ts';
import { pavingOf } from '../../shared/paving.ts';
import { MeshBuilder, box, rgb, type RGB } from '../builder.ts';
import { flatMaterial, propInstances, type Model, type Models } from '../models/library.ts';
import { solidMesh } from './common.ts';
import { addConveyorSupports, facingForAxis, sweepModelAlongPath } from './polyfork-path.ts';
import { fillClear } from './split-floor.ts';

export interface BaggageStatic {
  /** Rear check-in collector conveyors and top chute mouths (added to Departures cutaway). */
  departures: THREE.Group;
  /** Rear inbound feeder belts meeting public claim feed hoods (added to Arrivals cutaway). */
  arrivals: THREE.Group;
  /** Complete apron-level BHS halls, concrete terminal basement slabs, trunks & claim-intake conveyors (Baggage cutaway). */
  baggage: THREE.Group;
}

const BASEMENT_SLAB: RGB = rgb(0xa5acb2);
const HALL_SLAB_TOP: RGB = rgb(0x888f96);
const HALL_SLAB_SIDE: RGB = rgb(0x586068);
const MEZZ_DECK_TOP: RGB = rgb(0x9ea5ac);
const MEZZ_DECK_SIDE: RGB = rgb(0x6e767e);
const WALL_SIDE: RGB = rgb(0xc2c8ce);
const WALL_TOP: RGB = rgb(0xdbe0e4);
const BELT_DARK: RGB = rgb(0x282d33);
const FRAME_STEEL: RGB = rgb(0x5e6670);
const RAIL_STEEL: RGB = rgb(0x8e97a0);
const SAFETY_YELLOW: RGB = rgb(0xe5b82e);
const CHUTE_GLASS: RGB = rgb(0x7ca2b8);
const TRANSFER_PLATE: RGB = rgb(0x454c54);

interface PropPlace {
  x: number;
  y: number;
  h: number;
  facing: number;
  sx?: number;
  sy?: number;
  sz?: number;
}

const POSE_TMP: SampledPose = { x: 0, y: 0, h: 0, heading: 0, pitch: 0 };

/** Fallback smooth sloped ribbon if the Polyfork roller-conveyor GLB is absent in synthetic minimal tests. */
function drawFallbackRibbon(solid: MeshBuilder, path: Path3D, halfW: number, trimStart = 0, trimEnd = 0): void {
  const usable = path.length - trimStart - trimEnd;
  if (usable < 0.15) return;
  const steps = Math.max(2, Math.ceil(usable / 1.5));
  const pts: SampledPose[] = [];
  for (let i = 0; i <= steps; i += 1) {
    const p: SampledPose = { x: 0, y: 0, h: 0, heading: 0, pitch: 0 };
    samplePath3DInto(path, trimStart + (usable * i) / steps, p);
    pts.push(p);
  }
  for (let i = 1; i < pts.length; i += 1) {
    const a = pts[i - 1], b = pts[i];
    const axR = Math.sin(a.heading) * halfW, ayR = -Math.cos(a.heading) * halfW;
    const bxR = Math.sin(b.heading) * halfW, byR = -Math.cos(b.heading) * halfW;
    const v0 = solid.vertex(a.x - axR, a.y - ayR, a.h, 0, 0, 1, BELT_DARK);
    const v1 = solid.vertex(a.x + axR, a.y + ayR, a.h, 0, 0, 1, BELT_DARK);
    const v2 = solid.vertex(b.x + bxR, b.y + byR, b.h, 0, 0, 1, BELT_DARK);
    const v3 = solid.vertex(b.x - bxR, b.y - byR, b.h, 0, 0, 1, BELT_DARK);
    solid.quad(v0, v1, v2, v3);
  }
}

/** Smooth continuous translucent chute glass walls along a sloped chute polyline. */
function addChuteGlass(glass: MeshBuilder, path: Path3D, halfW: number): void {
  if (path.length < 0.4) return;
  const steps = Math.max(4, Math.ceil(path.length / 1.2));
  const samples: SampledPose[] = [];
  for (let i = 0; i <= steps; i += 1) {
    const p: SampledPose = { x: 0, y: 0, h: 0, heading: 0, pitch: 0 };
    samplePath3DInto(path, (path.length * i) / steps, p);
    samples.push(p);
  }
  for (const side of [-1, 1]) {
    const off = side * (halfW + 0.04);
    for (let i = 1; i < samples.length; i += 1) {
      const a = samples[i - 1], b = samples[i];
      const arx = Math.sin(a.heading), ary = -Math.cos(a.heading);
      const brx = Math.sin(b.heading), bry = -Math.cos(b.heading);
      const nx = side * arx, ny = side * ary;
      const v0 = glass.vertex(a.x + arx * off, a.y + ary * off, a.h + 0.06, nx, ny, 0, CHUTE_GLASS);
      const v1 = glass.vertex(b.x + brx * off, b.y + bry * off, b.h + 0.06, nx, ny, 0, CHUTE_GLASS);
      const v2 = glass.vertex(b.x + brx * off, b.y + bry * off, b.h + 0.72, nx, ny, 0, CHUTE_GLASS);
      const v3 = glass.vertex(a.x + arx * off, a.y + ary * off, a.h + 0.72, nx, ny, 0, CHUTE_GLASS);
      glass.quad(v0, v1, v2, v3);
    }
  }
}

/** Draw an enclosed structural mezzanine bridge deck under elevated overhead conveyor spans (h > 4.2 m) crossing roadways. */
function addMezzanineBridgeDeck(solid: MeshBuilder, path: Path3D): void {
  if (path.length < 2) return;
  const steps = Math.max(4, Math.ceil(path.length / 2.2));
  const halfW = 1.25;
  const thick = 0.36;
  let prev: SampledPose | null = null;
  for (let i = 0; i <= steps; i += 1) {
    const cur: SampledPose = { x: 0, y: 0, h: 0, heading: 0, pitch: 0 };
    samplePath3DInto(path, (path.length * i) / steps, cur);
    if (prev && prev.h > 4.2 && cur.h > 4.2) {
      const arx = Math.sin(prev.heading) * halfW, ary = -Math.cos(prev.heading) * halfW;
      const brx = Math.sin(cur.heading) * halfW, bry = -Math.cos(cur.heading) * halfW;
      const aTop = prev.h - 0.24, aBot = aTop - thick;
      const bTop = cur.h - 0.24, bBot = bTop - thick;
      // Top deck under conveyor bed
      const t0 = solid.vertex(prev.x - arx, prev.y - ary, aTop, 0, 0, 1, MEZZ_DECK_TOP);
      const t1 = solid.vertex(prev.x + arx, prev.y + ary, aTop, 0, 0, 1, MEZZ_DECK_TOP);
      const t2 = solid.vertex(cur.x + brx, cur.y + bry, bTop, 0, 0, 1, MEZZ_DECK_TOP);
      const t3 = solid.vertex(cur.x - brx, cur.y - bry, bTop, 0, 0, 1, MEZZ_DECK_TOP);
      solid.quad(t0, t1, t2, t3);
      // Left & right side fascia beams
      for (const side of [-1, 1]) {
        const s0 = solid.vertex(prev.x + side * arx, prev.y + side * ary, aBot, side * Math.sin(prev.heading), -side * Math.cos(prev.heading), 0, MEZZ_DECK_SIDE);
        const s1 = solid.vertex(prev.x + side * arx, prev.y + side * ary, aTop, side * Math.sin(prev.heading), -side * Math.cos(prev.heading), 0, MEZZ_DECK_SIDE);
        const s2 = solid.vertex(cur.x + side * brx, cur.y + side * bry, bTop, side * Math.sin(cur.heading), -side * Math.cos(cur.heading), 0, MEZZ_DECK_SIDE);
        const s3 = solid.vertex(cur.x + side * brx, cur.y + side * bry, bBot, side * Math.sin(cur.heading), -side * Math.cos(cur.heading), 0, MEZZ_DECK_SIDE);
        if (side > 0) solid.quad(s0, s3, s2, s1);
        else solid.quad(s0, s1, s2, s3);
      }
    }
    prev = cur;
  }
}

/** Sweep a smooth Polyfork roller-conveyor along `path`, falling back cleanly if the model is unavailable. */
function drawPolyforkConveyor(
  solid: MeshBuilder,
  roller: Model | undefined,
  path: Path3D,
  opts: { widthScale?: number; trimStart?: number; trimEnd?: number; dropBelowY?: number } = {},
): void {
  if (!roller) {
    drawFallbackRibbon(solid, path, 0.42, opts.trimStart, opts.trimEnd);
    return;
  }
  sweepModelAlongPath(solid, roller, path, {
    widthScale: opts.widthScale ?? 1.24,
    surfaceY: 0.85,
    trimStart: opts.trimStart ?? 0,
    trimEnd: opts.trimEnd ?? 0,
    dropBelowY: opts.dropBelowY ?? 0,
  });
}

/** Split an EDS lane cleanly around the 4.65 m Polyfork inline X-ray scanner at u = -7.0 so nothing overlaps inside the tunnel. */
function drawEdsSplitLane(solid: MeshBuilder, roller: Model | undefined, lane: Path3D): void {
  if (lane.length < 6) {
    drawPolyforkConveyor(solid, roller, lane, { trimStart: 0.48, trimEnd: 0.48 });
    return;
  }
  const mid = lane.length * 0.5;
  const halfScan = 2.35; // Half length of scaled `x-ray-baggage-conveyor-b3d1cc` (4.65 m)
  const inEnd = Math.max(0.8, mid - halfScan);
  const outStart = Math.min(lane.length - 0.8, mid + halfScan);
  // Infeed curved run stopping flush at the scanner's -u mouth
  drawPolyforkConveyor(solid, roller, lane, { trimStart: 0.48, trimEnd: lane.length - inEnd });
  // Outfeed curved run starting flush at the scanner's +u mouth
  drawPolyforkConveyor(solid, roller, lane, { trimStart: outStart, trimEnd: 0.48 });
}

/** Flush roller-transfer steel merge deck underneath a T- or Y-junction so bags cross cleanly with zero guardrail walls. */
function transferHub(solid: MeshBuilder, x: number, y: number, h: number, heading: number, halfL = 0.58, halfW = 0.52): void {
  box(solid, x, y, h - 0.14, h - 0.01, halfL, halfW, heading, FRAME_STEEL, TRANSFER_PLATE);
}

/** Build one apron-level SFO BHS hall using real Polyfork 3D-maker props and spline-swept roller conveyors. */
function buildHallGeometry(
  hall: BhsHall,
  solid: MeshBuilder,
  roller: Model | undefined,
  props: Map<string, PropPlace[]>,
): void {
  const pushProp = (id: string, p: PropPlace): void => {
    let list = props.get(id);
    if (!list) { list = []; props.set(id, list); }
    list.push(p);
  };

  const { x: cx, y: cy, h: ch, heading, halfL, halfW } = hall;
  const c = Math.cos(heading), s = Math.sin(heading);
  const toWorld = (u: number, v: number): [number, number] => [cx + c * u - s * v, cy + s * u + c * v];

  // Industrial concrete floor slab (raised 4 cm over general terminal basement floor so safety markings read crisply)
  box(solid, cx, cy, ch - 0.24, ch, halfL, halfW, heading, HALL_SLAB_SIDE, HALL_SLAB_TOP);

  // Safety-yellow perimeter stripes & apron cart drive aisle stripe
  for (const v of [-halfW + 0.4, halfW - 0.4]) {
    const [wx, wy] = toWorld(0, v);
    box(solid, wx, wy, ch, ch + 0.02, halfL - 0.4, 0.12, heading, SAFETY_YELLOW, SAFETY_YELLOW);
  }
  const [aisleX, aisleY] = toWorld(18.0, 0);
  box(solid, aisleX, aisleY, ch, ch + 0.02, 0.12, halfW - 0.6, heading, SAFETY_YELLOW, SAFETY_YELLOW);

  // Low back-of-house cutaway walls on 3 sides (leaving the +u apron portal open for tugs!)
  const [westX, westY] = toWorld(-halfL + 0.15, 0);
  box(solid, westX, westY, ch, ch + 1.85, 0.15, halfW, heading, WALL_SIDE, WALL_TOP);
  const [northX, northY] = toWorld(0, halfW - 0.15);
  box(solid, northX, northY, ch, ch + 1.85, halfL, 0.15, heading, WALL_SIDE, WALL_TOP);
  const [southX, southY] = toWorld(-3.5, -halfW + 0.15);
  box(solid, southX, southY, ch, ch + 1.85, halfL - 3.5, 0.15, heading, WALL_SIDE, WALL_TOP);

  // Continuous smooth Polyfork roller-conveyor loops & trimmed spurs (ZERO guardrails crossing merges!)
  drawPolyforkConveyor(solid, roller, hall.induction, { widthScale: 1.24 });
  drawPolyforkConveyor(solid, roller, hall.mainConnect, { widthScale: 1.24 });
  drawPolyforkConveyor(solid, roller, hall.transferBelt, { widthScale: 1.22, trimEnd: 0.46 });
  drawPolyforkConveyor(solid, roller, hall.encodeSpur, { widthScale: 1.18, trimStart: 0.46, trimEnd: 0.46 });
  for (const lane of hall.edsLanes) drawEdsSplitLane(solid, roller, lane);
  drawPolyforkConveyor(solid, roller, hall.tsaScreenSpur, { widthScale: 1.18, trimStart: 0.46, trimEnd: 0.46 });
  drawPolyforkConveyor(solid, roller, hall.tsaSearchSpur, { widthScale: 1.18, trimStart: 0.46, trimEnd: 0.46 });
  for (const lane of hall.ebsLanes) drawPolyforkConveyor(solid, roller, lane, { widthScale: 1.12, trimStart: 0.46, trimEnd: 0.46 });
  drawPolyforkConveyor(solid, roller, hall.sorterLoop, { widthScale: 1.28 });
  for (const pier of hall.piers) drawPolyforkConveyor(solid, roller, pier.belt, { widthScale: 1.22, trimStart: 0.48 });

  // Clean steel transfer plates at every diverge/merge junction
  for (const [ju, jv] of [[-19.5, -2], [-15.5, -2], [-13.0, -2], [-12.0, -2], [-2.0, -2], [-1.5, -2], [1.8, -2], [3.0, -2], [10.8, -2]]) {
    const [jx, jy] = toWorld(ju, jv);
    transferHub(solid, jx, jy, ch + 0.85, heading);
  }

  // Real Polyfork 3D-maker machinery & workstations (ZERO crude hand-coded equipment boxes!)
  for (const eq of hall.equipment) {
    const ec = Math.cos(eq.heading), es = Math.sin(eq.heading);
    if (eq.kind === 'atr') {
      // Real Polyfork security arch straddling the induction conveyor as ATR barcode scanner portal
      pushProp('walk-through-security-arch-5c2a43', { x: eq.x, y: eq.y, h: ch, facing: facingForAxis(eq.heading, '+Z'), sx: 1.0, sy: 0.96, sz: 0.9 });
    } else if (eq.kind === 'eds') {
      // Real Polyfork inline X-Ray Baggage Conveyor aligned along +u (length 7.5 * 0.62 = 4.65 m)
      pushProp('x-ray-baggage-conveyor-b3d1cc', {
        x: eq.x,
        y: eq.y,
        h: ch,
        facing: facingForAxis(eq.heading, '+X'),
        sx: 0.62,
        sy: 1.28,
        sz: 1.32,
      });
    } else if (eq.kind === 'tsaConsole') {
      // Real Polyfork lit dual-monitor computer workstation facing south (-v) toward the two TSA officers
      pushProp('computer-bench-run-lit-87d9cf', {
        x: eq.x,
        y: eq.y,
        h: ch,
        facing: eq.heading - Math.PI / 2,
        sx: 1.0,
        sy: 1.0,
        sz: 0.95,
      });
    } else if (eq.kind === 'etdBench') {
      // Real Polyfork industrial packing/inspection bench facing south (-v) toward the TSA ETD officer
      pushProp('packing-bench-302f02', {
        x: eq.x,
        y: eq.y,
        h: ch,
        facing: eq.heading - Math.PI / 2,
        sx: 1.0,
        sy: 0.92,
        sz: 1.0,
      });
    } else if (eq.kind === 'encodeDesk') {
      // Real Polyfork office desk + monitor + shipping label printer for manual bag-tag re-encoding
      const deskFacing = eq.heading - Math.PI / 2;
      pushProp('office-desk-021eb3', { x: eq.x, y: eq.y, h: ch, facing: deskFacing });
      pushProp('desk-monitor-32cfce', { x: eq.x - ec * 0.28, y: eq.y - es * 0.28, h: ch + 0.75, facing: deskFacing });
      pushProp('shipping-label-printer-ba8a6a', { x: eq.x + ec * 0.34, y: eq.y + es * 0.34, h: ch + 0.75, facing: deskFacing });
    } else if (eq.kind === 'ebsRack') {
      // Two wide Polyfork industrial pallet-racking bays cleanly straddling lanes 0-1 (vOff=-1.6) & 2-3 (vOff=+1.6)
      // with uprights strictly OUTSIDE every conveyor lane (u ∈ [5.1, 8.9], ZERO posts touching belts!).
      for (const vOff of [-1.6, 1.6]) {
        const bx = eq.x - es * vOff;
        const by = eq.y + ec * vOff;
        pushProp('pallet-racking-bay-bf8fc7', {
          x: bx,
          y: by,
          h: ch,
          facing: facingForAxis(eq.heading, '+X'),
          sx: 1.32,
          sy: 0.96,
          sz: 2.15,
        });
      }
      // Protective yellow-black Polyfork rack-end guards flanking the central EBS rack columns (strictly clear of belts)
      for (const uOff of [-2.15, 2.15]) {
        const rx = eq.x + ec * uOff;
        const ry = eq.y + es * uOff;
        pushProp('rack-end-guard-98aff9', { x: rx, y: ry, h: ch, facing: eq.heading + Math.PI / 2, sx: 0.72, sy: 0.95, sz: 0.9 });
      }
    } else if (eq.kind === 'pierIsland') {
      // Real Polyfork overhead flight indicator sign + compact steel make-up island deck
      box(solid, eq.x, eq.y, ch, ch + 0.82, eq.length / 2, eq.width / 2, eq.heading, FRAME_STEEL, RAIL_STEEL);
      pushProp('overhead-wayfinding-sign-64d4e8', { x: eq.x, y: eq.y, h: ch - 0.2, facing: eq.heading + Math.PI / 2, sx: 0.95, sy: 0.9, sz: 1.0 });
    } else if (eq.kind === 'cartBay') {
      // Painted safety-yellow cart staging bay + real Polyfork yellow rack-end guard bollards
      box(solid, eq.x, eq.y, ch, ch + 0.025, eq.length / 2, eq.width / 2, eq.heading, SAFETY_YELLOW, rgb(0x6d747b));
      for (const side of [-1, 1]) {
        box(solid, eq.x - es * side * (eq.width / 2), eq.y + ec * side * (eq.width / 2), ch, ch + 0.03, eq.length / 2, 0.08, eq.heading, SAFETY_YELLOW, SAFETY_YELLOW);
      }
    } else if (eq.kind === 'intakeDock') {
      box(solid, eq.x, eq.y, ch, ch + 0.72, eq.length / 2, eq.width / 2, eq.heading, FRAME_STEEL, RAIL_STEEL);
    }
  }

  // Real Polyfork dock bumper & traffic light framing the apron-side BHS portal exit
  const [pX, pY] = toWorld(halfL - 0.3, -halfW + 0.45);
  pushProp('dock-bumper-94978d', { x: pX, y: pY, h: ch, facing: heading });
  pushProp('dock-traffic-light-7ccd77', { x: pX, y: pY, h: ch, facing: heading });
}

export function buildBaggageStatic(network: BaggageNetwork, models: Models, layout?: Layout): BaggageStatic {
  const flat = flatMaterial();
  const roller = models.get('roller-conveyor-run-738ae2');
  const glassMat = new THREE.MeshLambertMaterial({
    vertexColors: true,
    transparent: true,
    opacity: 0.34,
    side: THREE.DoubleSide,
    depthWrite: false,
  });

  // ---- 1. Departures cutaway: smooth Polyfork rear check-in collector conveyors + upper glass chute mouths ----
  const depSolid = new MeshBuilder();
  const depGlass = new MeshBuilder();
  for (const conv of network.checkins) {
    drawPolyforkConveyor(depSolid, roller, conv.collector, { widthScale: 1.18 });
    // Top 3.5 m of the gentle decline chute descending cleanly through the Departures floor opening
    if (conv.chute.length > 0.5) {
      const topLen = Math.min(3.6, conv.chute.length * 0.45);
      const pts: Pt3[] = [];
      for (let i = 0; i <= 4; i += 1) {
        samplePath3DInto(conv.chute, (topLen * i) / 4, POSE_TMP);
        pts.push({ x: POSE_TMP.x, y: POSE_TMP.y, h: POSE_TMP.h });
      }
      const topChute = buildPath3D(pts);
      drawPolyforkConveyor(depSolid, roller, topChute, { widthScale: 1.2, dropBelowY: 0.56 });
      addChuteGlass(depGlass, topChute, 0.42);
    }
  }
  const departures = new THREE.Group();
  departures.name = 'baggage-departures-collectors';
  if (depSolid.vertexCount > 0) departures.add(solidMesh(depSolid, flat, 'baggage-checkin-collectors'));
  if (depGlass.vertexCount > 0) {
    const gm = new THREE.Mesh(depGlass.build(), glassMat);
    gm.name = 'baggage-chute-glass-departures';
    departures.add(gm);
  }

  // ---- 2. Arrivals cutaway: short feeder stub strictly inside each claimFeed hood ----
  const arrSolid = new MeshBuilder();
  for (const intake of network.claimIntakes) {
    const pts = intake.feeder.pts;
    if (pts.length >= 2) {
      const a = pts[pts.length - 2];
      const b = pts[pts.length - 1];
      drawPolyforkConveyor(arrSolid, roller, buildPath3D([a, b]), { widthScale: 1.14, dropBelowY: 0.56 });
    }
  }
  const arrivals = new THREE.Group();
  arrivals.name = 'baggage-arrivals-feeders';
  if (arrSolid.vertexCount > 0) arrivals.add(solidMesh(arrSolid, flat, 'baggage-claim-feeders'));

  // ---- 3. Baggage cutaway: full SFO terminal concrete basement slabs + BHS halls + smooth chutes/trunks/feeders ----
  const bhsSolid = new MeshBuilder();
  const bhsGlass = new MeshBuilder();
  const props = new Map<string, PropPlace[]>();
  const paving = layout ? pavingOf(layout.roads.edges) : null;

  // Render continuous road-cutout concrete basement/apron slabs under every SFO terminal building so
  // BHS halls & back-of-house conveyors rest inside real SFO terminal floor plates (never bare grass!).
  if (layout && paving) {
    for (const b of layout.terminals.buildings) {
      fillClear(bhsSolid, b.poly, paving, 0.54, 0, BASEMENT_SLAB, 0.08);
    }
  }

  const floorHForSupport = (x: number, y: number, beltH: number): number | null => {
    // Only drop stanchions onto concrete ground where road paving is clear (never onto public access roads!).
    if (beltH > 4.2) return null;
    if (paving && !paving.clear(x, y, 0.6, 1.2)) return null;
    return 0.56;
  };

  for (const hall of network.halls) {
    buildHallGeometry(hall, bhsSolid, roller, props);
  }
  for (const conv of network.checkins) {
    drawPolyforkConveyor(bhsSolid, roller, conv.collector, { widthScale: 1.18, dropBelowY: 0.56 });
    drawPolyforkConveyor(bhsSolid, roller, conv.chute, { widthScale: 1.2, dropBelowY: 0.56 });
    addChuteGlass(bhsGlass, conv.chute, 0.42);
    drawPolyforkConveyor(bhsSolid, roller, conv.trunk, { widthScale: 1.22, dropBelowY: 0.56 });
    // Architectural mezzanine deck under elevated Level-2 International trunks crossing access roads
    addMezzanineBridgeDeck(bhsSolid, conv.trunk);
    addConveyorSupports(bhsSolid, conv.trunk, floorHForSupport, 0.42, 4.8, FRAME_STEEL);
  }
  for (const intake of network.claimIntakes) {
    box(bhsSolid, intake.dockSpot.x, intake.dockSpot.y, 0.56, 0.62, 1.9, 1.2, intake.dockSpot.heading, SAFETY_YELLOW, rgb(0x697078));
    drawPolyforkConveyor(bhsSolid, roller, intake.feeder, { widthScale: 1.18, dropBelowY: 0.56 });
    addConveyorSupports(bhsSolid, intake.feeder, floorHForSupport, 0.4, 4.2, FRAME_STEEL);
  }

  const baggage = new THREE.Group();
  baggage.name = 'baggage-handling-halls';
  baggage.visible = false;
  if (bhsSolid.vertexCount > 0) baggage.add(solidMesh(bhsSolid, flat, 'bhs-halls-structure'));
  if (bhsGlass.vertexCount > 0) {
    const gm = new THREE.Mesh(bhsGlass.build(), glassMat);
    gm.name = 'bhs-chutes-glass';
    baggage.add(gm);
  }
  for (const [modelId, list] of props) {
    const model = models.get(modelId);
    if (model && list.length) {
      baggage.add(propInstances(model, flat, list, `bhs-prop-${modelId}`));
    }
  }

  return { departures, arrivals, baggage };
}
