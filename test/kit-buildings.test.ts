// Where the map has a hangar, a cargo building, a car park or a fuel tank of near the kit model's
// shape, the kit's model stands in for it (src/render/static/kit-buildings.ts). Bound: every such
// mapped building, as the committed layout has it: the kit's pieces fill its footprint's box and no
// more, but for a car park's, which lie within its footprint's outline and cover most of it, so that
// nothing round the outline is under them (the Domestic Garage's, laid over the whole box till 10
// December, stood over the arrivals curbs of Terminals 1, 2 and 3); they stand at its mapped height
// and keep the model's proportions where they show (a hangar's shape, a shed's or a car park's
// width along the front, a tank round); and the mapped building is then not drawn as well.

import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { CIRCULAR, KIT_BUILDINGS, RECTANGULAR, footprintBox, kitBuildings } from '../src/render/static/kit-buildings.ts';
import { mappedBuildings } from '../src/render/world.ts';
import { flatRingDistance, pointInFlatRing } from '../src/shared/geo.ts';
import { LEAST_SCALE } from '../src/shared/kit-buildings.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';
import { loadModelsFromDisk } from './helpers/models.ts';

const layout = loadLayoutFromDisk();
const models = loadModelsFromDisk(Object.values(KIT_BUILDINGS).map((k) => k.id));
const boxes = new Map([...models].map(([id, m]) => [id, m.info.box]));

function area(o: readonly number[]): number {
  let a = 0;
  for (let i = 0, j = o.length - 2; i < o.length; j = i, i += 2) a += o[j] * o[i + 1] - o[i] * o[j + 1];
  return Math.abs(a / 2);
}

/** How much of the box from (u0, v0) to (u1, v1) a ring of u, v pairs covers, by clipping the ring to the box. */
function clipped(ring: readonly number[], u0: number, u1: number, v0: number, v1: number): number {
  let points: number[][] = [];
  for (let k = 0; k < ring.length; k += 2) points.push([ring[k], ring[k + 1]]);
  for (const inside of [(p: number[]) => p[0] - u0, (p: number[]) => u1 - p[0], (p: number[]) => p[1] - v0, (p: number[]) => v1 - p[1]]) {
    const kept: number[][] = [];
    points.forEach((a, i) => {
      const b = points[(i + 1) % points.length];
      if (inside(a) >= 0) kept.push(a);
      if (inside(a) >= 0 !== inside(b) >= 0) {
        const t = inside(a) / (inside(a) - inside(b));
        kept.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
      }
    });
    points = kept;
    if (!points.length) return 0;
  }
  return area(points.flat());
}

/** Whether the box lies within the ring: no more than a square millimetre of it out of the ring. */
const boxIn = (ring: readonly number[], u0: number, u1: number, v0: number, v1: number): boolean => (u1 - u0) * (v1 - v0) - clipped(ring, u0, u1, v0, v1) < 1e-6;

describe("the kit's buildings", () => {
  const { placements, replaced } = kitBuildings(layout, boxes);

  it('stand in for every mapped hangar, cargo building, car park and tank of near their shape, which are then not drawn as mapped', () => {
    expect(replaced.size).toBeGreaterThan(30);
    for (const b of layout.buildings.buildings) {
      const kit = KIT_BUILDINGS[b.kind as keyof typeof KIT_BUILDINGS];
      if (!kit || (b.minHeight ?? 0) > 0) continue;
      const fit = footprintBox(b.poly.outer);
      const shape = kit.lay === 'one' ? area(b.poly.outer) / (Math.PI * (fit.length / 2) ** 2) : area(b.poly.outer) / (fit.length * fit.width);
      const near = shape >= (kit.lay === 'one' ? CIRCULAR : RECTANGULAR);
      expect(replaced.has(b), `${b.kind} ${b.name ?? ''} at ${shape.toFixed(2)} of its shape`).toBe(near);
    }
    const { own } = mappedBuildings(layout, replaced);
    expect(own.filter((b) => replaced.has(b))).toEqual([]);
  });

  it('fills the box of each footprint and no more, a car park within its outline, at its mapped height, keeping the proportions of the model where they show', () => {
    const faults: string[] = [];
    const at = new THREE.Vector3();
    const matrix = new THREE.Matrix4();
    const rotation = new THREE.Quaternion();
    for (const b of replaced) {
      const fit = footprintBox(b.poly.outer);
      const pieces = placements.filter((p) => p.building === b);
      const kit = KIT_BUILDINGS[b.kind as keyof typeof KIT_BUILDINGS];
      const box = boxes.get(kit.id)!;
      const name = `${b.kind} ${b.name ?? ''} (${fit.length.toFixed(0)} by ${fit.width.toFixed(0)})`;
      let covered = 0;
      for (const p of pieces) {
        // The piece's box corners, as the app places the model (src/render/models/library.ts).
        rotation.setFromAxisAngle(new THREE.Vector3(0, 1, 0), p.facing + Math.PI / 2);
        matrix.compose(new THREE.Vector3(p.x, p.h, -p.y), rotation, new THREE.Vector3(p.sx, p.sy, p.sz));
        let top = -Infinity;
        for (const [cx, cy, cz] of [
          [box[0], box[1], box[2]],
          [box[0] + box[3], box[1] + box[4], box[2]],
          [box[0], box[1], box[2] + box[5]],
          [box[0] + box[3], box[1], box[2] + box[5]],
        ]) {
          at.set(cx, cy, cz).applyMatrix4(matrix);
          top = Math.max(top, at.y);
          // A round tank is judged by its circle below; its box's corners stand out of a round footprint's.
          if (kit.lay === 'one') continue;
          // Within the footprint's box, along and across it.
          const dx = at.x - fit.x;
          const dy = -at.z - fit.y;
          const u = dx * Math.cos(fit.angle) + dy * Math.sin(fit.angle);
          const v = -dx * Math.sin(fit.angle) + dy * Math.cos(fit.angle);
          if (Math.abs(u) > fit.length / 2 + 0.05 || Math.abs(v) > fit.width / 2 + 0.05) faults.push(`${name}: a piece reaches out of its box (${u.toFixed(1)}, ${v.toFixed(1)})`);
          // A car park's piece within its outline too, corner by corner.
          if (kit.lay === 'grid' && !pointInFlatRing(at.x, -at.z, b.poly.outer) && flatRingDistance(at.x, -at.z, b.poly.outer) > 0.05) faults.push(`${name}: a piece's corner out of its outline by ${flatRingDistance(at.x, -at.z, b.poly.outer).toFixed(1)} m`);
        }
        if (kit.lay === 'grid') {
          // And all over: points a metre apart or less, each half that in from the next, all within it.
          const [nu, nw] = [Math.ceil(box[3] * p.sx), Math.ceil(box[5] * p.sz)];
          let out = 0;
          for (let i = 0; i < nu; i += 1) {
            for (let k = 0; k < nw; k += 1) {
              at.set(box[0] + ((i + 0.5) / nu) * box[3], 0, box[2] + ((k + 0.5) / nw) * box[5]).applyMatrix4(matrix);
              if (!pointInFlatRing(at.x, -at.z, b.poly.outer)) out += 1;
            }
          }
          if (out) faults.push(`${name}: ${out} of ${nu * nw} points of a piece out of its outline`);
        }
        if (b.height > 0 && Math.abs(top - b.height) > 0.05) faults.push(`${name}: ${top.toFixed(1)} m tall where the map has ${b.height} m`);
        covered += box[3] * p.sx * box[5] * p.sz;
        // Proportions: a tank round; a hangar's shape; a shed's or car park's front its own width.
        const across = p.sx / p.sz;
        if (kit.lay === 'one' && Math.abs(across - box[5] / box[3]) > 0.01) faults.push(`${name}: not round`);
        if (kit.lay === 'one') {
          // As wide as the footprint is across, centred on it.
          const diameter = box[3] * p.sx;
          if (Math.abs(diameter - (fit.length + fit.width) / 2) > 0.05) faults.push(`${name}: ${diameter.toFixed(1)} m across`);
          at.set(box[0] + box[3] / 2, 0, box[2] + box[5] / 2).applyMatrix4(matrix);
          if (Math.hypot(at.x - fit.x, -at.z - fit.y) > 0.05) faults.push(`${name}: off its footprint's middle`);
        }
        if (kit.lay === 'length' && (across < 0.75 || across > 1.34)) faults.push(`${name}: a hangar ${across.toFixed(2)} out of its shape`);
        if ((kit.lay === 'grid' || kit.lay === 'bays') && (p.sx < 0.6 || p.sx > 1.6)) faults.push(`${name}: its front ${p.sx.toFixed(2)} of the model's width`);
        if (kit.lay === 'grid' && (p.sz < 0.6 || p.sz > 1.6)) faults.push(`${name}: its depth ${p.sz.toFixed(2)} of the model's`);
      }
      if (kit.lay === 'grid') {
        // Cut back to lie within the outline, or left out where that leaves too little of one, a
        // car park's pieces cover most of it and no more: the least, 87%, Long-Term Parking Garage
        // #1's, whose outline is the least like its box.
        const share = covered / area(b.poly.outer);
        if (share < 0.85 || share > 1.001) faults.push(`${name}: pieces cover ${(share * 100).toFixed(0)}% of its outline`);
        continue;
      }
      // Laid end to end and side by side, the pieces fill the box: a tank's circle fills its square's share.
      const box2 = fit.length * fit.width;
      const share = kit.lay === 'one' ? 1 : covered / box2;
      if (Math.abs(share - 1) > 0.01) faults.push(`${name}: pieces cover ${(share * 100).toFixed(0)}% of its box`);
    }
    expect(faults.slice(0, 8)).toEqual([]);
  });

  it("lays a car park tile by tile: whole where a tile lies within its outline, cut back where it does not, and left out only where no copy of the least size would lie within it", () => {
    // The footprint's box is laid in tiles end to end and side by side, as many as the model's size
    // goes into it each way. A tile within the outline is laid whole, as every tile was till 10
    // December, though it has a side along an edge of the outline, a rounding to one side of the
    // edge or the other; a tile that is not is cut back to lie within it (the test above); and one
    // is left out only where no box LEAST_SCALE of the model along and across, anywhere in the
    // tile, lies within the outline (looked for a tenth of a metre apart). Judged by clipping the
    // outline to each box, apart from the code that lays them.
    const box = boxes.get(KIT_BUILDINGS.garage.id)!;
    const [mx, mz] = [box[3], box[5]];
    const faults: string[] = [];
    let [whole, cut, left] = [0, 0, 0];
    const at = new THREE.Vector3();
    const matrix = new THREE.Matrix4();
    const rotation = new THREE.Quaternion();
    // From one end to the other, no more than a step apart.
    const spaced = (from: number, to: number, step: number): number[] => {
      const n = Math.max(1, Math.ceil((to - from) / step));
      return Array.from({ length: n + 1 }, (_, k) => from + ((to - from) * k) / n);
    };
    for (const b of replaced) {
      if (b.kind !== 'garage') continue;
      const o = b.poly.outer;
      const fit = footprintBox(o);
      const [c, s] = [Math.cos(fit.angle), Math.sin(fit.angle)];
      const frame = (x: number, y: number): [number, number] => [(x - fit.x) * c + (y - fit.y) * s, -(x - fit.x) * s + (y - fit.y) * c];
      const ring: number[] = [];
      for (let k = 0; k < o.length; k += 2) ring.push(...frame(o[k], o[k + 1]));
      const [along, across] = [Math.max(1, Math.round(fit.length / mx)), Math.max(1, Math.round(fit.width / mz))];
      const [tileL, tileW] = [fit.length / along, fit.width / across];
      // Each piece's middle, as the app places the model, in the frame of the box.
      const pieces = placements
        .filter((p) => p.building === b)
        .map((p) => {
          rotation.setFromAxisAngle(new THREE.Vector3(0, 1, 0), p.facing + Math.PI / 2);
          matrix.compose(new THREE.Vector3(p.x, p.h, -p.y), rotation, new THREE.Vector3(p.sx, p.sy, p.sz));
          at.set(box[0] + mx / 2, 0, box[2] + mz / 2).applyMatrix4(matrix);
          return { p, middle: frame(at.x, -at.z) };
        });
      const name = `${b.name ?? 'a car park'} (${fit.length.toFixed(0)} by ${fit.width.toFixed(0)})`;
      for (let i = 0; i < along; i += 1) {
        for (let j = 0; j < across; j += 1) {
          const [u0, u1, v0, v1] = [i * tileL - fit.length / 2, (i + 1) * tileL - fit.length / 2, j * tileW - fit.width / 2, (j + 1) * tileW - fit.width / 2];
          const tile = `${name}, tile ${i}, ${j}`;
          const here = pieces.filter(({ middle: [u, v] }) => u > u0 && u < u1 && v > v0 && v < v1);
          if (here.length > 1) faults.push(`${tile}: ${here.length} pieces`);
          if (boxIn(ring, u0, u1, v0, v1)) {
            whole += 1;
            if (!here.length) {
              faults.push(`${tile}: within the outline, and left out`);
              continue;
            }
            const { p, middle } = here[0];
            const off = Math.hypot(middle[0] - (u0 + u1) / 2, middle[1] - (v0 + v1) / 2);
            if (off > 1e-6 || Math.abs(p.sx - tileL / mx) > 1e-9 || Math.abs(p.sz - tileW / mz) > 1e-9) faults.push(`${tile}: within the outline, laid ${off.toExponential(1)} m off its middle at ${p.sx.toFixed(5)} by ${p.sz.toFixed(5)} of the model where the tile is ${(tileL / mx).toFixed(5)} by ${(tileW / mz).toFixed(5)}`);
            continue;
          }
          if (here.length) {
            cut += 1;
            continue;
          }
          left += 1;
          const [least, narrowest] = [LEAST_SCALE * mx, LEAST_SCALE * mz];
          if (least > u1 - u0 || narrowest > v1 - v0) continue;
          const fits = spaced(u0, u1 - least, 0.1).some((a) => spaced(v0, v1 - narrowest, 0.1).some((d) => boxIn(ring, a, a + least, d, d + narrowest)));
          if (fits) faults.push(`${tile}: left out, though a copy of the least size lies within the outline there`);
        }
      }
    }
    expect(faults.slice(0, 8)).toEqual([]);
    // Some tiles of each.
    expect(whole).toBeGreaterThan(30);
    expect(cut).toBeGreaterThan(30);
    expect(left).toBeGreaterThan(0);
  });
});
