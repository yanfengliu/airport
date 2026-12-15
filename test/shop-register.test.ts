import { Box3, Matrix4, Mesh, Raycaster, Triangle, Vector3 } from 'three';
import { expect, it } from 'vitest';
import { MeshBuilder } from '../src/render/builder.ts';
import { placement } from '../src/render/models/library.ts';
import { MODEL_OF } from '../src/render/static/interiors.ts';
import { shopMerchandise } from '../src/render/static/shop-merchandise.ts';
import { registerSurfaces, reserveShopRegisters, shopRegisters } from '../src/render/static/shop-register.ts';
import { Sim } from '../src/sim/sim.ts';
import { insidePolygon, type Fitting } from '../src/sim/terminal/fittings.ts';
import { FLOOR, type Place } from '../src/sim/terminal/plan.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';
import { loadModelsFromDisk } from './helpers/models.ts';
import { once } from './helpers/once.ts';

const scene = once(() => {
  const layout = loadLayoutFromDisk();
  const t = new Sim(layout, { seed: 7, startTime: 12 * 3600, people: true }).terminals!;
  const original = shopMerchandise(layout, t.plan.places, t.fittings.items);
  const stock = reserveShopRegisters(t, new Map(original), layout);
  const shops = t.plan.places.filter(place => t.counterAt(place));
  return { t, layout, original, stock, shops };
});

it('keeps the same merchandise in the same room without blocking a working checkout', () => {
  const { t, layout, original, stock, shops } = scene();
  expect([...stock.values()].sort()).toEqual([...original.values()].sort());
  const occupied = new Set(shops.map(p => t.counterAt(p)!.register));
  const moved = new Set<Fitting>();
  for (const p of shops) {
    const f = t.counterAt(p)!.register;
    if (!f || !original.has(f)) continue;
    const room = layout.terminals.areas[p.room].poly;
    const spare = t.fittings.items.filter(g => g.kind === f.kind && g.floor === f.floor && !occupied.has(g) &&
      !original.has(g) && insidePolygon(room, g.x, g.y));
    if (!spare.length) {
      expect(stock.get(f)).toBe(original.get(f));
      continue;
    }
    expect(stock.has(f), p.name).toBe(false);
    expect(spare.some(g => stock.get(g) === original.get(f)), p.name).toBe(true);
    moved.add(f);
  }
  expect(moved.size).toBeGreaterThan(0);
  for (const [f, id] of original) if (!moved.has(f)) expect(stock.get(f)).toBe(id);
  expect(reserveShopRegisters(t, new Map(stock), layout)).toEqual(stock);
});

const models = loadModelsFromDisk([MODEL_OF.counter!, MODEL_OF.till!]);
const down = new Vector3(0, -1, 0);

/** Compare the whole occupied box, including its interior, to every triangle of the installed
 * counter. Only contact at the base is allowed. Cast down through each foot to catch floating kit. */
function supported(f: Fitting, vertices: Vector3[]) {
  const source = new Mesh(models.get(MODEL_OF[f.kind]!)!.geometry);
  const { position } = source.geometry.attributes, index = source.geometry.index!;
  const box = new Box3().setFromPoints(vertices);
  const feet = vertices.filter(v => v.y < box.min.y + 0.0001);
  expect(feet.length).toBeGreaterThanOrEqual(4);
  for (const foot of feet) {
    const hits = new Raycaster(foot.clone().addScaledVector(down, -2), down).intersectObject(source);
    expect(hits[0]?.point.y, f.kind).toBeCloseTo(foot.y, 3);
  }
  box.min.y += 0.001;
  const triangle = new Triangle();
  let crossings = 0;
  for (let i = 0; i < index.count; i += 3) {
    triangle.a.fromBufferAttribute(position, index.getX(i));
    triangle.b.fromBufferAttribute(position, index.getX(i + 1));
    triangle.c.fromBufferAttribute(position, index.getX(i + 2));
    if (box.intersectsTriangle(triangle)) crossings++;
  }
  expect(crossings, f.kind).toBe(0);
}

it('fits the two reachable surfaces and clerk-facing display on every bare staffed module, exactly once on the right level', () => {
  const { t, stock, shops } = scene();
  const triangles = { up: 0, down: 0 };
  let fitted = 0, offset = 0;
  for (const p of shops) {
    const site = t.counterAt(p)!, f = site.register;
    const local = Object.assign(Object.create(t) as typeof t, { counterAt: (q: Place) => q === p ? site : undefined });
    const level = p.floor === FLOOR.arrivals ? 'down' : 'up';
    const b = new MeshBuilder();
    shopRegisters(b, local, level, stock);
    if (!f || stock.has(f) || (f.kind !== 'counter' && f.kind !== 'till')) {
      expect(b.triangleCount, p.name).toBe(0);
      continue;
    }
    fitted++;
    triangles[level] += b.triangleCount;
    const inverse = placement(new Matrix4(), f.x, f.y, t.plan.heightAt(f.floor, f.x, f.y), site.facing).invert();
    const geometry = b.build().applyMatrix4(inverse), mesh = new Mesh(geometry);
    const { position } = geometry.attributes;
    const points = Array.from({ length: position.count }, (_, i) => new Vector3().fromBufferAttribute(position, i));
    expect(points.every(v => Math.abs(v.x) < f.length / 2 && Math.abs(v.z) < f.width / 2 && v.y < f.height), p.name).toBe(true);
    supported(f, points.filter(v => v.z < 0.08));
    supported(f, points.filter(v => v.z >= 0.08));
    const { keys, reader } = registerSurfaces(site)!;
    const clerk = new Vector3(site.clerk[0], 0, -site.clerk[1]).applyMatrix4(inverse);
    const customer = new Vector3(site.customer[0], 0, -site.customer[1]).applyMatrix4(inverse);
    if (Math.abs(clerk.x) > 0.1) offset++;
    expect(keys.z - clerk.z).toBeCloseTo(0.555, 4);
    expect(Math.abs(keys.x - clerk.x)).toBeLessThan(0.38);
    expect(customer.z - reader.z).toBeCloseTo(0.59, 4);
    expect(customer.x - reader.x).toBeCloseTo(0.08, 4);
    const outward = new Vector3(0, -0.30, 1).normalize();
    const normal = new Vector3(0, 1, 0.30).normalize();
    const slot = reader.clone().setY(reader.y - 0.002).addScaledVector(outward, 0.072).addScaledVector(normal, -0.011);
    for (const dx of [-0.032, -0.027, 0, 0.027, 0.032]) {
      const ray = new Raycaster(slot.clone().setX(slot.x + dx).addScaledVector(outward, 0.01), outward.clone().negate());
      const hit = ray.intersectObject(mesh)[0];
      expect(hit.distance, p.name).toBeCloseTo(Math.abs(dx) < 0.029 ? 0.028 : 0.01, 3);
    }
    for (const target of [keys, reader]) {
      const ray = new Raycaster(target.clone().addScaledVector(down, -0.1), down);
      const hit = ray.intersectObject(mesh)[0];
      expect(hit.point.distanceTo(target), p.name).toBeLessThan(0.0005);
      expect(hit.face!.normal.z / hit.face!.normal.y).toBeCloseTo(target === keys ? 0 : 0.30, 1);
    }
    const eye = clerk.clone().setY(1.55);
    const screen = new Vector3(keys.x, 1.292, keys.z + 0.162);
    const hit = new Raycaster(eye, screen.clone().sub(eye).normalize()).intersectObject(mesh)[0];
    expect(hit.point.distanceTo(screen), p.name).toBeLessThan(0.01);
    expect(hit.face!.normal.z).toBeLessThan(-0.90);
    expect(b.triangleCount).toBeLessThanOrEqual(200);
  }
  expect(fitted).toBeGreaterThan(90);
  expect(offset).toBeGreaterThan(0);
  for (const level of ['up', 'down'] as const) {
    const all = new MeshBuilder();
    shopRegisters(all, t, level, stock, () => false);
    expect(all.triangleCount).toBe(0);
    shopRegisters(all, t, level, stock);
    expect(triangles[level]).toBeGreaterThan(0);
    expect(all.triangleCount).toBe(triangles[level]);
  }
});
