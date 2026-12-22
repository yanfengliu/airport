// No two faces of the terminals' shells lie on top of each other. Two faces in one plane and facing
// the same way, cut into triangles differently, are drawn now one and now the other as the eye
// moves, and the wall flickers: the map has Boarding Area C inside Harvey Milk Terminal 1's outline,
// and the two drew their glass along the same 440 m of wall (docs/design/depth.md). The visual
// sweep's jump check (tools/visual/jumps.mjs) sees this on the screen, in the views it looks at;
// this looks at every face, from any view.
//
// The shells are built as the world builds them (src/render/world.ts), and every triangle of every
// mesh in them is set against every other near it in its plane: where two overlap by more than a few
// square centimetres, facing the same way (or either way, for a material drawn on both sides), they fight. Unless they look the same, of one colour in
// one untextured mesh: then whichever is drawn, the picture is the same.

import * as THREE from 'three';
import { expect, it, vi } from 'vitest';
import { buildTerminalShells, INTERNATIONAL_MAIN_HALL } from '../src/render/static/terminals.ts';
import { facadeTextures } from '../src/render/textures.ts';
import { mappedBuildings } from '../src/render/world.ts';
import { curbDecksOf } from '../src/shared/curb-decks.ts';
import { buildCurbDoors } from '../src/shared/curb-doors.ts';
import { bridgeLines } from '../src/shared/jet-bridge.ts';
import { pavingOf } from '../src/shared/paving.ts';
import { standInCanvases } from './helpers/canvas.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';

/** How far apart two faces may be and still be taken as one plane, metres. */
const SAME_PLANE = 0.005;
/** The side of the cells faces are sorted into to find those near each other, metres. */
const CELL = 8;
/** How much two faces in one plane may overlap before they fight, square metres: more than a sliver where they meet. */
const OVERLAP = 0.002;

interface Face {
  mesh: string;
  /** Its mesh's material has a texture, which two faces may lay differently. */
  mapped: boolean;
  /** Its mesh's material is drawn on both sides, so that it fights with a face back to back with it too. */
  both: boolean;
  n: THREE.Vector3;
  pts: THREE.Vector3[];
  /** Its corners' colours, as one string. */
  colour: string;
}

function facesOf(root: THREE.Object3D): Face[] {
  const faces: Face[] = [];
  root.updateMatrixWorld(true);
  root.traverse((o) => {
    if (!(o instanceof THREE.Mesh) || o instanceof THREE.InstancedMesh) return;
    const geometry = o.geometry as THREE.BufferGeometry;
    const pos = geometry.getAttribute('position');
    const index = geometry.getIndex();
    const count = index ? index.count : pos.count;
    const colours = geometry.getAttribute('color');
    const materials = (Array.isArray(o.material) ? o.material : [o.material]) as THREE.MeshStandardMaterial[];
    const mapped = materials.some((m) => !!m.map);
    const both = materials.some((m) => m.side === THREE.DoubleSide);
    const vertex = (k: number): number => (index ? index.getX(k) : k);
    const at = (k: number): THREE.Vector3 => new THREE.Vector3().fromBufferAttribute(pos, vertex(k)).applyMatrix4(o.matrixWorld);
    const tone = (k: number): string => (colours ? [colours.getX(vertex(k)), colours.getY(vertex(k)), colours.getZ(vertex(k))].map((c) => Math.round(c * 255)).join(' ') : '');
    for (let k = 0; k + 2 < count; k += 3) {
      const pts = [at(k), at(k + 1), at(k + 2)];
      const n = new THREE.Vector3().subVectors(pts[1], pts[0]).cross(new THREE.Vector3().subVectors(pts[2], pts[0]));
      const twiceArea = n.length();
      if (twiceArea < 1e-6) continue;
      n.divideScalar(twiceArea);
      faces.push({ mesh: o.name || o.type, mapped, both, n, pts, colour: [tone(k), tone(k + 1), tone(k + 2)].join(',') });
    }
  });
  return faces;
}

/** The area two triangles in one plane share: one clipped by the other's three sides, in the plane's own axes. */
function overlap(a: Face, b: Face): number {
  const u = new THREE.Vector3().crossVectors(a.n, Math.abs(a.n.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0)).normalize();
  const v = new THREE.Vector3().crossVectors(a.n, u);
  const flat = (f: Face): [number, number][] => {
    const p = f.pts.map((q) => [q.dot(u), q.dot(v)] as [number, number]);
    // Counter-clockwise, so "inside" is to the left of every side.
    const turn = (p[1][0] - p[0][0]) * (p[2][1] - p[0][1]) - (p[1][1] - p[0][1]) * (p[2][0] - p[0][0]);
    return turn < 0 ? [p[0], p[2], p[1]] : p;
  };
  let poly = flat(a);
  const clip = flat(b);
  for (let i = 0; i < 3 && poly.length; i += 1) {
    const [x0, y0] = clip[i];
    const [x1, y1] = clip[(i + 1) % 3];
    const side = (p: [number, number]): number => (x1 - x0) * (p[1] - y0) - (y1 - y0) * (p[0] - x0);
    const next: [number, number][] = [];
    for (let k = 0; k < poly.length; k += 1) {
      const p = poly[k];
      const q = poly[(k + 1) % poly.length];
      const sp = side(p);
      const sq = side(q);
      if (sp >= 0) next.push(p);
      if (sp >= 0 !== sq >= 0) {
        const t = sp / (sp - sq);
        next.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]);
      }
    }
    poly = next;
  }
  let area = 0;
  for (let k = 0; k < poly.length; k += 1) {
    const [x0, y0] = poly[k];
    const [x1, y1] = poly[(k + 1) % poly.length];
    area += x0 * y1 - x1 * y0;
  }
  return Math.abs(area) / 2;
}

/** How far a face's corners are from another's plane, at most, measured there and not from far off. */
function apart(f: Face, g: Face): number {
  return Math.max(...g.pts.map((p) => Math.abs(f.n.dot(new THREE.Vector3().subVectors(p, f.pts[0])))));
}

/** Pairs of faces that lie on top of each other: in one plane, facing one way, overlapping, looking different. */
function fighting(faces: readonly Face[]): string[] {
  // Sort the faces into cells by the box round each, to set each only against those near it.
  const cells = new Map<string, number[]>();
  faces.forEach((f, i) => {
    const lo = f.pts.reduce((m, p) => m.min(p), f.pts[0].clone()).divideScalar(CELL).floor();
    const hi = f.pts.reduce((m, p) => m.max(p), f.pts[0].clone()).divideScalar(CELL).floor();
    for (let x = lo.x; x <= hi.x; x += 1) for (let y = lo.y; y <= hi.y; y += 1) for (let z = lo.z; z <= hi.z; z += 1) {
      const key = `${x} ${y} ${z}`;
      const list = cells.get(key);
      if (list) list.push(i);
      else cells.set(key, [i]);
    }
  });
  const found: string[] = [];
  const seen = new Set<number>();
  for (const list of cells.values()) {
    for (let a = 0; a < list.length; a += 1) {
      for (let b = a + 1; b < list.length; b += 1) {
        const [i, j] = list[a] < list[b] ? [list[a], list[b]] : [list[b], list[a]];
        const pair = i * faces.length + j;
        if (seen.has(pair)) continue;
        seen.add(pair);
        const f = faces[i];
        const g = faces[j];
        const facing = f.both || g.both ? Math.abs(f.n.dot(g.n)) : f.n.dot(g.n);
        if (facing < 0.9999 || apart(f, g) > SAME_PLANE || apart(g, f) > SAME_PLANE) continue;
        if (f.mesh === g.mesh && !f.mapped && f.colour === g.colour) continue;
        const area = overlap(f, g);
        if (area <= OVERLAP) continue;
        const where = f.pts[0];
        found.push(`${f.mesh} & ${g.mesh} at ${where.x.toFixed(1)},${(-where.z).toFixed(1)} h ${where.y.toFixed(1)}: ${area.toFixed(3)} m²`);
      }
    }
  }
  return found;
}

it('draws no two faces of the terminals’ shells on top of each other', () => {
  const layout = loadLayoutFromDisk();
  standInCanvases();
  let shells: ReturnType<typeof buildTerminalShells>;
  try {
    const parts = mappedBuildings(layout).mainHallParts;
    const paving = pavingOf(layout.roads.edges);
    const hall = layout.terminals.buildings.findIndex((b) => b.name === INTERNATIONAL_MAIN_HALL);
    const curbDoors = buildCurbDoors(layout, curbDecksOf(layout, paving), new Map([[hall, parts]]), paving);
    shells = buildTerminalShells(layout.terminals, facadeTextures(), parts, bridgeLines(layout), paving, curbDoors);
  } finally {
    vi.unstubAllGlobals();
  }
  const faces = facesOf(shells.shell);
  // Look down through the join of the International podium levels at the south corner.
  // These parallel walls are a few centimetres apart. Removing the lower return
  // leaves sky visible between them even though no two faces overlap.
  const ray = new THREE.Raycaster(new THREE.Vector3(-1149.66, 11.41, 466.32), new THREE.Vector3(-1, -1, 0).normalize(), 0, 7.1);
  const hit = ray.intersectObject(shells.shell, true)[0];
  expect(hit?.object.name).toBe('terminal-trim');
  expect(hit.point.y).toBeCloseTo(6.41, 2);
  // The shells are all there to look at: glass, trim and roofs of every terminal.
  for (const name of ['terminal-glass', 'terminal-trim', 'terminal-roofs']) expect(faces.some((f) => f.mesh === name)).toBe(true);
  expect(faces.length).toBeGreaterThan(10_000);
  const found = fighting(faces);
  expect(found.slice(0, 40), `${found.length} pairs of faces lie on top of each other`).toEqual([]);
}, 120_000);
