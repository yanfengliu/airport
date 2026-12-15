import { Matrix4, Raycaster, ShaderMaterial, Vector3, type Mesh } from 'three';
import { expect, it } from 'vitest';
import { placement } from '../src/render/models/library.ts';
import { fixtureShade } from '../src/render/static/fixture-shade.ts';
import { cafeTable } from '../src/render/static/cafe-table.ts';
import { MODEL_OF } from '../src/render/static/interiors.ts';
import { claimBeltPoint } from '../src/shared/claim-belt.ts';
import { Sim } from '../src/sim/sim.ts';
import type { Fittings } from '../src/sim/terminal/fittings.ts';
import { FLOOR } from '../src/sim/terminal/plan.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';
import { loadModelsFromDisk } from './helpers/models.ts';
import { once } from './helpers/once.ts';

const terminals = once(() => new Sim(loadLayoutFromDisk(), { seed: 7, startTime: 6.5 * 3600, people: true }).terminals!);

/** Keep the real floor heights and model placements, isolating just the pieces under test. */
function only(parts: Partial<Fittings>) {
  const t = terminals();
  const fittings = { ...t.fittings, items: [], groups: [], carousels: [], ...parts };
  return Object.assign(Object.create(t) as typeof t, { fittings });
}

/** Cast down onto the actual triangles and interpolate their local metres. */
function contacts(mesh: Mesh, x: number, y: number) {
  const { shape, legs } = mesh.geometry.attributes;
  return new Raycaster(new Vector3(x, 30, -y), new Vector3(0, -1, 0)).intersectObject(mesh).map(hit => {
    const i = hit.face!.a;
    const u = Math.abs(hit.uv!.x), v = Math.abs(hit.uv!.y);
    const edge = Math.hypot(Math.max(0, u - shape.getX(i)), Math.max(0, v - shape.getY(i))) - shape.getZ(i);
    const foot = legs.getX(i) > 0 ? Math.hypot(u - legs.getX(i), v - legs.getY(i)) : Infinity;
    return { edge, foot, h: hit.point.y };
  });
}

it('shades every displayed café leg, pedestal, counter plinth and trestle at its actual model position, leaving the aisle clear', () => {
  const { fittings, plan } = terminals();
  for (const kind of ['table', 'counter', 'waitingSeats'] as const) {
    const f = fittings.items.find(f => f.kind === kind)!;
    const lv = f.floor === FLOOR.arrivals ? 'down' : 'up';
    const t = only({ items: [f] });
    const mesh = fixtureShade(t, lv)!;
    expect(fixtureShade(t, lv === 'up' ? 'down' : 'up')).toBeNull();
    const id = MODEL_OF[kind]!;
    const model = loadModelsFromDisk([id]).get(id)!;
    const p = model.geometry.attributes.position;
    const visible = kind === 'table' ? new Set(cafeTable(model).furniture.index!.array) : null;
    const h = plan.heightAt(f.floor, f.x, f.y);
    const world = placement(new Matrix4(), f.x, f.y, h, f.heading - Math.PI / 2);
    const feet: Vector3[] = [];
    const removed: Vector3[] = [];
    let plinth = 0;
    for (let i = 0; i < p.count; i++) {
      if (p.getY(i) > 0.025) continue;
      const local = new Vector3().fromBufferAttribute(p, i);
      const leg = kind === 'waitingSeats' || (kind === 'table' && local.length() > 0.3);
      const { x, z } = local.clone().applyMatrix4(world);
      const hits = contacts(mesh, x, -z).filter(hit => Math.abs(hit.h - h - 0.004) < 0.0001);
      if (visible && !visible.has(i)) {
        expect(local.z).toBeGreaterThan(0.35);
        expect(hits.every(hit => hit.foot >= 0.06)).toBe(true);
        if (!removed.some(pad => pad.distanceTo(local) < 0.12)) removed.push(local);
        continue;
      }
      if (leg) {
        expect(hits.some(hit => hit.foot < 0.06), kind).toBe(true);
        // Group corners of the same metal pad or chair leg, each at most 8 cm square.
        if (!feet.some(pad => pad.distanceTo(local) < 0.12)) feet.push(local);
      } else {
        expect(hits.some(hit => Math.abs(hit.edge) < 0.035), kind).toBe(true);
        plinth++;
      }
    }
    if (kind !== 'waitingSeats') expect(plinth).toBeGreaterThan(0);
    if (kind === 'table') {
      expect([...feet, ...removed]).toHaveLength(12);
      expect(feet).toHaveLength(8);
      expect(removed).toHaveLength(4);
    } else if (kind === 'waitingSeats') expect(feet).toHaveLength(4);
  }
});

it('puts a patch under every gate and lounge seat, including individual chairs in the mixed banks', () => {
  const { fittings, plan } = terminals();
  const { seats, groups } = fittings;
  const kinds = new Set<string>();
  let missed = 0;
  for (const g of groups) {
    if (g.kind === 'food') continue;
    const mesh = fixtureShade(only({ groups: [g] }), g.floor === FLOOR.arrivals ? 'down' : 'up')!;
    const n = mesh.geometry.attributes.position.count / 4;
    kinds.add(g.kind === 'lounge' ? 'lounge' : n === g.count ? 'armchairs' : 'beam');
    for (let k = 0; k < g.count; k++) {
      const i = (g.first + k) * 3, x = seats[i], y = seats[i + 1];
      const h = plan.heightAt(g.floor, x, y);
      if (!contacts(mesh, x, y).some(hit => Math.abs(hit.h - h - 0.004) < 0.0001 && hit.edge <= 0)) missed++;
    }
  }
  expect(kinds).toEqual(new Set(['lounge', 'armchairs', 'beam']));
  expect(missed).toBe(0);
});

it('follows every surveyed and round-ended claim belt round both ends and clear of the aisle', () => {
  const { carousels } = terminals().fittings;
  expect(carousels.some(c => c.track)).toBe(true);
  expect(carousels.some(c => !c.track)).toBe(true);
  for (const c of carousels) {
    const t = only({ carousels: [c] });
    const mesh = fixtureShade(t, 'down')!;
    expect(fixtureShade(t, 'up')).toBeNull();
    for (let i = 0; i < 32; i++) {
      const [x, y, angle] = claimBeltPoint(c, i / 32);
      // Cases ride 60 cm in from the outer lip, with the aisle on their right.
      const at = (d: number) => contacts(mesh, x + Math.sin(angle) * d, y - Math.cos(angle) * d);
      expect(at(0.62).some(hit => Math.abs(hit.h - c.level - 0.004) < 0.0001 && hit.edge > 0 && hit.edge < 0.1)).toBe(true);
      expect(at(1.1).some(hit => hit.edge < 0.4)).toBe(false);
    }
  }
});

it('draws a single depth-tested batch per level and keeps the shade of each storey at its floor', () => {
  const t = terminals();
  for (const lv of ['up', 'down'] as const) {
    const mesh = fixtureShade(t, lv)!;
    expect(mesh.material).toBeInstanceOf(ShaderMaterial);
    expect(mesh.material).toMatchObject({ transparent: true, depthTest: true, depthWrite: false });
    expect(mesh.geometry.groups).toHaveLength(0);
    expect(mesh.geometry.index!.array).toBeInstanceOf(Uint16Array);
    expect(mesh.geometry.index!.count / 3).toBeLessThan(lv === 'up' ? 25_000 : 2_000);
    const p = mesh.geometry.attributes.position;
    const floors = lv === 'down' ? [FLOOR.arrivals] : [FLOOR.landside, FLOOR.airside];
    let misplaced = 0;
    for (let i = 0; i < p.count; i++) {
      if (!floors.some(f => Math.abs(p.getY(i) - 0.004 - t.plan.heightAt(f, p.getX(i), -p.getZ(i))) < 0.0001)) misplaced++;
    }
    expect(misplaced).toBe(0);
    const items = t.fittings.items.filter(f => f.kind !== 'dryer' && (f.floor === FLOOR.arrivals) === (lv === 'down'));
    const seats = t.fittings.groups.filter(g => g.kind !== 'food' && (g.floor === FLOOR.arrivals) === (lv === 'down'));
    expect(p.count / 4).toBeGreaterThanOrEqual(items.length + seats.length);
  }
});
