// Rail: the AirTrain guideway, BART's aerial structure and the Caltrain corridor.

import * as THREE from 'three';
import type { Rail, RailStation } from '../../shared/layout.ts';
import { RAIL_PIER_SPACING, RAIL_WIDTH, type Carried } from '../../shared/piers.ts';
import { BURIED_BELOW, onViaduct, visibleRuns, type Portal } from '../../shared/rail-runs.ts';
import { airTrainRoutes } from '../../sim/transit/routes.ts';
import { PLATFORM_BACK, PLATFORM_EDGE, SHUTTLE_FLOOR, platformPose, underRailLights } from '../airtrain-platform.ts';
import { MeshBuilder, box, ribbon, rgb, type RGB } from '../builder.ts';
import { ORDER, PALETTE, decalMaterial, decalMesh, solidMesh } from './common.ts';
import { deck, piers } from './structures.ts';

/** A tunnel mouth's headwall, metres above the ground, and the dark of the tunnel in it. */
const PORTAL_HEIGHT = 5.4;
const TUNNEL_DARK = rgb(0x1b1d20);

export { visibleRuns, type Portal };

/**
 * A tunnel's mouth where track goes into the ground: a concrete headwall across it with the dark
 * of the tunnel in it, and wing walls either side of the track coming down to it.
 */
function portalAt(builder: MeshBuilder, p: Portal, width: number, concrete: RGB): void {
  const heading = Math.atan2(p.uy, p.ux);
  const [nx, ny] = [-p.uy, p.ux];
  box(builder, p.x + p.ux * 0.7, p.y + p.uy * 0.7, BURIED_BELOW, PORTAL_HEIGHT, 0.6, width / 2 + 1.8, heading, concrete, concrete);
  box(builder, p.x + p.ux * 0.06, p.y + p.uy * 0.06, BURIED_BELOW, PORTAL_HEIGHT - 1.1, 0.03, width / 2 + 0.3, heading, TUNNEL_DARK, TUNNEL_DARK);
  for (const side of [-1, 1]) {
    const across = side * (width / 2 + 1.2);
    box(builder, p.x - p.ux * 3.5 + nx * across, p.y - p.uy * 3.5 + ny * across, BURIED_BELOW, 1.6, 3.5, 0.3, heading, concrete, concrete);
  }
}

/** Direction of the nearest piece of track of a station's own kind. */
function trackHeading(rail: Rail, station: RailStation): number {
  let best = Infinity;
  let heading = 0;
  for (const line of rail.lines) {
    if (line.kind !== station.kind) continue;
    for (let i = 3; i < line.pts.length; i += 3) {
      const mx = (line.pts[i - 3] + line.pts[i]) / 2;
      const my = (line.pts[i - 2] + line.pts[i + 1]) / 2;
      const d = Math.hypot(mx - station.x, my - station.y);
      if (d < best) {
        best = d;
        heading = Math.atan2(line.pts[i + 1] - line.pts[i - 2], line.pts[i] - line.pts[i - 3]);
      }
    }
  }
  return heading;
}

/** The railways; `carried` says where a building carries a viaduct, so that no pier stands there. */
export function buildRail(rail: Rail, carried: Carried = () => false): THREE.Group {
  return drawRail(railMeshes(rail, carried));
}

export function railMeshes(rail: Rail, carried: Carried) {
  const structure = new MeshBuilder();
  const columns = new MeshBuilder();
  const running = new MeshBuilder();
  const ballast = new MeshBuilder();
  const steel = new MeshBuilder();
  const concrete = PALETTE.concrete;
  const guideway = rgb(0x55585c);
  const gravel = rgb(0x7a7468);
  const railTone = rgb(0x9da3a8);

  for (const line of rail.lines) {
    const width = RAIL_WIDTH[line.kind];
    for (const { pts: run, portals } of visibleRuns(line.pts)) {
      for (const p of portals) portalAt(structure, p, width, concrete);
      if (onViaduct(run)) {
        deck(structure, run, width, concrete, 0.55);
        piers(columns, run, width, concrete, RAIL_PIER_SPACING, carried, undefined, structure);
        ribbon(running, run, 3, width, guideway, { lift: 0.1 });
      } else {
        ribbon(ballast, run, 3, width, gravel);
        ribbon(steel, run, 3, 0.16, railTone, { offset: 0.72 });
        ribbon(steel, run, 3, 0.16, railTone, { offset: -0.72 });
      }
    }
  }

  // Stations: platforms either side of the tracks under a canopy, open at the sides.
  const canopyTone = rgb(0xdfe3e6);
  const platformTone = rgb(0xb9bbb8);
  // One platform for each direction of service. The canopy covers the back of the platform
  // so people can see the train and the doors from above as well as from across the track.
  const platforms = new MeshBuilder();
  const lamps = new MeshBuilder();
  const served = new Set<string>();
  const frame = rgb(0x425366);
  const edge = rgb(0xf1c450);
  for (const { route } of airTrainRoutes(rail)) {
    const stripe = rgb(route.id.includes('Red') ? 0xad3742 : 0x2578b1);
    for (const stop of route.stops) {
      served.add(stop.name);
      for (let car = 0; car < route.cars; car += 1) {
        const { x, y, z, heading } = platformPose(route, stop, car);
        const c = Math.cos(heading), s = Math.sin(heading);
        const part = (along: number, across: number, low: number, high: number, length: number, width: number, tone: RGB) => {
          box(platforms, x + c * along + s * across, y + s * along - c * across, z + SHUTTLE_FLOOR + low, z + SHUTTLE_FLOOR + high, length / 2, width / 2, heading, tone, tone);
        };
        const l = route.carLength;
        const strip = PLATFORM_BACK - 2.14;
        box(lamps, x + s * strip, y - c * strip, z + SHUTTLE_FLOOR + 3.32, z + SHUTTLE_FLOOR + 3.39, l * 0.29, 0.07, heading, canopyTone, canopyTone);
        part(0, (PLATFORM_EDGE + PLATFORM_BACK) / 2, -1.1, 0, l, PLATFORM_BACK - PLATFORM_EDGE, platformTone);
        part(0, PLATFORM_EDGE + 0.29, 0, 0.018, l, 0.21, edge);
        part(0, PLATFORM_BACK - 0.14, 0, 0.18, l, 0.14, frame);
        for (const h of [0.56, 1.03]) part(0, PLATFORM_BACK - 0.14, h, h + 0.06, l, 0.08, frame);
        for (let post = 0; post < 5; post += 1) {
          part(l * (post / 5 - 0.5), PLATFORM_BACK - 0.14, 0.18, 1.03, 0.07, 0.07, frame);
        }
        part(0, PLATFORM_BACK - 1, 3.55, 3.78, l, 2.35, canopyTone);
        part(0, PLATFORM_BACK - 2.17, 3.39, 3.6, l, 0.09, stripe);
        for (const end of [-1, 1]) {
          part(end * l * 0.32, PLATFORM_BACK - 0.6, 0, 3.55, 0.24, 0.25, frame);
          part(end * l * 0.32, PLATFORM_BACK - 1.1, 3.32, 3.55, 0.24, 1.87, frame);
        }
      }
    }
  }
  for (const s of rail.stations) {
    if (s.kind === 'airtrain' && served.has(s.name)) continue;
    const heading = trackHeading(rail, s);
    const length = s.kind === 'airtrain' ? 34 : s.kind === 'bart' ? 110 : 120;
    const halfWidth = s.kind === 'airtrain' ? 9 : 11;
    const z = Math.max(0, s.z);
    const nx = -Math.sin(heading);
    const ny = Math.cos(heading);
    // The roof clears the highest track under it: a line climbing away from the platforms must not
    // come up through it.
    let under = z;
    for (const line of rail.lines) {
      if (line.kind !== s.kind) continue;
      for (let i = 0; i < line.pts.length; i += 3) {
        const dx = line.pts[i] - s.x;
        const dy = line.pts[i + 1] - s.y;
        if (Math.abs(dx * Math.cos(heading) + dy * Math.sin(heading)) <= length / 2 + 4 && Math.abs(dx * nx + dy * ny) <= halfWidth + 2) under = Math.max(under, line.pts[i + 2]);
      }
    }
    const roof = Math.max(z + 5.6, under + 5.0);
    for (const side of [1, -1]) {
      const ox = nx * side * (halfWidth - 2.2);
      const oy = ny * side * (halfWidth - 2.2);
      box(structure, s.x + ox, s.y + oy, Math.max(0, z - 1.2), z + 1.05, length / 2, 2.2, heading, platformTone, platformTone);
      if (s.kind !== 'caltrain') {
        for (const along of [-0.42, -0.14, 0.14, 0.42]) {
          box(structure, s.x + ox + Math.cos(heading) * length * along, s.y + oy + Math.sin(heading) * length * along, z + 1.05, roof, 0.22, 0.22, heading, canopyTone, canopyTone);
        }
      }
    }
    if (s.kind !== 'caltrain') box(structure, s.x, s.y, roof, roof + 0.6, length / 2 + 2, halfWidth + 1, heading, canopyTone, canopyTone);
  }

  return { structure, columns, running, ballast, steel, platforms, lamps };
}

export function drawRail({ structure, columns, running, ballast, steel, platforms, lamps }: ReturnType<typeof railMeshes>): THREE.Group {
  const group = new THREE.Group();
  group.name = 'rail';
  if (platforms.vertexCount) {
    const lit = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.88 });
    underRailLights(lit, 0.085);
    group.add(solidMesh(platforms, lit, 'rail-platforms'));
    group.add(solidMesh(lamps, new THREE.MeshBasicMaterial({ color: 0xfff3dd, toneMapped: false }), 'rail-platform-lamps', false));
  }
  const structureMaterial = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.88, metalness: 0 });
  group.add(solidMesh(structure, structureMaterial, 'rail-structures'));
  if (columns.vertexCount) group.add(solidMesh(columns, structureMaterial, 'rail-piers'));
  group.add(solidMesh(running, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, metalness: 0 }), 'rail-running', false));
  group.add(decalMesh(ballast, ORDER.roadCasing, decalMaterial(), 'rail-ballast'));
  group.add(decalMesh(steel, ORDER.road, decalMaterial(), 'rail-steel'));
  return group;
}
