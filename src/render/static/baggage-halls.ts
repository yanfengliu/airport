// Static 3D hardware for SFO's Baggage Handling System (BHS): roller conveyors along every belt,
// drawn light after Polyfork's `roller-conveyor-run-738ae2` (roller-belt.ts), and Polyfork
// 3D-maker models (`x-ray-baggage-conveyor-b3d1cc`,
// `walk-through-security-arch-5c2a43`, `computer-bench-run-lit-87d9cf`, `packing-bench-302f02`,
// `office-desk-021eb3`, `desk-monitor-32cfce`, `shipping-label-printer-ba8a6a`,
// `carton-flow-rack-da4815`, `rack-end-guard-98aff9`, `overhead-wayfinding-sign-64d4e8`,
// `dock-bumper-94978d`, `dock-traffic-light-7ccd77`):
// - Departures cutaway: rear check-in collector conveyors & upper glass chute mouths.
// - Arrivals cutaway: short inbound feeder belt stub inside each claimFeed hood.
// - Baggage cutaway: full road-cutout concrete basement/apron slabs under all SFO terminal buildings,
//   enclosed mezzanine transfer bridge decks over International Terminal access roads, all five
//   apron-level SFO BHS halls (T1, T2, T3, Intl A, Intl G), conveyors along their spline-smoothed paths,
//   and all 27 gentle-slope inbound claim-intake docks & feeders.

import * as THREE from 'three';
import {
  buildPath3D,
  EARLY_STORE,
  samplePath3DInto,
  storeBayOffset,
  type BaggageNetwork,
  type BhsHall,
  type Path3D,
  type Pt3,
  type SampledPose,
} from '../../shared/baggage-network.ts';
import type { Layout } from '../../shared/layout.ts';
import { pavingOf } from '../../shared/paving.ts';
import { MeshBuilder, box, rgb, type RGB } from '../builder.ts';
import { flatMaterial, propInstances, type Models } from '../models/library.ts';
import { solidMesh } from './common.ts';
import { addConveyorSupports, facingForAxis } from './polyfork-path.ts';
import { beltLook, rollerBelt, type BeltLook } from './roller-belt.ts';
import { rackHousing, rackPortals, TRANSFER_HALF } from './rack-lift.ts';
import { fillClear } from './split-floor.ts';

const BASEMENT_SLAB: RGB = rgb(0xa5acb2);
const HALL_SLAB_TOP: RGB = rgb(0x888f96);
const HALL_SLAB_SIDE: RGB = rgb(0x586068);
const MEZZ_DECK_TOP: RGB = rgb(0x9ea5ac);
const MEZZ_DECK_SIDE: RGB = rgb(0x6e767e);
const WALL_SIDE: RGB = rgb(0xc2c8ce);
const WALL_TOP: RGB = rgb(0xdbe0e4);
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

/** Lay a roller conveyor along `path` (roller-belt.ts); one `overhead` stands on no legs of its own. */
function drawConveyor(
  solid: MeshBuilder,
  look: BeltLook,
  path: Path3D,
  opts: { widthScale?: number; trimStart?: number; trimEnd?: number; overhead?: boolean } = {},
): void {
  rollerBelt(solid, path, look, {
    widthScale: opts.widthScale ?? 1.24,
    trimStart: opts.trimStart ?? 0,
    trimEnd: opts.trimEnd ?? 0,
    legs: !opts.overhead,
  });
}

/** Split an EDS lane cleanly around the 4.65 m Polyfork inline X-ray scanner at u = -7.0 so nothing overlaps inside the tunnel. */
function drawEdsSplitLane(solid: MeshBuilder, look: BeltLook, lane: Path3D): void {
  if (lane.length < 6) {
    drawConveyor(solid, look, lane, { trimStart: 0.48, trimEnd: 0.48 });
    return;
  }
  const mid = lane.length * 0.5;
  const halfScan = 2.27; // The rubber runs end 55 mm inside each end guard.
  const inEnd = Math.max(0.8, mid - halfScan);
  const outStart = Math.min(lane.length - 0.8, mid + halfScan);
  // Infeed curved run stopping flush at the scanner's -u mouth
  drawConveyor(solid, look, lane, { trimStart: 0.48, trimEnd: lane.length - inEnd });
  // Outfeed curved run starting flush at the scanner's +u mouth
  drawConveyor(solid, look, lane, { trimStart: outStart, trimEnd: 0.48 });
}

/** Flush roller-transfer steel merge deck underneath a T- or Y-junction so bags cross cleanly with zero guardrail walls. */
function transferHub(solid: MeshBuilder, x: number, y: number, h: number, heading: number, halfL = 0.58, halfW = 0.52): void {
  box(solid, x, y, h - 0.14, h - 0.01, halfL, halfW, heading, FRAME_STEEL, TRANSFER_PLATE);
}

/** Fit the pallet rack as a flow rack without changing its catalogue
 * geometry. Split the shared brace attachment around the conveyor.
 * The middle diagonal has a 48 mm section, its neighbour 42 mm. */
function flowRack(source: THREE.BufferGeometry): THREE.BufferGeometry {
  const rack = source.clone(), p = rack.getAttribute('position');
  for (let i = 0; i < p.count; i++) {
    const y = p.getY(i);
    if (Math.abs(p.getZ(i)) > 0.50) continue;
    const half = Math.abs(Math.abs(p.getX(i)) - 1.4);
    // The top stay used to cut diagonally across the delivery slot.
    // Fix its lower end near the head of the upright to form a lintel.
    if (y > 1.42 && y < 1.46 && Math.abs(half - 0.021) < 0.001) p.setY(i, y + 0.71);
    if (y < 0.75 || y > 0.80) continue;
    if (Math.abs(half - 0.024) < 0.001) p.setY(i, y + 0.37);
    if (Math.abs(half - 0.021) < 0.001) p.setY(i, y - 0.16);
  }
  rack.computeVertexNormals();
  return rack;
}

const EDS_MODEL = 'x-ray-baggage-conveyor-b3d1cc';
const scannerWidth = 1.32, scannerHeight = 1.28;
const tunnelHalf = .265, tunnelTop = 1.155, tread = .80;

/** The catalogue machine has its belt 160 mm off the model origin, at
 * 785 mm above the feet. Keep the feet and roof, line up the tread and
 * open the sealed bulkheads and lower ends of the inspection curtains.
 * This copy is only for the inline scanners in the five bag rooms. */
export function flowScanner(source: THREE.BufferGeometry): THREE.BufferGeometry {
  const p = source.getAttribute('position'), colour = source.getAttribute('color');
  const indices = source.getIndex()!, slot = source.getAttribute('slot');
  const fitted: number[] = [], rgb: number[] = [], slots: number[] = [], faces: number[] = [];
  const low = tread/scannerHeight, high = tunnelTop/scannerHeight, side = tunnelHalf/scannerWidth;
  const limits = [
    (v:THREE.Vector3) => low-v.y,
    (v:THREE.Vector3) => v.y-high,
    (v:THREE.Vector3) => v.z-side,
    (v:THREE.Vector3) => -v.z-side,
  ];
  const vertices = Array.from({length:p.count},(_,i) => {
    const y = p.getY(i);
    // Quantisation in the source shifts the flat rubber top by 8 μm.
    const fit = Math.abs(y-.785)<.0001 ? low : y<.785 ? y*low/.785 : low+(y-.785)*(1.5-low)/(1.5-.785);
    return new THREE.Vector3(p.getX(i),fit,p.getZ(i)+.16);
  });
  const add = (polygon:THREE.Vector3[], key:number) => {
    if (polygon.length<3) return;
    const base = fitted.length/3;
    for (const v of polygon) {
      fitted.push(v.x,v.y,v.z);
      rgb.push(colour.getX(key),colour.getY(key),colour.getZ(key));
      slots.push(slot.getX(key));
    }
    for (let j=2; j<polygon.length; j++) faces.push(base,base+j-1,base+j);
  };
  for (let i=0; i<indices.count; i+=3) {
    const a = indices.getX(i);
    let span = [vertices[a],vertices[indices.getX(i+1)],vertices[indices.getX(i+2)]];
    // Disjoint outside pieces retain their face colour and winding.
    // Only the part inside all four planes is discarded.
    for (const distance of limits) {
      const outside:THREE.Vector3[] = [], inside:THREE.Vector3[] = [];
      for (let j=0; j<span.length; j++) {
        const v = span[j], w = span[(j+1)%span.length];
        const from = distance(v), to = distance(w);
        if (from>=-1e-7) outside.push(v);
        if (from<=1e-7) inside.push(v);
        if ((from>1e-7 && to< -1e-7) || (from< -1e-7 && to>1e-7)) {
          const cut = v.clone().lerp(w,from/(from-to));
          outside.push(cut);
          inside.push(cut);
        }
      }
      add(outside,a);
      if (inside.length<3 || outside.length===span.length && !inside.some(v=>distance(v)<-1e-7)) break;
      span = inside;
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position',new THREE.Float32BufferAttribute(fitted,3));
  geometry.setAttribute('color',new THREE.Float32BufferAttribute(rgb,3));
  geometry.setAttribute('slot',new THREE.Uint8BufferAttribute(slots,1));
  geometry.setIndex(faces);
  return geometry;
}

function drawTransfers(solid: MeshBuilder, look: BeltLook, hall: BhsHall): void {
  const { heading, ebsLanes, sorterLoop } = hall;
  const c = Math.cos(heading), s = Math.sin(heading);
  const half = TRANSFER_HALF;
  function table(p: Pt3): void {
    const h = hall.h + EARLY_STORE.roller;
    box(solid, p.x, p.y, h - 0.14, h - 0.008, half, half, heading, look.channel, TRANSFER_PLATE);
    for (let i = -3; i <= 3; i++) {
      const d = 0.105 * i;
      box(solid, p.x + c * d, p.y + s * d, h - 0.008, h, 0.027, 0.34, heading, FRAME_STEEL, look.roller);
    }
  }
  function run(a: Pt3, b: Pt3): void {
    drawConveyor(solid, look, buildPath3D([a, b]), { widthScale: 1.26, trimStart: half, trimEnd: half });
  }
  // From the outermost lane inward. Each common section is drawn once.
  for (let i = 0; i < ebsLanes.length; i++) {
    const [entry, start, end, exit] = ebsLanes[i].pts;
    const inner = ebsLanes[i + 1]?.pts;
    run(inner?.[1] ?? entry, start);
    run(start, end);
    run(end, inner?.[2] ?? exit);
    // The moving tables themselves are drawn with the bags at poseTime.
    rackHousing(solid, hall, start, true);
    rackHousing(solid, hall, end, false);
    if (!inner) {
      table(entry);
      table(exit);
    }
  }
  // Stop rails on all sides of each transfer. The rollers on the table
  // support both the through traffic and the bags diverted onto a spur.
  const cuts = [0, EARLY_STORE.exit - EARLY_STORE.entry, ...hall.piers.map(p => p.sorterD),
    ...hall.holdBelts.map(p => p.sorterD), sorterLoop.length];
  for (let i = 1; i < cuts.length; i++) {
    drawConveyor(solid, look, sorterLoop, {
      widthScale: 1.28, trimStart: cuts[i - 1] + half, trimEnd: sorterLoop.length - cuts[i] + half,
    });
  }
  for (const { feed, belt } of hall.piers) {
    for (let i = 0; i < feed.pts.length; i++) {
      table(feed.pts[i]);
      if (i) run(feed.pts[i - 1], feed.pts[i]);
    }
    drawConveyor(solid, look, belt, { widthScale: 1.34, trimStart: half, trimEnd: half });
  }
  for (const { belt } of hall.holdBelts) {
    table(belt.pts[0]);
    drawConveyor(solid, look, belt, { widthScale: 1.12, trimStart: half });
    const end = belt.pts[1];
    box(solid, end.x, end.y, end.h - 0.08, end.h + 0.13, 0.035, 0.34, heading, FRAME_STEEL, SAFETY_YELLOW);
  }
}

/** Build one apron-level SFO BHS hall using real Polyfork 3D-maker props and roller conveyors along its paths. */
function buildHallGeometry(
  hall: BhsHall,
  solid: MeshBuilder,
  look: BeltLook,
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
  rackPortals(solid, hall, WALL_SIDE, WALL_TOP);

  // Continuous roller conveyors and their connecting spurs.
  drawConveyor(solid, look, hall.induction, { widthScale: 1.24 });
  drawConveyor(solid, look, hall.mainConnect, { widthScale: 1.24, trimEnd: TRANSFER_HALF });
  drawConveyor(solid, look, hall.transferBelt, { widthScale: 1.22, trimEnd: 0.46 });
  drawConveyor(solid, look, hall.encodeSpur, { widthScale: 1.18, trimStart: 0.46, trimEnd: 0.46 });
  for (const lane of hall.edsLanes) drawEdsSplitLane(solid, look, lane);
  drawConveyor(solid, look, hall.tsaScreenSpur, { widthScale: 1.18, trimStart: 0.46, trimEnd: 0.46 });
  drawConveyor(solid, look, hall.tsaSearchSpur, { widthScale: 1.18, trimStart: 0.46, trimEnd: 0.46 });
  drawTransfers(solid, look, hall);

  // Clean steel transfer plates at every diverge/merge junction
  for (const [ju, jv] of [[-19.5, -2], [-15.5, -2], [-13.0, -2], [-12.0, -2], [-2.0, -2], [-1.5, -2], [1.8, -2]]) {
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
      // The rubber tread ends at ±0.465 m inside the casing. Continue
      // the bed through the aperture and line its walls and inner roof.
      box(solid,eq.x,eq.y,ch+tread-.03,ch+tread,.465,tunnelHalf,eq.heading,FRAME_STEEL,TRANSFER_PLATE);
      box(solid,eq.x,eq.y,ch+tunnelTop,ch+tunnelTop+.02,.546,tunnelHalf,eq.heading,FRAME_STEEL,FRAME_STEEL);
      for (const side of [-1,1]) {
        const off = side*(tunnelHalf+.01);
        box(solid,eq.x-es*off,eq.y+ec*off,ch+tread,ch+tunnelTop,.546,.01,eq.heading,FRAME_STEEL,TRANSFER_PLATE);
      }
      pushProp(EDS_MODEL, {
        x: eq.x,
        y: eq.y,
        h: ch,
        facing: facingForAxis(eq.heading, '+X'),
        sx: 0.62,
        sy: scannerHeight,
        sz: scannerWidth,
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
      // The pallet-rack asset supplies beams and posts, with an open
      // centre. Steel panels span the two red beams over each lane pair.
      for (const vOff of [-EARLY_STORE.frameOffset, EARLY_STORE.frameOffset]) {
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
        const { beam, deck, depth, pitch } = EARLY_STORE;
        for (let bay = 0; bay < depth; bay++) {
          const d = storeBayOffset(bay);
          const x = bx + ec * d, y = by + es * d;
          box(solid, x, y, ch + beam, ch + deck, pitch / 2 - 0.005, 1.17, eq.heading, FRAME_STEEL, RAIL_STEEL);
          // Folded lips along the exposed edges, with a yellow index mark
          // at each position that stays visible with a bag on the shelf.
          for (const side of [-1, 1]) {
            const rx = x - es * side * 1.15, ry = y + ec * side * 1.15;
            box(solid, rx, ry, ch + deck, ch + deck + 0.05, pitch / 2 - 0.005, 0.017, eq.heading, FRAME_STEEL, RAIL_STEEL);
            box(solid, rx, ry, ch + deck + 0.05, ch + deck + 0.053, 0.055, 0.017, eq.heading, SAFETY_YELLOW, SAFETY_YELLOW);
          }
        }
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

const ROLLER = 'roller-conveyor-run-738ae2';

/** The glass the chutes are walled with. */
function chuteGlass(): THREE.MeshLambertMaterial {
  return new THREE.MeshLambertMaterial({ vertexColors: true, transparent: true, opacity: 0.34, side: THREE.DoubleSide, depthWrite: false });
}

/** Only the collectors and chute mouths on the floor currently cut away. */
export function buildCheckinCollectors(network: Pick<BaggageNetwork, 'checkins'>, models: Models,
  level: 'departures' | 'arrivals' = 'departures'): THREE.Group {
  const flat = flatMaterial();
  const look = beltLook(models.get(ROLLER));
  const depSolid = new MeshBuilder();
  const depGlass = new MeshBuilder();
  for (const conv of network.checkins) {
    drawConveyor(depSolid, look, conv.collector, { widthScale: 1.18 });
    // The upper part of each chute descends through its own floor opening.
    if (conv.chute.length > 0.5) {
      const topLen = Math.min(3.6, conv.chute.length * 0.45);
      const pts: Pt3[] = [];
      for (let i = 0; i <= 4; i += 1) {
        samplePath3DInto(conv.chute, (topLen * i) / 4, POSE_TMP);
        pts.push({ x: POSE_TMP.x, y: POSE_TMP.y, h: POSE_TMP.h });
      }
      const topChute = buildPath3D(pts);
      drawConveyor(depSolid, look, topChute, { widthScale: 1.2, overhead: true });
      addChuteGlass(depGlass, topChute, 0.42);
    }
  }
  const group = new THREE.Group();
  group.name = 'baggage-' + level + '-collectors';
  if (depSolid.vertexCount > 0) group.add(solidMesh(depSolid, flat, level === 'departures' ? 'baggage-checkin-collectors' : 'baggage-recheck-collectors'));
  if (depGlass.vertexCount > 0) {
    const gm = new THREE.Mesh(depGlass.build(), chuteGlass());
    gm.name = 'baggage-chute-glass-' + level;
    group.add(gm);
  }
  return group;
}

/** Arrivals cutaway: the short stub of each inbound feeder belt inside its claim feed hood. */
export function buildClaimFeeders(network: BaggageNetwork, models: Models): THREE.Group {
  const flat = flatMaterial();
  const look = beltLook(models.get(ROLLER));
  const arrSolid = new MeshBuilder();
  for (const intake of network.claimIntakes) {
    const pts = intake.feeder.pts;
    if (pts.length >= 2) {
      const a = pts[pts.length - 2];
      const b = pts[pts.length - 1];
      drawConveyor(arrSolid, look, buildPath3D([a, b]), { widthScale: 1.14, overhead: true });
    }
  }
  const arrivals = new THREE.Group();
  arrivals.name = 'baggage-arrivals-feeders';
  if (arrSolid.vertexCount > 0) arrivals.add(solidMesh(arrSolid, flat, 'baggage-claim-feeders'));
  return arrivals;
}

/** Baggage cutaway: concrete slabs under the terminal buildings, the five BHS halls, and every chute, trunk and claim feeder between them. */
export function buildBaggageHalls(network: BaggageNetwork, models: Models, layout?: Layout): THREE.Group {
  const flat = flatMaterial();
  const look = beltLook(models.get(ROLLER));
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
    buildHallGeometry(hall, bhsSolid, look, props);
  }
  for (const conv of network.checkins) {
    drawConveyor(bhsSolid, look, conv.collector, { widthScale: 1.18, overhead: true });
    drawConveyor(bhsSolid, look, conv.chute, { widthScale: 1.2, overhead: true });
    addChuteGlass(bhsGlass, conv.chute, 0.42);
    drawConveyor(bhsSolid, look, conv.trunk, { widthScale: 1.22, overhead: true });
    // Architectural mezzanine deck under elevated Level-2 International trunks crossing access roads
    addMezzanineBridgeDeck(bhsSolid, conv.trunk);
    addConveyorSupports(bhsSolid, conv.trunk, floorHForSupport, 0.42, 4.8, FRAME_STEEL);
  }
  for (const intake of network.claimIntakes) {
    box(bhsSolid, intake.dockSpot.x, intake.dockSpot.y, 0.56, 0.62, 1.9, 1.2, intake.dockSpot.heading, SAFETY_YELLOW, rgb(0x697078));
    drawConveyor(bhsSolid, look, intake.feeder, { widthScale: 1.18, overhead: true });
    addConveyorSupports(bhsSolid, intake.feeder, floorHForSupport, 0.4, 4.2, FRAME_STEEL);
  }

  const baggage = new THREE.Group();
  baggage.name = 'baggage-handling-halls';
  if (bhsSolid.vertexCount > 0) baggage.add(solidMesh(bhsSolid, flat, 'bhs-halls-structure'));
  if (bhsGlass.vertexCount > 0) {
    const gm = new THREE.Mesh(bhsGlass.build(), chuteGlass());
    gm.name = 'bhs-chutes-glass';
    baggage.add(gm);
  }
  for (const [modelId, list] of props) {
    const model = models.get(modelId);
    if (model && list.length) {
      const prop = modelId === 'pallet-racking-bay-bf8fc7' ? { ...model, geometry: flowRack(model.geometry) }
        : modelId === EDS_MODEL ? { ...model, geometry: flowScanner(model.geometry) } : model;
      baggage.add(propInstances(prop, flat, list, `bhs-prop-${modelId}`));
    }
  }

  return baggage;
}
