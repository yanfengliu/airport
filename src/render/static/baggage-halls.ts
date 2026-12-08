// Static 3D hardware for SFO's Baggage Handling System (BHS):
// - Departures level: continuous rear collector belts behind all 26 check-in desk rows and
//   enclosed decline chutes descending through the floor slab.
// - Arrivals level: rear inbound feeder belt sections meeting every Baggage Claim carousel hood.
// - Baggage cutaway level: all five apron-level SFO BHS halls (T1, T2, T3, Intl A, Intl G) with
//   epoxy floor slabs, safety-yellow lane & bay striping, overhead/ground trunk conveyors, ATR
//   barcode portals, inline CTX EDS X-ray scanners, TSA Level-2 screening consoles, TSA Level-3
//   ETD manual search tables, manual tag encoding stations, Early Bag Store 4-lane buffer racks,
//   tilt-tray sorter loops, flight make-up piers, and all 27 inbound claim-intake conveyors.

import * as THREE from 'three';
import type { BaggageNetwork, BhsHall, Path3D, Pt3 } from '../../shared/baggage-network.ts';
import { MeshBuilder, box, rgb, type RGB } from '../builder.ts';
import { flatMaterial, type Models } from '../models/library.ts';
import { solidMesh } from './common.ts';

export interface BaggageStatic {
  /** Rear check-in collector conveyors and top chute mouths (added to Departures cutaway). */
  departures: THREE.Group;
  /** Rear inbound feeder belts meeting public claim feed hoods (added to Arrivals cutaway). */
  arrivals: THREE.Group;
  /** Complete apron-level BHS halls, trunk conveyors, chutes & claim-intake conveyors (Baggage cutaway). */
  baggage: THREE.Group;
}

const SLAB_TOP: RGB = rgb(0x888f96);
const SLAB_SIDE: RGB = rgb(0x555c63);
const WALL_SIDE: RGB = rgb(0xb8bec4);
const WALL_TOP: RGB = rgb(0xd4d8dc);
const BELT_DARK: RGB = rgb(0x282d33);
const RAIL_STEEL: RGB = rgb(0x8e97a0);
const FRAME_STEEL: RGB = rgb(0x5a626b);
const SAFETY_YELLOW: RGB = rgb(0xe5b82e);
const ATR_BLUE: RGB = rgb(0x2d7ea8);
const SCREEN_CYAN: RGB = rgb(0x36a2c4);
const EDS_BODY: RGB = rgb(0xd4d8dc);
const EDS_ACCENT: RGB = rgb(0x3a648c);
const BENCH_STEEL: RGB = rgb(0xc2c8ce);
const DESK_DARK: RGB = rgb(0x39434e);
const RACK_ORANGE: RGB = rgb(0xc46b28);
const CHUTE_GLASS: RGB = rgb(0x7ca2b8);

/** Add a continuous sloped 3D beam from point `a` to `b` of half-width `halfW` and thickness `thick` (top at `a.h..b.h`). */
function slopedBeam(
  builder: MeshBuilder,
  a: Pt3,
  b: Pt3,
  halfW: number,
  thick: number,
  topColor: RGB,
  sideColor: RGB,
): void {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const dh = b.h - a.h;
  const horiz = Math.hypot(dx, dy);
  if (horiz < 0.05) return;
  const len3 = Math.hypot(horiz, dh);
  const ux = dx / horiz, uy = dy / horiz;
  const nx = -uy, ny = ux;
  const ox = nx * halfW, oy = ny * halfW;

  const axL = a.x + ox, ayL = a.y + oy, axR = a.x - ox, ayR = a.y - oy;
  const bxL = b.x + ox, byL = b.y + oy, bxR = b.x - ox, byR = b.y - oy;
  const aTop = a.h, aBot = a.h - thick;
  const bTop = b.h, bBot = b.h - thick;

  const face = (
    p0: [number, number, number],
    p1: [number, number, number],
    p2: [number, number, number],
    p3: [number, number, number],
    fnx: number,
    fny: number,
    fnz: number,
    c: RGB,
  ): void => {
    const v0 = builder.vertex(p0[0], p0[1], p0[2], fnx, fny, fnz, c);
    const v1 = builder.vertex(p1[0], p1[1], p1[2], fnx, fny, fnz, c);
    const v2 = builder.vertex(p2[0], p2[1], p2[2], fnx, fny, fnz, c);
    const v3 = builder.vertex(p3[0], p3[1], p3[2], fnx, fny, fnz, c);
    builder.quad(v0, v1, v2, v3);
  };

  // Top surface normal tilted with slope
  const tnz = horiz / len3;
  const tnh = -dh / len3;
  face([axR, ayR, aTop], [bxR, byR, bTop], [bxL, byL, bTop], [axL, ayL, aTop], ux * tnh, uy * tnh, tnz, topColor);
  // Left side (+n)
  face([axL, ayL, aBot], [axL, ayL, aTop], [bxL, byL, bTop], [bxL, byL, bBot], nx, ny, 0, sideColor);
  // Right side (-n)
  face([bxR, byR, bBot], [bxR, byR, bTop], [axR, ayR, aTop], [axR, ayR, aBot], -nx, -ny, 0, sideColor);
  // Start & end caps
  face([axR, ayR, aBot], [axR, ayR, aTop], [axL, ayL, aTop], [axL, ayL, aBot], -ux, -uy, 0, sideColor);
  face([bxL, byL, bBot], [bxL, byL, bTop], [bxR, byR, bTop], [bxR, byR, bBot], ux, uy, 0, sideColor);
}

/** Add a raised conveyor polyline with rubber belt, side guardrails and optional floor stanchions. */
function drawConveyor(
  solid: MeshBuilder,
  glass: MeshBuilder | null,
  path: Path3D,
  halfW: number,
  floorH: number,
  options: { supports?: boolean; chuteGlass?: boolean } = {},
): void {
  const { pts } = path;
  let legAcc = 1.5;
  for (let i = 1; i < pts.length; i += 1) {
    const a = pts[i - 1];
    const b = pts[i];
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    if (len < 0.05) continue;
    // Steel bed + dark rubber belt
    slopedBeam(solid, a, b, halfW, 0.14, BELT_DARK, FRAME_STEEL);
    // Left and right steel side-guard rails (8 cm wide, rising 14 cm above belt)
    const nx = -(b.y - a.y) / len;
    const ny = (b.x - a.x) / len;
    for (const side of [-1, 1]) {
      const off = side * (halfW + 0.04);
      slopedBeam(
        solid,
        { x: a.x + nx * off, y: a.y + ny * off, h: a.h + 0.14 },
        { x: b.x + nx * off, y: b.y + ny * off, h: b.h + 0.14 },
        0.04,
        0.26,
        RAIL_STEEL,
        FRAME_STEEL,
      );
      if (options.chuteGlass && glass) {
        slopedBeam(
          glass,
          { x: a.x + nx * off, y: a.y + ny * off, h: a.h + 0.85 },
          { x: b.x + nx * off, y: b.y + ny * off, h: b.h + 0.85 },
          0.025,
          0.72,
          CHUTE_GLASS,
          CHUTE_GLASS,
        );
      }
    }
    // Vertical steel stanchions down to floor every ~4 m
    if (options.supports) {
      let d = legAcc;
      while (d < len) {
        const t = d / len;
        const px = a.x + (b.x - a.x) * t;
        const py = a.y + (b.y - a.y) * t;
        const ph = a.h + (b.h - a.h) * t - 0.14;
        const base = Math.max(0.6, Math.min(floorH, ph - 0.1));
        if (ph - base > 0.15 && ph - base < 14) {
          for (const side of [-1, 1]) {
            box(solid, px + nx * side * halfW, py + ny * side * halfW, base, ph, 0.06, 0.06, 0, FRAME_STEEL, FRAME_STEEL);
          }
        }
        d += 4.2;
      }
      legAcc = d - len;
    }
  }
}

/** Build one apron-level SFO BHS hall's industrial slab, walls, conveyors, equipment and lane markings. */
function buildHallGeometry(
  hall: BhsHall,
  solid: MeshBuilder,
): void {
  const { x: cx, y: cy, h: ch, heading, halfL, halfW } = hall;
  const c = Math.cos(heading), s = Math.sin(heading);
  const toWorld = (u: number, v: number): [number, number] => [cx + c * u - s * v, cy + s * u + c * v];

  // Industrial concrete floor slab
  box(solid, cx, cy, ch - 0.3, ch, halfL, halfW, heading, SLAB_SIDE, SLAB_TOP);

  // Safety-yellow perimeter stripes & apron cart drive aisle stripe
  for (const v of [-halfW + 0.4, halfW - 0.4]) {
    const [wx, wy] = toWorld(0, v);
    box(solid, wx, wy, ch, ch + 0.02, halfL - 0.4, 0.12, heading, SAFETY_YELLOW, SAFETY_YELLOW);
  }
  const [aisleX, aisleY] = toWorld(17.9, 0);
  box(solid, aisleX, aisleY, ch, ch + 0.02, 0.12, halfW - 0.6, heading, SAFETY_YELLOW, SAFETY_YELLOW);

  // Low back-of-house cutaway walls on 3 sides (leaving the +u apron portal side open for tugs!)
  const [westX, westY] = toWorld(-halfL + 0.15, 0);
  box(solid, westX, westY, ch, ch + 1.85, 0.15, halfW, heading, WALL_SIDE, WALL_TOP);
  const [northX, northY] = toWorld(0, halfW - 0.15);
  box(solid, northX, northY, ch, ch + 1.85, halfL, 0.15, heading, WALL_SIDE, WALL_TOP);
  const [southX, southY] = toWorld(-3.5, -halfW + 0.15);
  box(solid, southX, southY, ch, ch + 1.85, halfL - 3.5, 0.15, heading, WALL_SIDE, WALL_TOP);

  // All internal conveyor loops & spurs
  drawConveyor(solid, null, hall.induction, 0.45, ch, { supports: true });
  drawConveyor(solid, null, hall.transferBelt, 0.45, ch, { supports: true });
  for (const lane of hall.edsLanes) drawConveyor(solid, null, lane, 0.45, ch, { supports: true });
  drawConveyor(solid, null, hall.mainConnect, 0.45, ch, { supports: true });
  drawConveyor(solid, null, hall.tsaScreenSpur, 0.42, ch, { supports: true });
  drawConveyor(solid, null, hall.tsaSearchSpur, 0.42, ch, { supports: true });
  drawConveyor(solid, null, hall.encodeSpur, 0.42, ch, { supports: true });
  for (const lane of hall.ebsLanes) drawConveyor(solid, null, lane, 0.40, ch, { supports: true });
  drawConveyor(solid, null, hall.sorterLoop, 0.48, ch, { supports: true });
  for (const pier of hall.piers) drawConveyor(solid, null, pier.belt, 0.45, ch, { supports: true });

  // Specialized BHS machinery & workstations
  for (const eq of hall.equipment) {
    const ec = Math.cos(eq.heading), es = Math.sin(eq.heading);
    if (eq.kind === 'atr') {
      // ATR Barcode Scanner Portal arch + glowing blue scan bar
      for (const side of [-1, 1]) {
        box(solid, eq.x - es * side * 0.85, eq.y + ec * side * 0.85, ch, ch + eq.height, 0.18, 0.18, eq.heading, FRAME_STEEL, RAIL_STEEL);
      }
      box(solid, eq.x, eq.y, ch + eq.height - 0.35, ch + eq.height, 0.45, eq.width / 2, eq.heading, ATR_BLUE, RAIL_STEEL);
      box(solid, eq.x, eq.y, ch + eq.height - 0.45, ch + eq.height - 0.35, 0.25, eq.width / 2 - 0.2, eq.heading, SCREEN_CYAN, SCREEN_CYAN);
    } else if (eq.kind === 'eds') {
      // Inline CTX CT X-ray scanner: open conveyor tunnel with side walls, overhead CT gantry, blue top cap & dark lead-curtain portals
      const hl = eq.length * 0.42;
      const hw = eq.width * 0.48;
      const wallThick = 0.24;
      // Left and right scanner housings flanking the open conveyor belt
      for (const side of [-1, 1]) {
        const off = side * (hw - wallThick * 0.5);
        box(solid, eq.x - es * off, eq.y + ec * off, ch + 0.04, ch + eq.height - 0.22, hl, wallThick * 0.5, eq.heading, EDS_BODY, EDS_BODY);
      }
      // Solid CT gantry bridge & blue top cap spanning cleanly above the conveyor tunnel (belt clears at 0.85..1.48 m)
      box(solid, eq.x, eq.y, ch + 1.48, ch + eq.height - 0.22, hl, hw, eq.heading, EDS_BODY, EDS_BODY);
      box(solid, eq.x, eq.y, ch + eq.height - 0.22, ch + eq.height + 0.02, hl + 0.04, hw + 0.04, eq.heading, EDS_ACCENT, EDS_ACCENT);
      // Dark lead-curtain portals at tunnel entrance (-u) and exit (+u)
      for (const end of [-1, 1]) {
        box(solid, eq.x + ec * end * (hl - 0.05), eq.y + es * end * (hl - 0.05), ch + 0.88, ch + 1.48, 0.04, hw - wallThick, eq.heading, BELT_DARK, BELT_DARK);
      }
      // Status light strip on the gantry side
      box(solid, eq.x, eq.y, ch + 1.56, ch + 1.66, hl * 0.65, hw + 0.02, eq.heading, SCREEN_CYAN, SCREEN_CYAN);
    } else if (eq.kind === 'tsaConsole') {
      // TSA Level-2 remote screening desk + dual blue X-ray monitors
      box(solid, eq.x, eq.y, ch, ch + 0.92, eq.length / 2, eq.width / 2, eq.heading, DESK_DARK, BENCH_STEEL);
      for (const off of [-0.95, 0.95]) {
        box(solid, eq.x + ec * off, eq.y + es * off, ch + 0.95, ch + 1.48, 0.42, 0.08, eq.heading, DESK_DARK, DESK_DARK);
        box(solid, eq.x + ec * off - es * 0.06, eq.y + es * off + ec * 0.06, ch + 1.0, ch + 1.44, 0.36, 0.04, eq.heading, SCREEN_CYAN, SCREEN_CYAN);
      }
    } else if (eq.kind === 'etdBench') {
      // Stainless steel TSA manual ETD search table + ETD analyzer unit
      box(solid, eq.x, eq.y, ch + 0.85, ch + 1.0, eq.length / 2, eq.width / 2, eq.heading, BENCH_STEEL, BENCH_STEEL);
      for (const sx of [-1, 1]) for (const sy of [-1, 1]) {
        box(solid, eq.x + ec * sx * (eq.length / 2 - 0.15) - es * sy * (eq.width / 2 - 0.15), eq.y + es * sx * (eq.length / 2 - 0.15) + ec * sy * (eq.width / 2 - 0.15), ch, ch + 0.85, 0.06, 0.06, eq.heading, FRAME_STEEL, FRAME_STEEL);
      }
      box(solid, eq.x + ec * 1.2, eq.y + es * 1.2, ch + 1.0, ch + 1.38, 0.32, 0.28, eq.heading, EDS_ACCENT, SCREEN_CYAN);
    } else if (eq.kind === 'encodeDesk') {
      // Manual Encoding Station desk + monitor + barcode scanner
      box(solid, eq.x, eq.y, ch, ch + 0.95, eq.length / 2, eq.width / 2, eq.heading, DESK_DARK, BENCH_STEEL);
      box(solid, eq.x, eq.y, ch + 0.96, ch + 1.42, 0.35, 0.08, eq.heading, SCREEN_CYAN, DESK_DARK);
    } else if (eq.kind === 'ebsRack') {
      // Early Bag Store steel rack uprights & header beams (orange industrial racking)
      for (const uOff of [-eq.length / 2, 0, eq.length / 2]) {
        for (const vOff of [-eq.width / 2, eq.width / 2]) {
          box(solid, eq.x + ec * uOff - es * vOff, eq.y + es * uOff + ec * vOff, ch, ch + 1.75, 0.09, 0.09, eq.heading, RACK_ORANGE, RACK_ORANGE);
        }
        box(solid, eq.x + ec * uOff, eq.y + es * uOff, ch + 1.62, ch + 1.75, 0.08, eq.width / 2, eq.heading, RACK_ORANGE, RACK_ORANGE);
      }
    } else if (eq.kind === 'pierIsland') {
      // Make-up pier steel island + overhead flight status header bar
      box(solid, eq.x, eq.y, ch, ch + eq.height, eq.length / 2, eq.width / 2, eq.heading, FRAME_STEEL, BENCH_STEEL);
      box(solid, eq.x, eq.y, ch + 2.35, ch + 2.75, 0.95, 0.12, eq.heading, DESK_DARK, SAFETY_YELLOW);
      for (const side of [-0.75, 0.75]) {
        box(solid, eq.x + ec * side, eq.y + es * side, ch + eq.height, ch + 2.35, 0.06, 0.06, eq.heading, FRAME_STEEL, FRAME_STEEL);
      }
    } else if (eq.kind === 'cartBay') {
      // Painted safety-yellow cart staging bay markings on the apron floor
      box(solid, eq.x, eq.y, ch, ch + 0.025, eq.length / 2, eq.width / 2, eq.heading, SAFETY_YELLOW, rgb(0x6d747b));
      for (const side of [-1, 1]) {
        box(solid, eq.x - es * side * (eq.width / 2), eq.y + ec * side * (eq.width / 2), ch, ch + 0.03, eq.length / 2, 0.08, eq.heading, SAFETY_YELLOW, SAFETY_YELLOW);
      }
    } else if (eq.kind === 'intakeDock') {
      box(solid, eq.x, eq.y, ch, ch + 0.72, eq.length / 2, eq.width / 2, eq.heading, FRAME_STEEL, BENCH_STEEL);
    }
  }
}

export function buildBaggageStatic(network: BaggageNetwork, _models: Models): BaggageStatic {
  const flat = flatMaterial();
  const glassMat = new THREE.MeshLambertMaterial({
    vertexColors: true,
    transparent: true,
    opacity: 0.36,
    side: THREE.DoubleSide,
    depthWrite: false,
  });

  // ---- 1. Departures cutaway: rear check-in collector conveyors + upper decline chute mouths ----
  const depSolid = new MeshBuilder();
  const depGlass = new MeshBuilder();
  for (const conv of network.checkins) {
    drawConveyor(depSolid, null, conv.collector, 0.42, conv.floorH, { supports: true });
    // Top half of the decline chute descending neatly down through the departures floor slab
    const chuteTop = conv.chute.pts.slice(0, 2);
    if (chuteTop.length === 2) {
      const a = chuteTop[0], b = chuteTop[1];
      const mid: Pt3 = { x: (a.x + b.x) * 0.5, y: (a.y + b.y) * 0.5, h: Math.max(conv.floorH - 0.6, (a.h + b.h) * 0.5) };
      drawConveyor(depSolid, depGlass, { pts: [a, mid], cum: [0, Math.hypot(mid.x - a.x, mid.y - a.y, mid.h - a.h)], length: Math.hypot(mid.x - a.x, mid.y - a.y, mid.h - a.h) }, 0.44, conv.floorH, { chuteGlass: true });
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

  // ---- 2. Arrivals cutaway: short inbound feeder belt segments behind each claimFeed hood ----
  const arrSolid = new MeshBuilder();
  for (const intake of network.claimIntakes) {
    const pts = intake.feeder.pts;
    if (pts.length >= 2) {
      const a = pts[pts.length - 2];
      const b = pts[pts.length - 1];
      const len = Math.hypot(b.x - a.x, b.y - a.y, b.h - a.h);
      drawConveyor(arrSolid, null, { pts: [a, b], cum: [0, len], length: len }, 0.42, Math.min(a.h, b.h) - 0.8, { supports: false });
    }
  }
  const arrivals = new THREE.Group();
  arrivals.name = 'baggage-arrivals-feeders';
  if (arrSolid.vertexCount > 0) arrivals.add(solidMesh(arrSolid, flat, 'baggage-claim-feeders'));

  // ---- 3. Baggage cutaway: all 5 SFO BHS halls + full chutes + trunks + inbound docks & feeders ----
  const bhsSolid = new MeshBuilder();
  const bhsGlass = new MeshBuilder();

  for (const hall of network.halls) {
    buildHallGeometry(hall, bhsSolid);
  }
  for (const conv of network.checkins) {
    drawConveyor(bhsSolid, null, conv.collector, 0.42, conv.floorH, { supports: false });
    drawConveyor(bhsSolid, bhsGlass, conv.chute, 0.44, 0.6, { supports: true, chuteGlass: true });
    drawConveyor(bhsSolid, null, conv.trunk, 0.44, 0.6, { supports: true });
  }
  for (const intake of network.claimIntakes) {
    // Apron-level inbound cart unloading bay pad + full feeder conveyor rising cleanly to the claim hood
    box(bhsSolid, intake.dockSpot.x, intake.dockSpot.y, 0.56, 0.62, 1.9, 1.2, intake.dockSpot.heading, SAFETY_YELLOW, rgb(0x697078));
    drawConveyor(bhsSolid, null, intake.feeder, 0.42, 0.6, { supports: true });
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

  return { departures, arrivals, baggage };
}
