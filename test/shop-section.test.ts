import { BufferAttribute, Mesh, Raycaster, Vector3 } from 'three';
import { expect, it, vi } from 'vitest';
import { box, MeshBuilder, rgb } from '../src/render/builder.ts';
import { buildInteriors } from '../src/render/static/interiors.ts';
import { shopSections, type ShopFront } from '../src/render/static/shop-section.ts';
import { Sim } from '../src/sim/sim.ts';
import { standInCanvases } from './helpers/canvas.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';

it('clears sight lines at the Andalé till and the G recheck desk and restores the glass on leaving', () => {
  const layout = loadLayoutFromDisk();
  const t = new Sim(layout, { seed: 7, startTime: 12 * 3600, people: true, roads: false }).terminals!;
  standInCanvases();
  try {
    const scene = buildInteriors(layout, t, new Map(), []);
    scene.show('departures');
    const walls = ['walls', 'glass'].map(s => scene.departures.getObjectByName('interior-up-' + s) as Mesh);
    // Party 7127 paying at 12:30:07. The orbit control clamps the eye to 12 m. The
    // 9.04 m green fascia crossed the centre ray 2.98 m up, covering the reader.
    const eye = new Vector3(-601.070, 13.121, 160.648), focus = new Vector3(-593.077, 8.24, 153.146);
    const customer = new Vector3(-592.254, 8.1, 153.677), clerk = new Vector3(-593.901, 8.1, 152.615);
    const hits = (at: Vector3, from = eye) => new Raycaster(from, at.clone().sub(from).normalize(), 0.6, from.distanceTo(at)).intersectObjects(walls);
    const update = (from: Vector3) => scene.update(t, 45007, focus.distanceTo(from), from, focus);
    const positions = walls.map(mesh => mesh.geometry.getAttribute('position') as BufferAttribute);
    const original = positions.map(p => p.array.slice());
    const restored = () => positions.every((p, k) => p.array.every((x, i) => original[k][i] === x));
    expect(hits(focus)[0].point.y - 7.2).toBeCloseTo(3, 1);
    for (const at of [clerk, customer]) expect(hits(at).length).toBeGreaterThan(0);
    update(eye);
    for (const at of [focus, clerk, customer]) expect(hits(at)).toHaveLength(0);
    for (const [k, p] of positions.entries()) {
      let changed = 0;
      for (let i = 0; i < p.count; ++i) {
        if (original[k][i * 3 + 1] === p.getY(i)) continue;
        ++changed;
        expect(Math.hypot(p.getX(i) - focus.x, p.getZ(i) - focus.z)).toBeLessThan(12);
      }
      expect(changed).toBeGreaterThan(0);
    }
    const versions = positions.map(p => p.version);
    update(eye);
    expect(positions.map(p => p.version)).toEqual(versions);
    update(new Vector3(2 * focus.x - eye.x, eye.y, 2 * focus.z - eye.z));
    expect(hits(focus).length).toBeGreaterThan(0);
    update(eye);
    expect(hits(focus)).toHaveLength(0);
    update(eye.clone().sub(focus).multiplyScalar(3).add(focus));
    expect(restored()).toBe(true);
    // From this side the customer is just below the top of the header over the open
    // entrance. A partial cut through its centre still left the near lip in the way.
    const grazing = new Vector3().setFromSphericalCoords(12, 75 * Math.PI / 180, 78 * Math.PI / 180).add(focus);
    expect(hits(customer, grazing).length).toBeGreaterThan(0);
    update(grazing);
    expect(hits(customer, grazing)).toHaveLength(0);
    // Swing 36 degrees round the register. Its solid rear partition
    // used to hide the cashier and reader even with the windows lowered.
    const side = new Vector3().setFromSphericalCoords(12, 59 * Math.PI / 180, -82.8 * Math.PI / 180).add(focus);
    update(eye.clone().sub(focus).multiplyScalar(3).add(focus));
    expect(hits(focus, side).length).toBeGreaterThan(0);
    update(side);
    for (const at of [focus, clerk, customer]) expect(hits(at, side)).toHaveLength(0);
    update(eye);
    scene.show('arrivals');
    expect(restored()).toBe(true);
    const arrivals = ['walls', 'glass'].map(s => scene.arrivals.getObjectByName('interior-down-' + s) as Mesh);
    // At 08:30:17 a mullion of the curtain wall at international G
    // filled the centre of the screen between the parent and child.
    const desk = new Vector3(-1234.953, 8.2, 334.674);
    const fromGate = new Vector3().setFromSphericalCoords(3.82, 48 * Math.PI / 180, -192.158 * Math.PI / 180).add(desk);
    const family = [desk, new Vector3(-1234.89, 8.45, 334.78),
      new Vector3(-1234.21, 8.1, 334.51), new Vector3(-1234.62, 8.3, 335.88)];
    const blocked = () => family.filter(p => new Raycaster(fromGate,
      p.clone().sub(fromGate).normalize(), .154, fromGate.distanceTo(p)).intersectObjects(arrivals).length);
    expect(blocked()).toHaveLength(family.length);
    scene.update(t, 30617, 3.82, fromGate, desk);
    expect(blocked()).toHaveLength(0);
    scene.show('departures');
    expect(blocked()).toHaveLength(family.length);
    update(eye);
    scene.show('off');
    expect(restored()).toBe(true);
  } finally {
    vi.unstubAllGlobals();
  }
}, 60_000);

it('keeps a low sill, clears an open doorway and leaves the other side of the subject and the shell intact', () => {
  const frame = new MeshBuilder(), glass = new MeshBuilder(), fronts: ShopFront[] = [];
  const c = rgb(0xabcdef);
  function add(x: number, y: number, open = false, shop = true): void {
    const a = frame.vertexCount, b = glass.vertexCount;
    box(frame, x, y, 2.55, 3, 1, 0.1, 0, c, c);
    if (!open) box(glass, x, y, 0.05, 2.55, 1, 0.01, 0, c, c);
    if (shop) fronts.push({ wall: [x - 1, y, x + 1, y], h: 0, tall: 3, frame: [a, frame.vertexCount], glass: open ? undefined : [b, glass.vertexCount], headerOnly: open });
  }
  add(0, 6);
  add(0, 12);
  add(0, -1);
  add(6, 6, true);
  add(0, 5.9, false, false);
  const mesh = frame.build(), panes = glass.build();
  const update = shopSections(mesh, panes, fronts);
  const positions = mesh.getAttribute('position') as BufferAttribute;
  const source = positions.array.slice();
  const top = () => Math.max(...positions.array.slice(0, fronts[0].frame[1] * 3).filter((_, i) => i % 3 === 1));
  const eye = new Vector3(0, 5.8, 0), focus = new Vector3(0, 1, -10);
  update(eye, focus);
  expect(top()).toBeCloseTo(0.16);
  expect(positions.array.slice(fronts[0].frame[1] * 3)).toEqual(source.slice(fronts[0].frame[1] * 3));
  update(eye.clone().sub(focus).setLength(26).add(focus), focus);
  expect(top()).toBeGreaterThan(0.16);
  expect(top()).toBeLessThan(3);
  update(eye.clone().setX(6), focus.clone().setX(6));
  expect(top()).toBe(3);
  for (let i = fronts[3].frame[0]; i < fronts[3].frame[1]; i++) {
    expect(positions.getY(i)).toBe(3);
    expect(positions.getZ(i)).toBe(-6);
  }
  update();
  expect(positions.array).toEqual(source);
});
