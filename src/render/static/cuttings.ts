// The cuttings of the roads below the ground, drawn: the ground opened over each, its floor, its
// walls and the mouths of the tunnels. Where they are is worked out in shared/road-cuttings.ts.
//
// The ground is not cut. It is one sheet, and what is painted on it is many more, and cutting
// holes in all of them would be a great deal of geometry to get wrong. It is left undrawn over a
// cutting instead, by the stencil: before anything else is drawn, the cuttings' floors are drawn
// flat at the ground's height into the stencil alone, and the paving of roads that cross over a
// cutting on the ground is taken out of it again. The land, the water under it and what is painted
// on them (`ofTheGround` in common.ts) are then drawn only where the stencil is clear. A road's own
// paving and lines are not among those: in a cutting they lie below the ground and are seen
// through the opening, and on the ground over one they lie on the land that is left there.

import * as THREE from 'three';
import type { Cuttings } from '../../shared/road-cuttings.ts';
import { MeshBuilder, rgb, shade } from '../builder.ts';
import { OPENED, PALETTE, solidMesh } from './common.ts';

/** How far under the road its cutting's floor is laid, metres: the road is painted on it and is not to flicker against it. */
const UNDER = 0.04;
/** A tunnel's mouth is no higher than this, metres, and leaves this much wall over it at least. */
const MOUTH_HEIGHT = 5;
const LINTEL = 0.7;
/** How far in front of its wall a mouth is drawn, metres. */
const PROUD = 0.03;
/** How far down the dark under everything is, metres: what shows through a gap between two floors at different heights. */
const PIT = 16;

const FLOOR = shade(PALETTE.roadCasing, 0.9);
const WALL = PALETTE.concrete;
/** A wall is darker towards its foot. */
const FOOT = shade(PALETTE.concrete, 0.74);
const DARK = rgb(0x0b0c0e);

/** Drawn into the stencil and nowhere else, whatever is in front of it. */
export function mark(ref: number): THREE.Material {
  return new THREE.MeshBasicMaterial({
    colorWrite: false,
    depthWrite: false,
    depthTest: false,
    side: THREE.DoubleSide,
    stencilWrite: true,
    stencilFunc: THREE.AlwaysStencilFunc,
    stencilRef: ref,
    stencilZPass: THREE.ReplaceStencilOp,
  });
}

/** Triangles flat on the ground, drawn first of all: `order` is before everything that is seen. */
function marks(tris: readonly number[], stride: 6 | 9) {
  const b = new MeshBuilder();
  const step = stride / 3;
  for (let i = 0; i < tris.length; i += stride) b.tri(b.vertex(tris[i], tris[i + 1], 0, 0, 0, 1, DARK), b.vertex(tris[i + step], tris[i + step + 1], 0, 0, 0, 1, DARK), b.vertex(tris[i + 2 * step], tris[i + 2 * step + 1], 0, 0, 0, 1, DARK));
  return b;
}

function marked(b: MeshBuilder, ref: number, order: number, name: string): THREE.Mesh {
  const mesh = new THREE.Mesh(b.build(), mark(ref));
  mesh.name = name;
  mesh.renderOrder = order;
  mesh.matrixAutoUpdate = false;
  return mesh;
}

export function cuttingMeshes(cut: Cuttings) {
  if (!cut.floor.length) return null;
  const openings = marks(cut.floor, 9);
  const crossings = cut.over.length ? marks(cut.over, 6) : null;
  // ---- the floor ------------------------------------------------------------------------
  const floor = new MeshBuilder();
  const box = [Infinity, Infinity, -Infinity, -Infinity];
  for (let i = 0; i < cut.floor.length; i += 9) {
    const f = cut.floor;
    floor.tri(floor.vertex(f[i], f[i + 1], f[i + 2] - UNDER, 0, 0, 1, FLOOR), floor.vertex(f[i + 3], f[i + 4], f[i + 5] - UNDER, 0, 0, 1, FLOOR), floor.vertex(f[i + 6], f[i + 7], f[i + 8] - UNDER, 0, 0, 1, FLOOR));
    for (let k = 0; k < 9; k += 3) {
      box[0] = Math.min(box[0], f[i + k]);
      box[1] = Math.min(box[1], f[i + k + 1]);
      box[2] = Math.max(box[2], f[i + k]);
      box[3] = Math.max(box[3], f[i + k + 1]);
    }
  }

  // ---- the walls, each facing into its cutting ---------------------------------------------
  const walls = new MeshBuilder();
  for (let i = 0; i < cut.walls.length; i += 7) {
    const [ax, ay, az, bx, by, bz, top] = cut.walls.slice(i, i + 7);
    const length = Math.hypot(bx - ax, by - ay) || 1;
    // The cutting is on the left of the way the wall is given.
    const [nx, ny] = [-(by - ay) / length, (bx - ax) / length];
    // Up to the ground, or to the floor of a road that passes over, which is laid as far under its road as this one's is.
    const h = top < -1e-6 ? top - UNDER : top;
    walls.quad(walls.vertex(bx, by, bz - UNDER, nx, ny, 0, FOOT), walls.vertex(ax, ay, az - UNDER, nx, ny, 0, FOOT), walls.vertex(ax, ay, h, nx, ny, 0, WALL), walls.vertex(bx, by, h, nx, ny, 0, WALL));
  }

  // ---- the tunnels' mouths: the dark of the tunnel, just in front of the wall across its end --
  const mouths = new MeshBuilder();
  for (let i = 0; i < cut.mouths.length; i += 7) {
    const [x, y, z, dx, dy, half, top] = cut.mouths.slice(i, i + 7);
    const height = Math.min(MOUTH_HEIGHT, top - z - LINTEL);
    if (height < 1) continue;
    const [cx, cy] = [x - dx * PROUD, y - dy * PROUD];
    // Left and right as seen looking into the tunnel.
    const [lx, ly, rx, ry] = [cx - dy * half, cy + dx * half, cx + dy * half, cy - dx * half];
    mouths.quad(mouths.vertex(lx, ly, z - UNDER, -dx, -dy, 0, DARK), mouths.vertex(rx, ry, z - UNDER, -dx, -dy, 0, DARK), mouths.vertex(rx, ry, z + height, -dx, -dy, 0, DARK), mouths.vertex(lx, ly, z + height, -dx, -dy, 0, DARK));
  }

  // ---- and the dark under it all -----------------------------------------------------------
  const pit = new MeshBuilder();
  const [x0, y0, x1, y1] = [box[0] - 20, box[1] - 20, box[2] + 20, box[3] + 20];
  pit.quad(pit.vertex(x0, y0, -PIT, 0, 0, 1, DARK), pit.vertex(x1, y0, -PIT, 0, 0, 1, DARK), pit.vertex(x1, y1, -PIT, 0, 0, 1, DARK), pit.vertex(x0, y1, -PIT, 0, 0, 1, DARK));
  return { openings, crossings, floor, walls, mouths, pit };
}

export function buildCuttings(cut: Cuttings): THREE.Group {
  return drawCuttings(cuttingMeshes(cut));
}

export function drawCuttings(meshes: ReturnType<typeof cuttingMeshes>): THREE.Group {
  const group = new THREE.Group();
  group.name = 'cuttings';
  if (!meshes) return group;

  const { openings, crossings, floor, walls, mouths, pit } = meshes;
  group.add(marked(openings, OPENED, -1000, 'cutting-openings'));
  if (crossings) group.add(marked(crossings, 0, -999, 'cutting-crossings'));
  group.add(solidMesh(floor, new THREE.MeshLambertMaterial({ vertexColors: true }), 'cutting-floors', false));
  group.add(solidMesh(walls, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, metalness: 0 }), 'cutting-walls'));
  group.add(solidMesh(mouths, new THREE.MeshBasicMaterial({ vertexColors: true }), 'tunnel-mouths', false));
  group.add(solidMesh(pit, new THREE.MeshBasicMaterial({ vertexColors: true }), 'cutting-pit', false));
  return group;
}
