// Rail: the AirTrain guideway, BART's aerial structure and the Caltrain corridor.

import * as THREE from 'three';
import type { Rail, RailStation } from '../../shared/layout.ts';
import { RAIL_PIER_SPACING, RAIL_WIDTH, type Carried } from '../../shared/piers.ts';
import { BURIED_BELOW, onViaduct, visibleRuns, type Portal } from '../../shared/rail-runs.ts';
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
  const group = new THREE.Group();
  group.name = 'rail';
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
        piers(columns, run, width, concrete, RAIL_PIER_SPACING, carried);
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
  for (const s of rail.stations) {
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

  const structureMaterial = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.88, metalness: 0 });
  group.add(solidMesh(structure, structureMaterial, 'rail-structures'));
  if (columns.vertexCount) group.add(solidMesh(columns, structureMaterial, 'rail-piers'));
  group.add(solidMesh(running, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, metalness: 0 }), 'rail-running', false));
  group.add(decalMesh(ballast, ORDER.roadCasing, decalMaterial(), 'rail-ballast'));
  group.add(decalMesh(steel, ORDER.road, decalMaterial(), 'rail-steel'));
  return group;
}
