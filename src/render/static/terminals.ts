// Terminal buildings from outside: curtain walls and roofs. The jet bridges are in bridges.ts.
// The walls are open where a jet bridge docks, and where a road runs through them: under the
// International Terminal's hall and across the domestic terminals' ground floors, a vehicle on the
// road passes through its wall, not into it; and a roof stops short of a road too near it, as a
// floor does (src/shared/paving.ts).

import * as THREE from 'three';
import { DEPARTURES_FLOOR_HEIGHT, type BridgeLine } from '../../shared/jet-bridge.ts';
import { gateOpenings, GATE_DOOR_HEIGHT } from '../../shared/gate-openings.ts';
import type { Building, Terminals } from '../../shared/layout.ts';
import { DECK_THICKNESS, VEHICLE, type Paving } from '../../shared/paving.ts';
import { MeshBuilder, fillPolygon, mergeOpenings, rgb, shade, wallPolygon, type Opening } from '../builder.ts';
import type { FacadeTextures } from '../textures.ts';
import type { NightGlow } from './buildings.ts';
import { PALETTE, solidMesh } from './common.ts';
import { buildInternationalRoof } from './international-roof.ts';
import { fillClear } from './split-floor.ts';

export const INTERNATIONAL_MAIN_HALL = 'International Terminal Main Hall';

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
export function buildTerminalShells(terminals: Terminals, facades: FacadeTextures, mainHallParts: readonly Building[] = [], bridges: readonly BridgeLine[] = [], paving?: Paving): TerminalShells {
  const shell = new THREE.Group();
  shell.name = 'terminal-shells';

  const glassMaterial = terminalGlazing(facades);
  const glows: NightGlow[] = [];
  const glass = new MeshBuilder();
  const trim = new MeshBuilder();
  const roofs = new MeshBuilder();
  const white = rgb(0xd6d9dc);
  const roofTone = rgb(0xb4b9bf);
  const terraceTone = shade(PALETTE.concrete, 1.08);
  const glassTone = rgb(0xffffff);
  // The doors the jet bridges dock at, cut at their thresholds' height.
  const doorHeight = DEPARTURES_FLOOR_HEIGHT;
  const doors = bridges.map((line) => line.threshold);
  // And the roads through them, worked out once for each edge, the walls along it sharing them.
  const portals = new Map<string, Opening[]>();
  const openings = (edge: [number, number, number, number]): Opening[] => {
    const key = edge.join(' ');
    let found = portals.get(key);
    if (!found) {
      const gates = gateOpenings(edge, doors).map(([from, to]): Opening => ({ from, to, bottom: doorHeight, top: doorHeight + GATE_DOOR_HEIGHT }));
      found = mergeOpenings([...gates, ...(paving ? roadPortals(paving, edge) : [])]);
      portals.set(key, found);
    }
    return found;
  };
  const drawShell = (b: Pick<Building, 'poly' | 'minHeight' | 'height'>, roofPoly = b.poly, roofHeight = b.height, parapet = 0.5, roofColour = roofTone): void => {
    const top = b.height;
    const base = b.minHeight ?? 0;
    const glazedTop = Math.max(base + 1, top - FASCIA);
    wallPolygon(glass, b.poly, base, glazedTop, glassTone, 1, openings);
    wallPolygon(trim, b.poly, glazedTop, top + parapet, white, 0, openings);
    // A roof as a floor is: none where a road runs too near it, as along the hall's west front,
    // where its podium's curved face reaches out over the departures curb's road.
    if (paving) fillClear(roofs, roofPoly, paving, roofHeight, 0, roofColour, 0);
    else fillPolygon(roofs, roofPoly, roofHeight, roofColour);
    if (base > 0.5) {
      // A bridge between buildings: close its underside so it is not hollow from below.
      wallPolygon(trim, b.poly, base - 0.6, base, white, 0, openings);
    }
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
          wallPolygon(trim, b.poly, 11.75, terrace, white, 0, openings);
        } else if ((part.minHeight ?? 0) === 13) {
          drawShell({ ...part, minHeight: terrace });
        } else drawShell(part);
      }
      const roof = buildInternationalRoof(hall, glassMaterial);
      shell.add(roof.group);
      glows.push({ material: roof.skylights, strength: 0.38 });
    } else drawShell(b);
  }
  const trimMaterial = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7, metalness: 0.05 });
  const roofMaterial = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, metalness: 0.05 });
  shell.add(solidMesh(glass, glassMaterial, 'terminal-glass'));
  shell.add(solidMesh(trim, trimMaterial, 'terminal-trim'));
  shell.add(solidMesh(roofs, roofMaterial, 'terminal-roofs'));

  glows.push({ material: glassMaterial, strength: 0.55 });
  return { shell, glows };
}
