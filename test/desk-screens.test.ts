// Read the ink in the texture rectangle actually facing a passenger at each instance of the
// boarding desk. A correct atlas still leaves "PARIS 10:45" visible if a face is missing, on
// the wrong floor, backwards or behind the model's moulded letters.
import { Box3, Matrix4, Vector3, type InstancedMesh, type Mesh, type MeshBasicMaterial } from 'three';
import { expect, it, vi } from 'vitest';
import { GATE_SIGN_MODEL } from '../src/render/static/gate-signs.ts';
import { buildInteriors, MODEL_OF } from '../src/render/static/interiors.ts';
import { Sim } from '../src/sim/sim.ts';
import { standInCanvases } from './helpers/canvas.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';
import { loadModelsFromDisk } from './helpers/models.ts';

type Ink = { text: string; x: number; y: number };
function recordSigns() {
  standInCanvases();
  const create = document.createElement;
  vi.stubGlobal('document', { createElement: () => {
    const canvas = create('canvas');
    const ink: Ink[] = [];
    canvas.getContext('2d')!.fillText = (text, x, y) => ink.push({ text, x, y });
    return Object.assign(canvas, { ink });
  } });
}

/** Find the quad covering the whole printed panel in the desk's own coordinates. */
function screen(mesh: Mesh, desk: Matrix4, panel: Box3): () => string[] {
  const local = desk.clone().invert();
  const { position, uv } = mesh.geometry.attributes;
  const canvas = (mesh.material as MeshBasicMaterial).map!.image as HTMLCanvasElement & { ink: Ink[] };
  const corner = (i: number) => new Vector3().fromBufferAttribute(position, i).applyMatrix4(local);
  for (let i = 0; i < position.count; i += 4) {
    const a = corner(i), b = corner(i + 2);
    if (Math.abs(a.x + 0.61) > 0.02 || Math.abs(a.y - 1.91) > 0.02 || Math.abs(a.z + 0.36) > 0.01) continue;
    expect(a.x).toBeLessThan(panel.min.x);
    expect(a.y).toBeLessThan(panel.min.y);
    expect(b.x).toBeGreaterThan(panel.max.x);
    expect(b.y).toBeGreaterThan(panel.max.y);
    for (let j = i; j < i + 4; j++) {
      expect(corner(j).z).toBeGreaterThan(panel.max.z);
      expect(corner(j).z).toBeLessThan(-0.35);
    }
    return () => canvas.ink.filter(({ x, y }) =>
      x / canvas.width > uv.getX(i) && x / canvas.width < uv.getX(i + 2) &&
      1 - y / canvas.height > uv.getY(i) && 1 - y / canvas.height < uv.getY(i + 2),
    ).map(({ text }) => text);
  }
  throw new Error('Uncovered desk at ' + desk.elements.slice(12, 15));
}

it('covers every sample destination with the right gate, service or live customs desk', () => {
  const layout = loadLayoutFromDisk();
  const t = new Sim(layout, { seed: 7, startTime: 8 * 3600, people: true }).terminals!;
  const id = 'gate-boarding-desk-8e0555';
  const models = loadModelsFromDisk([id, GATE_SIGN_MODEL]);
  const geometry = models.get(id)!.geometry;
  const { position, slot } = geometry.attributes;
  const panel = new Box3();
  // White and blue face, city and time, inside the black bezel.
  for (let i = 0; i < position.count; i++) {
    if (position.getY(i) > 1.87 && [16, 17].includes(slot.getX(i))) panel.expandByPoint(new Vector3().fromBufferAttribute(position, i));
  }
  expect(panel.max.x - panel.min.x).toBeGreaterThan(1.2);
  recordSigns();
  let scene: ReturnType<typeof buildInteriors>;
  try { scene = buildInteriors(layout, t, models, ['departures', 'arrivals']); }
  finally { vi.unstubAllGlobals(); }

  const desks = t.fittings.items.filter((f) => MODEL_OF[f.kind] === id);
  const seen = new Set<typeof desks[number]>();
  const customs = new Map<string, () => string[]>();
  for (const level of [scene.departures, scene.arrivals]) {
    level.traverse((o) => {
      const batch = o as InstancedMesh;
      if (!batch.isInstancedMesh || batch.geometry !== geometry) return;
      for (let i = 0; i < batch.count; i++) {
        const matrix = new Matrix4();
        batch.getMatrixAt(i, matrix);
        const [x, , z] = matrix.elements.slice(12);
        const f = desks.find((f) => Math.hypot(f.x - x, f.y + z) < 0.001)!;
        expect(f).toBeDefined();
        seen.add(f);
        const read = (name: string) => screen(level.getObjectByName(name) as Mesh, matrix, panel);
        if (f.kind === 'podium') {
          const gate = [...t.plan.holdroom].find(([, p]) => t.fittings.podiums.get(p.id) === f)![0];
          expect(read('interior-gate-identifiers')()).toEqual(['Gate', gate]);
        } else if (f.kind === 'servicedesk') {
          expect(read('interior-baggage-service-signs')()).toEqual(['Baggage', 'Service']);
        } else {
          expect(f.kind).toBe('exitdesk');
          customs.set([f.x, f.y].join(), read('interior-customs-signs'));
        }
      }
    });
  }
  expect(seen).toEqual(new Set(desks));
  expect(customs.size).toBeGreaterThan(0);
  scene.show('arrivals');
  const halls = t['customsOf'];
  expect([...halls.keys()].sort()).toEqual(['A', 'G']);
  // Exercise every screen in both halls without rebuilding the floor. Each party keeps its
  // desk when the officer starts closing, but the next party can't be sent there.
  for (const [area, { exit, desks }] of halls) {
    for (const [k, d] of exit.desks.entries()) {
      const read = customs.get(d.at.slice(0, 2).join())!;
      const check = (state: string) => {
        scene.update(t, 8 * 3600, 12);
        expect(read()).toEqual([area + (exit.desks.length - k), 'CUSTOMS', state]);
      };
      desks.setInUse(k, true);
      check('OPEN');
      expect(desks.arrive(42)).toBe(k);
      check('SERVING');
      desks.setInUse(k, false);
      check('SERVING');
      desks.release(42);
      check('CLOSED');
    }
  }
});
