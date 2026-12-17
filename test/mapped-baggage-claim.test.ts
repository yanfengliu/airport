import * as THREE from 'three';
import { beforeAll, expect, it, vi } from 'vitest';
import { terminal2ClaimNumber } from '../src/shared/claim-track.ts';
import { caseLie, claimBeltPoint } from '../src/shared/claim-belt.ts';
import { SPINNER_BODY } from '../src/render/dynamic/claim-case.ts';
import { buildInteriors } from '../src/render/static/interiors.ts';
import { insidePolygon } from '../src/sim/terminal/fittings.ts';
import { FLOOR, FLOOR_HEIGHT } from '../src/sim/terminal/plan.ts';
import { Sim } from '../src/sim/sim.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';
import { loadModelsFromDisk } from './helpers/models.ts';
import { undersideGap } from './helpers/surface-gap.ts';

const layout = loadLayoutFromDisk(), t = new Sim(layout, { seed: 7, startTime: 8 * 3600, people: true }).terminals!;
const f = t.fittings, hall = t.plan.claim.get('D')!.domestic, indices = f.carouselsOf.get(hall.id)!;
const outlines = layout.terminals.areas.filter(a => a.kind === 'claim' && !a.name && a.level === 0);
const models = loadModelsFromDisk(['baggage-reclaim-carousel-7ceef0', 'overhead-wayfinding-sign-64d4e8', 'spinner-suitcase-1a55f1']);
const words: string[] = [];
const ink: { text: string; x: number; y: number }[] = [];
let scene: ReturnType<typeof buildInteriors>;

beforeAll(() => {
  const ctx = { createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w*h*4) }),
    fillText: (text: string, x: number, y: number) => { words.push(text); ink.push({ text, x, y }); },
    // The full interior also draws the pass reader and its progress dial.
    putImageData() {}, fillRect() {}, beginPath() {}, rect() {}, arc() {}, moveTo() {}, lineTo() {}, closePath() {}, fill() {}, stroke() {} };
  vi.stubGlobal('document', { createElement: () => ({ getContext: () => ctx }) });
  try { scene = buildInteriors(layout, t, models); }
  finally { vi.unstubAllGlobals(); }
  scene.arrivals.visible = true;
  scene.arrivals.updateMatrixWorld(true);
});

it('assigns each surveyed T2 island exactly once to its hall and its own mapped place', () => {
  expect(outlines).toHaveLength(4);
  expect(new Set(indices).size).toBe(4);
  const map = layout.terminals.areas[hall.room].poly;
  for (const a of outlines) {
    const index = indices.find(i => {
      const ring = f.carousels[i].track?.outline ?? [];
      return a.poly.outer.length === ring.length && a.poly.outer.every((v, n) => n%2 || ring.some((x, j) => j%2 === 0 && x === v && ring[j+1] === a.poly.outer[n+1]));
    });
    expect(index).toBeDefined();
    const place = t.plan.places.find(p => p.kind === 'claim' && p.room === layout.terminals.areas.indexOf(a));
    expect(place).toBeDefined();
    expect(f.carouselsOf.get(place!.id)).toEqual([index]);
    const c = f.carousels[index!]!, track = c.track!;
    expect(c.place).toBe(hall.id);
    expect(insidePolygon(a.poly, c.x, c.y)).toBe(true);
    expect(track.perimeter).toBeGreaterThan(50);
    const spots = f.claimSpots[index!]!;
    expect(spots.length / 3).toBeGreaterThan(20);
    for (let k = 0; k < spots.length; k += 3) {
      const x = spots[k], y = spots[k+1], facing = spots[k+2];
      expect(insidePolygon(map, x, y)).toBe(true);
      expect(insidePolygon(a.poly, x, y)).toBe(false);
      expect(t.plan.grids[FLOOR.arrivals].cellAt(x,y)).toBeGreaterThanOrEqual(0);
      // The floor position faces a surveyed belt edge within reach of this waiting row.
      expect([1.3, 2.1].some(d => insidePolygon(a.poly, x+d*Math.cos(facing), y+d*Math.sin(facing)))).toBe(true);
    }
  }
  expect(f.carousels.filter(c => insidePolygon(map, c.x, c.y))).toHaveLength(4);
});

it('draws catalog plates and two readable sign faces per mapped belt only on arrivals', () => {
  const name = 'interior-down-mapped-claim-belts';
  const mesh = scene.arrivals.getObjectByName(name) as THREE.Mesh;
  expect(mesh.geometry.index!.count / 3).toBeGreaterThan(16_000);
  expect(scene.departures.getObjectByName(name)).toBeUndefined();
  const faces = scene.arrivals.getObjectByName('interior-down-claim-sign-faces') as THREE.Mesh;
  expect(faces.geometry.index!.count / 6).toBe(8);
  expect(words).toContain('Baggage Claim');
  expect(words).toContain('Scan pass');
  const ray = new THREE.Raycaster(new THREE.Vector3(), new THREE.Vector3(0,-1,0));
  for (const i of indices) {
    const c = f.carousels[i], { outline, path } = c.track!;
    for (let k = 0; k < path.length; k += 2) {
      const j = (k + 2) % path.length;
      // Midway along every mapped plate strip, including both trapezoidal belts.
      ray.ray.origin.set((path[k]+path[j])/2, 4, -(path[k+1]+path[j+1])/2);
      const hits = ray.intersectObject(mesh);
      expect(hits[0]?.point.y - FLOOR_HEIGHT[FLOOR.arrivals]).toBeGreaterThan(0.64);
      expect(hits[0]?.point.y - FLOOR_HEIGHT[FLOOR.arrivals]).toBeLessThan(0.72);
      // The mesh stops at the measured outside edge and leaves the floor clear.
      const x = (outline[k]+outline[j])/2, y = (outline[k+1]+outline[j+1])/2;
      const dx = ray.ray.origin.x - x, dy = -ray.ray.origin.z - y;
      ray.ray.origin.set(x - dx*.5, 4, -(y - dy*.5));
      expect(ray.intersectObject(mesh)).toHaveLength(0);
    }
  }
});

it('keeps displayed delivered bags on the same physical plates through one loop per belt', () => {
  const mesh = scene.arrivals.getObjectByName('interior-down-mapped-claim-belts') as THREE.Mesh;
  const bags = scene.arrivals.getObjectByName('interior-claim-bags') as THREE.InstancedMesh;
  const matrix = new THREE.Matrix4(), placed = new THREE.Vector3();
  const spy = vi.spyOn(t, 'carouselCases');
  try {
    for (const index of indices) {
      const track = f.carousels[index].track!;
      spy.mockImplementation((i,time) => i===index ? [{id:91,party:5,fedAt:-500,phase:time*0.5/track.perimeter}] : []);
      for (let k = 0; k <= 32; k++) {
        const d = (k + 0.17) * track.perimeter / 32;
        scene.update(t, 2*d, 50);
        expect(bags.count).toBe(1);
        bags.getMatrixAt(0, matrix);
        const [bx,by,heading] = claimBeltPoint(f.carousels[index], d/track.perimeter);
        // The middle of the suitcase's underside rides with the plates, where it fell on them: as far
        // ahead of its slot as it lies, on the plates between the rim and the island, and resting on them.
        const b = SPINNER_BODY;
        placed.set((b.left+b.right)/2, (b.bottom+b.top)/2, b.back).applyMatrix4(matrix);
        const ahead = (placed.x-bx)*Math.cos(heading) + (-placed.z-by)*Math.sin(heading);
        const inward = (placed.x-bx)*-Math.sin(heading) + (-placed.z-by)*Math.cos(heading);
        expect(Math.abs(ahead - caseLie(91).ahead)).toBeLessThan(0.05);
        expect(inward).toBeGreaterThan(-0.5);
        expect(inward).toBeLessThan(0.3);
        const gap = undersideGap(models.get('spinner-suitcase-1a55f1')!.geometry, matrix, mesh);
        expect(gap).toBeGreaterThan(-0.012);
        expect(gap).toBeLessThan(0.012);
      }
    }
  } finally { spy.mockRestore(); }
});

it('prints claims 1–4 on both sides at their mapped positions from Courtyard 3 towards Door 1', () => {
  const sign = scene.arrivals.getObjectByName('interior-down-claim-sign-faces') as THREE.Mesh;
  const { position, uv } = sign.geometry.attributes;
  const numbers = ink.filter(w => w.x === 444);
  expect(numbers.map(w => w.text).sort()).toEqual(['1','2','3','4']);
  // North to south, as independently labelled on the official map: the two wide,
  // clipped belts are the middle pair. Read the UV cell actually displayed on
  // each side at its world position, independently of fitting and atlas order.
  const northFirst = indices.map(i => f.carousels[i]).sort((a, b) => b.y - a.y);
  expect(northFirst.map(c => c.width > 10)).toEqual([false, true, true, false]);
  for (const [i,c] of northFirst.entries()) {
    const expected = i + 1, outline = c.track!.outline, reverse: number[] = [];
    for (let k = outline.length - 2; k >= 0; k -= 2) reverse.push(outline[k], outline[k+1]);
    expect(terminal2ClaimNumber([...reverse.slice(4), ...reverse.slice(0,4)])).toBe(expected);
    let sides = 0;
    for (let v = 0; v < position.count; v += 4) {
      const x = (position.getX(v) + position.getX(v+2))/2;
      const y = -(position.getZ(v) + position.getZ(v+2))/2;
      if (Math.hypot(x - c.x, y - c.y) > 0.16) continue;
      const midV = (uv.getY(v) + uv.getY(v+2))/2;
      const row = Math.floor((1 - midV) * 4);
      expect(numbers.find(w => Math.floor(w.y / 80) === row)?.text).toBe(String(expected));
      sides++;
    }
    expect(sides).toBe(2);
  }
  expect(terminal2ClaimNumber(layout.terminals.areas[hall.room].poly.outer)).toBeUndefined();
});
