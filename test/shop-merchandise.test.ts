// A catalog display takes the footprint of an already simulated fixture in the right
// mapped concession, facing its customer aisle, with its base on the correct floor.
import { Matrix4, Vector3 } from 'three';
import { expect, it } from 'vitest';
import { flatMaterial, placement } from '../src/render/models/library.ts';
import { merchandiseGlass, merchandisePlacement, shopMerchandise } from '../src/render/static/shop-merchandise.ts';
import { Sim } from '../src/sim/sim.ts';
import { insidePolygon } from '../src/sim/terminal/fittings.ts';
import { FLOOR_HEIGHT } from '../src/sim/terminal/plan.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';
import { loadModelsFromDisk } from './helpers/models.ts';

it('stocks real concessions with the matching catalog merchandise, clear of their customer aisles', () => {
  const layout = loadLayoutFromDisk();
  const t = new Sim(layout, { seed: 3, startTime: 18000, people: true }).terminals!;
  const stock = shopMerchandise(layout, t.plan.places, t.fittings.items);
  const displayIds = [...new Set(stock.values())];
  const models = loadModelsFromDisk(displayIds);
  const examples = new Map([
    ['airport-book-magazine-rack', 'Green Apple Books'],
    ['grab-and-go-cooler', 'Pronto!'],
    ['sunglasses-display-tower', 'Sunglass Hut'],
    ['chocolate-confection-gondola', 'Socola Chocolatier'],
    ['airport-electronics-kiosk', 'InMotion'],
    ['duty-free-perfume-display', 'DFS Duty Free'],
    ['souvenir-gift-carousel', 'Mills Cargo'],
    ['airport-coffee-condiment-bar', "Peet's Coffee"],
    ['airport-pastry-vitrine', 'Illy Caffè'],
  ]);
  const rooms = t.plan.places.filter((p) => (p.kind === 'shop' || p.kind === 'food') && p.room >= 0);
  for (const [id, name] of examples) {
    const matches = [...stock].filter(
      ([f, m]) =>
        m === id &&
        rooms.some((p) => p.name === name && p.floor === f.floor && insidePolygon(layout.terminals.areas[p.room].poly, f.x, f.y)),
    );
    expect(matches.length, name).toBeGreaterThan(0);
  }
  expect(displayIds.sort()).toEqual([...examples.keys()].sort());
  for (const [f, id] of stock) {
    const { info } = models.get(id)!;
    const floor = FLOOR_HEIGHT[f.floor];
    const p = merchandisePlacement(f, info, floor);
    const matrix = placement(new Matrix4(), p.x, p.y, p.h, p.facing, p.sx, p.sy, p.sz);
    const center = new Vector3(...([0, 1, 2].map((axis) => info.box[axis] + info.size[axis] / 2) as [number, number, number])).applyMatrix4(
      matrix,
    );
    expect(center.x, id).toBeCloseTo(f.x, 5);
    expect(-center.z, id).toBeCloseTo(f.y, 5);
    const ux = Math.cos(f.heading),
      uy = Math.sin(f.heading);
    const front = new Vector3(0, 0, 1).transformDirection(matrix);
    expect(front.x * uy + front.z * ux, id + ' toward customers').toBeCloseTo(1, 5);
    let lowest = Infinity,
      highest = -Infinity;
    for (const x of [info.box[0], info.box[0] + info.size[0]])
      for (const y of [info.box[1], info.box[1] + info.size[1]])
        for (const z of [info.box[2], info.box[2] + info.size[2]]) {
          const v = new Vector3(x, y, z).applyMatrix4(matrix);
          const dx = v.x - f.x,
            dy = -v.z - f.y;
          expect(Math.abs(dx * ux + dy * uy), id + ' length').toBeLessThanOrEqual(f.length / 2 + 0.00001);
          expect(Math.abs(-dx * uy + dy * ux), id + ' depth').toBeLessThanOrEqual(f.width / 2 + 0.00001);
          lowest = Math.min(lowest, v.y);
          highest = Math.max(highest, v.y);
        }
    expect(lowest, id + ' floor').toBeCloseTo(floor, 5);
    expect(highest - lowest, id + ' catalog proportions').toBeCloseTo(info.size[1] * p.sx, 5);
    expect(highest - floor, id + ' height').toBeLessThanOrEqual(f.height + 0.00001);
    if (f.kind === 'counter') {
      const place = rooms.find(
        (p) => p.kind === 'food' && p.floor === f.floor && insidePolygon(layout.terminals.areas[p.room].poly, f.x, f.y),
      )!;
      expect(
        t.fittings.items.some(
          (i) =>
            i.kind === 'counter' &&
            i.floor === f.floor &&
            !stock.has(i) &&
            insidePolygon(layout.terminals.areas[place.room].poly, i.x, i.y),
        ),
        place.name + ' till',
      ).toBe(true);
    }
  }
});

it('draws visible stock behind the original transparent glass in its display case', () => {
  const panels = ['airport-pastry-vitrine', 'grab-and-go-cooler', 'souvenir-gift-carousel'];
  for (const [id, model] of loadModelsFromDisk(panels)) {
    const source = model.geometry;
    const solid = flatMaterial();
    const surfaces = merchandiseGlass(model, solid)!;
    expect(surfaces, id).toBeTruthy();
    const { geometry, materials } = surfaces;
    const index = geometry.index!;
    expect(index.count, id).toBe(source.index!.count);
    expect(geometry.getAttribute('position'), id).toBe(source.getAttribute('position'));
    expect(materials, id).toContain(solid);
    expect(
      materials.some((mat) => mat.transparent && !mat.depthWrite && mat.opacity > 0 && mat.opacity < 0.5),
      id,
    ).toBe(true);
    const original = new Map<string, number>();
    for (let i = 0; i < index.count; i += 3) {
      const key = [0, 1, 2].map((offset) => source.index!.getX(i + offset)).join('/');
      original.set(key, (original.get(key) ?? 0) + 1);
    }
    let counted = 0;
    for (const group of geometry.groups) {
      const material = materials[group.materialIndex!];
      expect(group.start, id).toBe(counted);
      for (let i = group.start; i < group.start + group.count; i += 3) {
        const triangle = [0, 1, 2].map((offset) => index.getX(i + offset));
        const key = triangle.join('/');
        if (!original.get(key)) throw Error(id + ' triangle repeated or missing');
        original.set(key, original.get(key)! - 1);
        for (const vertex of triangle) {
          const alpha = model.info.opacity![source.getAttribute('slot').getX(vertex)] ?? 1;
          if (alpha !== material.opacity) throw Error(id + ' opaque stock shares a pass with its glass');
        }
      }
      counted += group.count;
    }
    expect(counted, id).toBe(index.count);
    expect(
      [...original.values()].every((n) => n === 0),
      id,
    ).toBe(true);
  }
});
