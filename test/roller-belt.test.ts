// The light roller belt every belt of the baggage system is drawn with (src/render/static/roller-belt.ts),
// on small paths: a straight run, a smoothed bend and a sharp corner. It is held to a budget a metre
// (the Polyfork model bent along every belt came to 5.6 million triangles, and the first look inside
// the terminals waited seconds for them: the owner, 9 December), to its width round a bend, to faces
// that face out, where only their fronts are drawn, and to the model's colours.

import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { buildPath3D, smoothPath3D, type Path3D } from '../src/shared/baggage-network.ts';
import { MeshBuilder } from '../src/render/builder.ts';
import { BELT_PART, beltLook, rollerBelt } from '../src/render/static/roller-belt.ts';
import { loadModelsFromDisk } from './helpers/models.ts';

const look = beltLook(undefined);
const W = 1.2;
const H = 1;
const { surface, roller, channel, rail, post } = BELT_PART;

interface Tri { c: THREE.Vector3; n: THREE.Vector3; corners: THREE.Vector3[] }

/** A builder's triangles in map coordinates (x east, y north, h up), each with its centre and the normal its winding gives. */
function trianglesOf(b: MeshBuilder): Tri[] {
  const g = b.build();
  const p = g.getAttribute('position');
  const index = g.getIndex()!;
  // The builder keeps (x, h, -y), a turn of the map's axes, so a winding faces the same way in both.
  const at = (i: number): THREE.Vector3 => new THREE.Vector3(p.getX(i), -p.getZ(i), p.getY(i));
  const out: Tri[] = [];
  for (let k = 0; k < index.count; k += 3) {
    const corners = [at(index.getX(k)), at(index.getX(k + 1)), at(index.getX(k + 2))];
    const n = new THREE.Vector3().subVectors(corners[1], corners[0]).cross(new THREE.Vector3().subVectors(corners[2], corners[0])).normalize();
    out.push({ c: corners[0].clone().add(corners[1]).add(corners[2]).divideScalar(3), n, corners });
  }
  return out;
}

/** Distance across from a point to the nearest piece of a path's line, in plan. */
function across(path: Path3D, x: number, y: number): number {
  let best = Infinity;
  for (let i = 1; i < path.pts.length; i += 1) {
    const [a, b] = [path.pts[i - 1], path.pts[i]];
    const [dx, dy] = [b.x - a.x, b.y - a.y];
    const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / (dx * dx + dy * dy)));
    best = Math.min(best, Math.hypot(x - a.x - dx * t, y - a.y - dy * t));
  }
  return best;
}

describe('the roller belt', () => {
  const straight = buildPath3D([{ x: 0, y: 0, h: H }, { x: 100, y: 0, h: H }]);

  it('lays a straight 100 m in a few dozen triangles a metre, legs and all', () => {
    const overhead = new MeshBuilder();
    const standing = new MeshBuilder();
    rollerBelt(overhead, straight, look, { widthScale: W });
    rollerBelt(standing, straight, look, { widthScale: W, legs: true });
    // A roller every 0.1 m, a post each side every 0.77 m, a box for each channel and rail, and two frames of legs each 2 m.
    expect(overhead.triangleCount).toBe(1000 * 2 + 4 * (8 + 4) + 130 * 2 * 2 * 2);
    expect(overhead.triangleCount / 100).toBeLessThan(40);
    expect(standing.triangleCount / 100).toBeLessThan(80);
    expect(standing.vertexCount / 100).toBeLessThan(200);
  });

  it('faces every face out: rollers up, and each side of a channel, rail and post away from its middle', () => {
    const b = new MeshBuilder();
    rollerBelt(b, straight, look, { widthScale: W });
    const tris = trianglesOf(b);
    let rollers = 0;
    for (const t of tris) {
      const side = Math.sign(t.c.y);
      if (Math.abs(t.c.y) < channel.inner * W - 0.01) {
        expect(t.c.z).toBeCloseTo(H + roller.top - surface, 6);
        expect(t.n.z).toBeGreaterThan(0.99);
        rollers += 1;
        continue;
      }
      const part = t.c.z <= H + channel.top - surface + 1e-6 ? channel : t.c.z >= H + rail.bottom - surface - 1e-6 ? rail : null;
      if (!part) {
        // A post's face: outward from the post's middle, across the belt.
        expect(t.n.y * (t.c.y - side * ((post.inner + post.outer) / 2) * W)).toBeGreaterThan(0);
        continue;
      }
      const middle = new THREE.Vector3(50, side * ((part.inner + part.outer) / 2) * W, H + (part.bottom + part.top) / 2 - surface);
      expect(t.n.dot(new THREE.Vector3().subVectors(t.c, middle))).toBeGreaterThan(0);
    }
    expect(rollers).toBe(2000);
  });

  it('keeps its channels their width round a smoothed bend and a sharp corner, and ends where it is trimmed', () => {
    const corner = [{ x: 0, y: 0, h: H }, { x: 20, y: 0, h: H }, { x: 20, y: 20, h: H }];
    for (const path of [smoothPath3D(buildPath3D(corner), 2, 6), buildPath3D(corner)]) {
      // A corner is mitred: on both pieces' lines at the channel's offset, so on the outside of a
      // bend it stands out from the corner itself by the offset over the cosine of half the turn.
      let half = 0;
      for (let i = 1; i + 1 < path.pts.length; i += 1) {
        const [a, b, c] = [path.pts[i - 1], path.pts[i], path.pts[i + 1]];
        half = Math.max(half, Math.abs(Math.atan2(Math.sin(Math.atan2(c.y - b.y, c.x - b.x) - Math.atan2(b.y - a.y, b.x - a.x)), Math.cos(Math.atan2(c.y - b.y, c.x - b.x) - Math.atan2(b.y - a.y, b.x - a.x)))) / 2);
      }
      const b = new MeshBuilder();
      rollerBelt(b, path, look, { widthScale: W, trimStart: 1, trimEnd: 2 });
      const tris = trianglesOf(b).filter((t) => t.c.z <= H + channel.top - surface + 1e-6 && t.c.z >= H + channel.bottom - surface - 1e-6 && across(path, t.c.x, t.c.y) > channel.inner * W - 0.01);
      expect(tris.length).toBeGreaterThan(0);
      for (const t of tris) {
        for (const v of t.corners) {
          const d = across(path, v.x, v.y);
          // Not pinched on the inside of the bend, where a corner left square would come in by the cosine of half the turn.
          expect(d).toBeGreaterThan(channel.inner * W - 1e-4);
          expect(d).toBeLessThan((channel.outer * W) / Math.cos(half) + 1e-4);
          // Trimmed: nothing before a metre along the first leg, nothing in the last 2 m of the second.
          expect(v.x).toBeGreaterThan(1 - 0.4);
          expect(v.y).toBeLessThan(18 + 1e-4);
        }
      }
    }
  });

  it("is drawn in the conveyor model's colours, the same with the model loaded or not", () => {
    const model = loadModelsFromDisk(['roller-conveyor-run-738ae2']).get('roller-conveyor-run-738ae2')!;
    const fromModel = beltLook(model);
    const palette = [0, 1, 2].map((s) => model.info.palette.slice(s * 3, s * 3 + 3));
    for (const colour of [fromModel.channel, fromModel.frame, fromModel.roller]) expect(palette).toContainEqual(colour);
    expect(beltLook(undefined)).toEqual(fromModel);
  });
});
