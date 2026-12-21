// Terminal buildings from outside: curtain walls and roofs. The jet bridges are in bridges.ts.
// The walls are open where a jet bridge docks, and where a road runs through them: under the
// International Terminal's hall and across the domestic terminals' ground floors, a vehicle on the
// road passes through its wall, not into it; and a roof stops short of a road too near it, as a
// floor does (src/shared/paving.ts). No wall or roof is drawn over another (sharedWalls, and the
// roofs at the end of the shells).

import * as THREE from 'three';
import { boxesOverlap } from '../../shared/convex.ts';
import { CURB_DOOR_HALF, CURB_DOOR_HEIGHT, curbDoorOpenings, type CurbDoor } from '../../shared/curb-doors.ts';
import { DEPARTURES_FLOOR_HEIGHT, type BridgeLine } from '../../shared/jet-bridge.ts';
import { gateOpenings, GATE_DOOR_HEIGHT } from '../../shared/gate-openings.ts';
import type { Building, PolygonData, Terminals } from '../../shared/layout.ts';
import { DECK_THICKNESS, VEHICLE, type Paving } from '../../shared/paving.ts';
import { MeshBuilder, box, fillPolygon, rgb, shade, wallEdges, wallPolygon, type Opening, type RGB } from '../builder.ts';
import type { FacadeTextures } from '../textures.ts';
import { fillWithin } from './arrivals-floor.ts';
import type { NightGlow } from './buildings.ts';
import { PALETTE, solidMesh } from './common.ts';
import { buildInternationalRoof, curtainWallOutline } from './international-roof.ts';
import { boxOf, fillClear, trianglesOf } from './split-floor.ts';

export const INTERNATIONAL_MAIN_HALL = 'International Terminal Main Hall';

/** How near two walls' lines may be to be taken as one, metres, and how far they must run together. */
const ONE_LINE = 0.05;
/** How far from parallel two walls' lines may be to be taken as one: the sine of the angle between them. */
const PARALLEL = 0.01;

/** A band of wall a shell draws up its outline, from `h0` to `h1` metres. */
interface WallBand {
  builder: MeshBuilder;
  h0: number;
  h1: number;
  colour: RGB;
  uv: number;
}

/**
 * A shell's walls, gathered to be drawn once every shell's are: its outline and the bands up it.
 * `standsFrom`, in place of bands, for walls drawn elsewhere that stand along the outline from
 * that height up, as the ticket hall's curtain wall does on its podium: the walls here leave them room.
 */
interface ShellWalls {
  poly: PolygonData;
  bands: WallBand[];
  standsFrom?: number;
}

/**
 * Where edge `f` runs along edge `e` the same way, within `ONE_LINE` of its line where the two run
 * together: from and to as parts of `e`, or null. Run the other way, the two are back to back, each
 * hidden from the other's side.
 */
function alongside(e: readonly number[], f: readonly number[]): [number, number] | null {
  const [x0, y0, x1, y1] = e;
  const len = Math.hypot(x1 - x0, y1 - y0);
  const fLen = Math.hypot(f[2] - f[0], f[3] - f[1]);
  if (len < ONE_LINE || fLen < ONE_LINE) return null;
  const ux = (x1 - x0) / len;
  const uy = (y1 - y0) / len;
  const vx = (f[2] - f[0]) / fLen;
  const vy = (f[3] - f[1]) / fLen;
  if (ux * vx + uy * vy <= 0 || Math.abs(ux * vy - uy * vx) > PARALLEL) return null;
  const t0 = ((f[0] - x0) * ux + (f[1] - y0) * uy) / len;
  const t1 = ((f[2] - x0) * ux + (f[3] - y0) * uy) / len;
  const from = Math.max(0, t0);
  const to = Math.min(1, t1);
  if ((to - from) * len <= ONE_LINE) return null;
  // How far `f` is off the line of `e` where they begin and end running together.
  const off = (t: number): number => {
    const s = (t - t0) / (t1 - t0);
    const x = f[0] + (f[2] - f[0]) * s;
    const y = f[1] + (f[3] - f[1]) * s;
    return Math.abs((x - x0) * uy - (y - y0) * ux);
  };
  return off(from) <= ONE_LINE && off(to) <= ONE_LINE ? [from, to] : null;
}

/**
 * The openings each shell's walls leave for another's along the same line, facing the same way,
 * by the edge they are on. Two walls in one plane, cut into triangles differently, are drawn now
 * one and now the other as the eye moves, and the wall flickers: the map has Boarding Area C inside
 * Harvey Milk Terminal 1's outline, their walls along the same 440 m, and the International
 * Terminal's podium in storeys, one on another, each storey's parapet over the underside of the
 * next. Where two run together, the shell whose walls reach higher draws them, and the other is
 * open over the heights the two share; of two that reach as high, the first draws them.
 */
function sharedWalls(walls: readonly ShellWalls[]): Map<string, Opening[]>[] {
  const span = walls.map((w): [number, number] => w.standsFrom !== undefined
    ? [w.standsFrom, Infinity]
    : [Math.min(...w.bands.map((b) => b.h0)), Math.max(...w.bands.map((b) => b.h1))]);
  const edges = walls.map((w) => wallEdges(w.poly).flat());
  const boxes = walls.map((w) => {
    const [x0, y0, x1, y1] = boxOf(w.poly);
    return [x0 - ONE_LINE, y0 - ONE_LINE, x1 + ONE_LINE, y1 + ONE_LINE];
  });
  const out = walls.map(() => new Map<string, Opening[]>());
  for (let i = 0; i < walls.length; i += 1) {
    if (walls[i].standsFrom !== undefined) continue;
    for (let j = 0; j < walls.length; j += 1) {
      const draws = span[j][1] > span[i][1] || (span[j][1] === span[i][1] && j < i);
      if (i === j || !draws || !boxesOverlap(boxes[i], boxes[j])) continue;
      const bottom = Math.max(span[i][0], span[j][0]);
      const top = Math.min(span[i][1], span[j][1]);
      if (top <= bottom) continue;
      for (const e of edges[i]) {
        for (const f of edges[j]) {
          const along = alongside(e, f);
          if (!along) continue;
          const key = e.join(' ');
          const list = out[i].get(key);
          const open = { from: along[0], to: along[1], bottom, top };
          if (list) list.push(open);
          else out[i].set(key, [open]);
        }
      }
    }
  }
  return out;
}

const FASCIA = 1.6;
/** How far either side of a road's paving a wall is opened for it, metres: past its deck's sides and parapets. */
const PORTAL_SIDE = 0.6;
/** How far over the tallest vehicle a wall is opened for a road, metres. */
const PORTAL_HEADROOM = 0.5;
/** How finely a wall is looked along for the roads through it, metres. */
const PORTAL_STEP = 0.25;

/**
 * The openings a wall along an edge needs for the roads through it: where the paving is within
 * `PORTAL_SIDE` of it, open from under the road's deck to over the tallest vehicle on it.
 */
export function roadPortals(paving: Paving, edge: [number, number, number, number]): Opening[] {
  const [x0, y0, x1, y1] = edge;
  const n = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) / PORTAL_STEP));
  const out: Opening[] = [];
  let open: Opening | null = null;
  for (let k = 0; k <= n; k += 1) {
    const t = k / n;
    const h = paving.heights(x0 + (x1 - x0) * t, y0 + (y1 - y0) * t, PORTAL_SIDE);
    if (!h) {
      // Open half a step on past the last point the road is by.
      if (open) out.push({ ...open, to: Math.min(1, open.to + 0.5 / n) });
      open = null;
      continue;
    }
    const [bottom, top] = [h.line - DECK_THICKNESS, h.surface + VEHICLE + PORTAL_HEADROOM];
    if (open) Object.assign(open, { to: t, bottom: Math.min(open.bottom, bottom), top: Math.max(open.top, top) });
    else open = { from: Math.max(0, t - 0.5 / n), to: t, bottom, top };
  }
  if (open) out.push(open);
  return out;
}

export interface TerminalShells {
  /** Walls and roofs: hidden in cut-away view so the floors inside can be seen. */
  shell: THREE.Group;
  glows: NightGlow[];
}

export function terminalGlazing(facades: FacadeTextures): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    vertexColors: true,
    map: facades.glass,
    emissiveMap: facades.glassLit,
    emissive: 0xffffff,
    emissiveIntensity: 0,
    roughness: 0.22,
    metalness: 0.35,
    envMapIntensity: 1.3,
  });
}

/** `paving`: the roads' (src/shared/paving.ts), for the walls to be opened where they run through them. */
export function buildTerminalShells(
  terminals: Terminals,
  facades: FacadeTextures,
  mainHallParts: readonly Building[] = [],
  bridges: readonly BridgeLine[] = [],
  paving?: Paving,
  curbDoors: readonly CurbDoor[] = [],
): TerminalShells {
  return drawTerminals(terminalMeshes(terminals, mainHallParts, bridges, paving, curbDoors), facades);
}

export function terminalMeshes(
  terminals: Terminals, mainHallParts: readonly Building[], bridges: readonly BridgeLine[],
  paving: Paving | undefined, curbDoors: readonly CurbDoor[],
) {
  const halls: Building[] = [];
  const glass = new MeshBuilder();
  const trim = new MeshBuilder();
  const roofs = new MeshBuilder();
  const vestibules = new MeshBuilder();
  const white = rgb(0xd6d9dc);
  const roofTone = rgb(0xb4b9bf);
  const terraceTone = shade(PALETTE.concrete, 1.08);
  const glassTone = rgb(0xffffff);
  const doorFrameTone = rgb(0x3a4048);
  const lobbyBack = rgb(0x232830);
  const lobbyFloor = rgb(0x8e8d87);
  // The doors the jet bridges dock at, cut at their thresholds' height.
  const doorHeight = DEPARTURES_FLOOR_HEIGHT;
  const doors = bridges.map((line) => line.threshold);
  // Track exact cut points on the shell walls for each curb door so portal frames sit flush even on
  // curved or polygonal vestibules (such as the International Terminal's five glass drums).
  const doorCuts = curbDoors.map(() => [] as [number, number][]);
  const curbByHeight = new Map<number, { index: number; x: number; y: number }[]>();
  curbDoors.forEach((d, index) => {
    let list = curbByHeight.get(d.height);
    if (!list) curbByHeight.set(d.height, (list = []));
    list.push({ index, x: d.shellX, y: d.shellY });
  });
  // And the roads through them, worked out once for each edge, the walls along it sharing them.
  const portals = new Map<string, Opening[]>();
  const openings = (edge: [number, number, number, number]): Opening[] => {
    const key = edge.join(' ');
    let found = portals.get(key);
    if (!found) {
      const gates = gateOpenings(edge, doors).map(([from, to]): Opening => ({ from, to, bottom: doorHeight, top: doorHeight + GATE_DOOR_HEIGHT }));
      const entrances: Opening[] = [];
      const [x0, y0, x1, y1] = edge;
      for (const [h, list] of curbByHeight) {
        for (const item of list) {
          for (const [from, to] of curbDoorOpenings(edge, [item])) {
            entrances.push({ from, to, bottom: h - 0.06, top: h + CURB_DOOR_HEIGHT });
            if (from > 1e-4) doorCuts[item.index].push([x0 + (x1 - x0) * from, y0 + (y1 - y0) * from]);
            if (to < 1 - 1e-4) doorCuts[item.index].push([x0 + (x1 - x0) * to, y0 + (y1 - y0) * to]);
          }
        }
      }
      found = [...gates, ...entrances, ...(paving ? roadPortals(paving, edge) : [])];
      portals.set(key, found);
    }
    return found;
  };
  // The walls and roofs are gathered as the shells are, and drawn once all are, so that none is
  // drawn over another.
  const walls: ShellWalls[] = [];
  const roofsToLay: { poly: PolygonData; h: number; colour: RGB }[] = [];
  const drawShell = (b: Pick<Building, 'poly' | 'minHeight' | 'height'>, roofPoly = b.poly, roofHeight = b.height, parapet = 0.5, roofColour = roofTone): void => {
    const top = b.height;
    const base = b.minHeight ?? 0;
    const glazedTop = Math.max(base + 1, top - FASCIA);
    const bands: WallBand[] = [
      { builder: glass, h0: base, h1: glazedTop, colour: glassTone, uv: 1 },
      { builder: trim, h0: glazedTop, h1: top + parapet, colour: white, uv: 0 },
    ];
    // A bridge between buildings: close its underside so it is not hollow from below.
    if (base > 0.5) bands.push({ builder: trim, h0: base - 0.6, h1: base, colour: white, uv: 0 });
    walls.push({ poly: b.poly, bands });
    roofsToLay.push({ poly: roofPoly, h: roofHeight, colour: roofColour });
  };
  for (const b of terminals.buildings) {
    if (b.name === INTERNATIONAL_MAIN_HALL && mainHallParts.length) {
      // The map has each storey of the podium, its two shoulders, office block and ticket hall.
      // Their individual outlines leave the spaces under the elevated decks open. The Level 2
      // podium (7..13 m in OSM) overhangs the departures curb; trim its walls to sit beneath
      // the 11.8 m sidewalk kerb and seat the Level 3 terrace and facade flush with the 12.2 m
      // check-in floor.
      const hall = mainHallParts.reduce((tallest, p) => p.height > tallest.height ? p : tallest);
      const terrace = 12.18;
      for (const part of mainHallParts) {
        if (part === hall) continue;
        if ((part.minHeight ?? 0) === 7 && part.height === 13) {
          drawShell({ ...part, height: 11.75 }, b.poly, terrace, 0, terraceTone);
          walls.push({ poly: b.poly, bands: [{ builder: trim, h0: 11.75, h1: terrace, colour: white, uv: 0 }] });
        } else if ((part.minHeight ?? 0) === 13) {
          drawShell({ ...part, minHeight: terrace });
        } else drawShell(part);
      }
      halls.push(hall);
      walls.push({ poly: curtainWallOutline(hall), bands: [], standsFrom: hall.minHeight ?? 0 });
    } else drawShell(b);
  }
  const yielded = sharedWalls(walls);
  walls.forEach((w, i) => {
    const holes = (edge: [number, number, number, number]): Opening[] => {
      const more = yielded[i].get(edge.join(' '));
      return more ? [...openings(edge), ...more] : openings(edge);
    };
    for (const band of w.bands) wallPolygon(band.builder, w.poly, band.h0, band.h1, band.colour, band.uv, holes);
  });
  // A roof as a floor is: none where a road runs too near it, as along the hall's west front, where
  // its podium's curved face reaches out over the departures curb's road. And none where an earlier
  // one lies at its height, as where Terminals 1, 2 and 3's outlines overlap.
  roofsToLay.forEach((r, i) => {
    const box = boxOf(r.poly);
    const minus = roofsToLay.slice(0, i)
      .filter((o) => o.h === r.h && boxesOverlap(box, boxOf(o.poly)))
      .flatMap((o) => trianglesOf(o.poly).filter((t) => boxesOverlap(box, [Math.min(t[0], t[2], t[4]), Math.min(t[1], t[3], t[5]), Math.max(t[0], t[2], t[4]), Math.max(t[1], t[3], t[5])])));
    if (paving) fillClear(roofs, r.poly, paving, r.h, 0, r.colour, 0, minus);
    else if (minus.length) fillWithin(roofs, r.poly, [box], r.h, r.colour, 0, minus);
    else fillPolygon(roofs, r.poly, r.h, r.colour);
  });
  // Architectural portal frames and recessed shaded vestibule alcoves behind every curbside
  // entrance door so roofs-on views read as real open doorways without showing hollow ground inside.
  curbDoors.forEach((d, index) => {
    const heading = Math.atan2(d.ny, d.nx);
    const tx = -d.ny;
    const ty = d.nx;
    // Measure any inward setback and actual chord width where the shell cuts back from a drum corner.
    let setback = 0;
    let maxSide = 0;
    for (const [px, py] of doorCuts[index]) {
      const back = (d.shellX - px) * d.nx + (d.shellY - py) * d.ny;
      if (back > setback && back < 1.3) setback = back;
      const side = Math.abs((px - d.shellX) * tx + (py - d.shellY) * ty);
      if (side > maxSide && side <= CURB_DOOR_HALF + 0.05) maxSide = side;
    }
    const frameHalf = maxSide > 0.6 ? maxSide : CURB_DOOR_HALF;
    const fx = d.shellX - d.nx * setback;
    const fy = d.shellY - d.ny * setback;
    const h0 = d.height;
    const h1 = h0 + CURB_DOOR_HEIGHT;
    const jambHalf = 0.09;
    const depth = 1.6;
    // Left and right dark aluminum jambs, strictly outside the clear walk-through width.
    for (const s of [-1, 1]) {
      const jx = fx + tx * (frameHalf - jambHalf) * s;
      const jy = fy + ty * (frameHalf - jambHalf) * s;
      box(trim, jx, jy, h0, h1 + 0.18, 0.14, jambHalf, heading, doorFrameTone, doorFrameTone);
    }
    // Transom header bar across the top of the doorway.
    box(trim, fx, fy, h1, h1 + 0.2, 0.16, frameHalf, heading, doorFrameTone, doorFrameTone);
    // Recessed dark interior vestibule box (1.6 m deep inward along -n, hidden when roofs come off).
    const cx = fx - d.nx * (depth / 2 + 0.08);
    const cy = fy - d.ny * (depth / 2 + 0.08);
    const innerHalf = frameHalf - 0.1;
    box(vestibules, cx, cy, h0 - 0.04, h0 + 0.04, depth / 2, innerHalf, heading, lobbyFloor, lobbyFloor);
    box(vestibules, cx, cy, h1 - 0.04, h1 + 0.06, depth / 2, innerHalf, heading, lobbyBack, lobbyBack);
    // The sides stand on the floor and meet the ceiling, their fronts flush with theirs, not over them.
    for (const s of [-1, 1]) {
      box(vestibules, cx + tx * innerHalf * s, cy + ty * innerHalf * s, h0 + 0.04, h1 - 0.04, depth / 2, 0.06, heading, lobbyBack, lobbyBack);
    }
    // And the back between the sides, its ends against theirs, not in the plane of the floor's and ceiling's.
    const bx = fx - d.nx * (depth + 0.08);
    const by = fy - d.ny * (depth + 0.08);
    box(vestibules, bx, by, h0, h1, 0.06, innerHalf - 0.06, heading, lobbyBack, lobbyBack);
  });
  return { glass, trim, roofs, vestibules, halls };
}

export function drawTerminals({ glass, trim, roofs, vestibules, halls }: ReturnType<typeof terminalMeshes>, facades: FacadeTextures): TerminalShells {
  const shell = new THREE.Group();
  shell.name = 'terminal-shells';
  const glassMaterial = terminalGlazing(facades);
  const glows: NightGlow[] = [];
  for (const hall of halls) {
    const roof = buildInternationalRoof(hall, glassMaterial);
    shell.add(roof.group);
    glows.push({ material: roof.skylights, strength: 0.38 });
  }
  const trimMaterial = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7, metalness: 0.05 });
  const roofMaterial = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, metalness: 0.05 });
  shell.add(solidMesh(glass, glassMaterial, 'terminal-glass'));
  shell.add(solidMesh(trim, trimMaterial, 'terminal-trim'));
  shell.add(solidMesh(roofs, roofMaterial, 'terminal-roofs'));
  if (vestibules.vertexCount) {
    const vestMaterial = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0 });
    shell.add(solidMesh(vestibules, vestMaterial, 'terminal-vestibules', false));
  }

  glows.push({ material: glassMaterial, strength: 0.55 });
  return { shell, glows };
}
