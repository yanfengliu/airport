// Cases on a reclaim belt lie as they fell off the feed: turned every way, slid down to the lip or
// held a little higher, unevenly spaced; and still each rests on the drawn plates, inside the belt,
// clear of its neighbours and of the feed, and its owner's hand comes to its handle. Odd-size items,
// golf and ski bags, lie along the belt over two places, against the lip at their ends on a bend,
// and once lifted are pulled along on their wheels, their handle in the hand.
import * as THREE from 'three';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { CASE_AHEAD, caseLie, claimBeltIn, claimBeltLength, claimBeltPoint, claimPickupSpot } from '../src/shared/claim-belt.ts';
import { beltCaseMatrix, bendAtHip, CASE_GRIP, claimActor, handCaseMatrix, slotAtHandle } from '../src/render/dynamic/claim-case.ts';
import { claimPalm, withClaimMotions } from '../src/render/models/claim-motion.ts';
import { CHECKED_STYLES, checkedBody, checkedGeometry, checkedStyle, ODD_MODELS } from '../src/render/models/luggage.ts';
import { ODD_KINDS, oddCaseId } from '../src/shared/odd-size.ts';
import { placement } from '../src/render/models/library.ts';
import { MeshBuilder } from '../src/render/builder.ts';
import { claimFeed } from '../src/render/static/claim-feed.ts';
import { buildInteriors } from '../src/render/static/interiors.ts';
import { BaggageClaim } from '../src/sim/terminal/baggage-claim.ts';
import type { Carousel } from '../src/sim/terminal/fittings.ts';
import { FLOOR, FLOOR_HEIGHT } from '../src/sim/terminal/plan.ts';
import { Sim } from '../src/sim/sim.ts';
import { standInCanvases } from './helpers/canvas.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';
import { loadModelsFromDisk } from './helpers/models.ts';
import { undersideGap, undersideSamples } from './helpers/surface-gap.ts';

const MODULE = 'baggage-reclaim-carousel-7ceef0';
const models = loadModelsFromDisk([...CHECKED_STYLES, ...Object.values(ODD_MODELS), MODULE, 'spinner-suitcase-1a55f1', 'traveller-92f20c']);
const airport = new Sim(loadLayoutFromDisk(), { seed: 7, startTime: 8 * 3600, people: true }).terminals!;
const carousels = airport.fittings.carousels;
/** One belt of each kind: one drawn from the catalogue's module along a surveyed outline, one laid out with round ends. */
const belts = [carousels.findIndex(c => c.track), carousels.findIndex(c => !c.track)];
/** Those, and the belt of the odd-size claim for Terminal 3's claim hall (boarding areas E and F). */
const oddBelts = [...belts, airport['oddBeltOf'].get(airport.plan.claim.get('F')!.domestic.id)!];
/** An odd-size item of each kind in turn. */
const oddId = (k: number) => oddCaseId(300 + k, ODD_KINDS[k % ODD_KINDS.length]);
const degrees = (radians: number) => radians * 180 / Math.PI;
let scene: ReturnType<typeof buildInteriors>;
beforeAll(() => {
  standInCanvases();
  try { scene = buildInteriors(airport.map, airport, models); } finally { vi.unstubAllGlobals(); }
  scene.arrivals.updateMatrixWorld(true);
});

/** Everything drawn on the arrivals level within `r` of a belt, copies of models included, as one mesh: what a case there could rest on or run into. */
function drawnNear(c: Carousel, r: number): THREE.Mesh {
  const corners: number[] = [];
  const v = new THREE.Vector3(), world = new THREE.Matrix4(), copy = new THREE.Matrix4();
  scene.arrivals.traverse(object => {
    const mesh = object as THREE.Mesh;
    if (!mesh.isMesh || /claim-bags|sign/.test(mesh.name)) return;
    const position = mesh.geometry.getAttribute('position'), index = mesh.geometry.getIndex();
    const add = (m: THREE.Matrix4) => {
      const count = index ? index.count : position.count;
      for (let i = 0; i < count; i += 3) {
        const at = [0, 1, 2].map(k => v.fromBufferAttribute(position, index ? index.getX(i + k) : i + k).applyMatrix4(m).toArray());
        if (at.every(p => Math.hypot(p[0] - c.x, -p[2] - c.y) > r)) continue;
        for (const p of at) corners.push(...p);
      }
    };
    const instanced = mesh as THREE.InstancedMesh;
    if (!instanced.isInstancedMesh) return add(mesh.matrixWorld);
    for (let i = 0; i < instanced.count; i++) {
      world.multiplyMatrices(mesh.matrixWorld, instanced.getMatrixAt(i, copy));
      // A copy of a model is not within reach of a belt unless its own place is.
      if (Math.hypot(world.elements[12] - c.x, -world.elements[14] - c.y) < r + 10) add(world);
    }
  });
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(corners, 3));
  geometry.setIndex([...Array(corners.length / 3).keys()]);
  return new THREE.Mesh(geometry);
}

/** The corners of the underside of a case as drawn, in plan. */
function footprint(id: number, matrix: THREE.Matrix4): [number, number][] {
  const b = checkedBody(models, id), v = new THREE.Vector3();
  return [[b.left, b.bottom], [b.right, b.bottom], [b.right, b.top], [b.left, b.top]].map(([x, y]) => {
    v.set(x, y, b.back).applyMatrix4(matrix);
    return [v.x, -v.z] as [number, number];
  });
}

/** How far in from the outer rim of a belt a point in plan is, beside the belt's run at `phase`. */
function inFromRim(c: Carousel, phase: number, [x, y]: [number, number]): number {
  const [px, py, heading] = claimBeltPoint(c, phase);
  return 0.6 + (x - px) * -Math.sin(heading) + (y - py) * Math.cos(heading);
}

/** Two convex outlines in plan overlap, or come within `gap` of each other. */
function near(a: [number, number][], b: [number, number][], gap: number): boolean {
  for (const shape of [a, b]) for (let i = 0; i < shape.length; i++) {
    const [x0, y0] = shape[i], [x1, y1] = shape[(i + 1) % shape.length];
    const length = Math.hypot(x1 - x0, y1 - y0), nx = (y1 - y0) / length, ny = (x0 - x1) / length;
    const span = (s: [number, number][]) => s.map(([x, y]) => x * nx + y * ny);
    if (Math.min(...span(a)) > Math.max(...span(b)) + gap || Math.min(...span(b)) > Math.max(...span(a)) + gap) return false;
  }
  return true;
}

/** Every slot of a belt filled from the feed and gone round once, as the simulation has them. */
function fullBelt(index: number): { id: number; phase: number }[] {
  const ledger = new BaggageClaim(carousels, { arrived: 0, delivered: 0, collected: 0, lost: 0, swept: 0 });
  const slots = Math.floor(claimBeltLength(carousels[index]) / 1.25);
  for (let k = 0; k < slots; k++) ledger.register(5000 + k * 13, 9000 + k, 1, index, 0, false);
  const loop = claimBeltLength(carousels[index]) / 0.5;
  ledger.advance(loop * 1.5, () => false);
  const on = ledger.cases(index, loop * 1.5);
  expect(on).toHaveLength(slots);
  return on.map(c => ({ id: c.id, phase: c.phase }));
}

describe('cases on a reclaim belt', () => {
  it('lie as they fell, turned every way and unevenly spaced, the same each time', () => {
    const lies = Array.from({ length: 2000 }, (_, id) => caseLie(id));
    const share = (test: (l: ReturnType<typeof caseLie>) => boolean) => lies.filter(test).length / lies.length;
    expect(share(l => Math.abs(degrees(l.turn)) < 25)).toBeGreaterThan(0.2);
    expect(share(l => Math.abs(degrees(l.turn)) < 25)).toBeLessThan(0.4);
    expect(share(l => Math.abs(degrees(l.turn)) > 70)).toBeGreaterThan(0.2);
    expect(share(l => l.turn > 0)).toBeGreaterThan(0.45);
    expect(share(l => l.turn < 0)).toBeGreaterThan(0.45);
    expect(Math.max(...lies.map(l => Math.abs(degrees(l.turn))))).toBeLessThanOrEqual(100);
    expect(Math.max(...lies.map(l => Math.abs(l.ahead)))).toBeLessThanOrEqual(CASE_AHEAD);
    const mean = lies.reduce((s, l) => s + l.ahead, 0) / lies.length;
    expect(Math.sqrt(lies.reduce((s, l) => s + (l.ahead - mean) ** 2, 0) / lies.length)).toBeGreaterThan(0.08);
    expect(share(l => l.caught > 0)).toBeGreaterThan(0.15);
    expect(share(l => l.caught > 0)).toBeLessThan(0.35);
    expect(caseLie(1234)).toEqual(caseLie(1234));
    // On a full belt no two neighbours lie alike, nor at one spacing.
    for (const index of belts) {
      const c = carousels[index], on = fullBelt(index).sort((a, b) => a.phase - b.phase);
      const middles = on.map(({ id, phase }) => {
        const outline = footprint(id, beltCaseMatrix(new THREE.Matrix4(), c, phase, Infinity, checkedBody(models, id), caseLie(id)));
        return [outline.reduce((s, p) => s + p[0], 0) / 4, outline.reduce((s, p) => s + p[1], 0) / 4];
      });
      const spacing = middles.map((m, i) => Math.hypot(m[0] - middles[(i + 1) % middles.length][0], m[1] - middles[(i + 1) % middles.length][1]));
      const average = spacing.reduce((s, d) => s + d, 0) / spacing.length;
      expect(Math.sqrt(spacing.reduce((s, d) => s + (d - average) ** 2, 0) / spacing.length), `spacing at belt ${index}`).toBeGreaterThan(0.1);
      const turns = on.map(({ id }) => degrees(caseLie(id).turn));
      expect(new Set(turns.map(t => Math.round(t / 10))).size, `turns at belt ${index}`).toBeGreaterThan(10);
    }
  });

  it.each(belts)('rest on the drawn plates all round belt %i, its bends and its feed included', index => {
    const c = carousels[index], ground = drawnNear(c, 30);
    const styles = new Set<string>();
    for (let k = 0; k < 90; k++) {
      const id = 7000 + k * 31, phase = (k * 0.6180339887) % 1;
      styles.add(checkedStyle(id));
      const matrix = beltCaseMatrix(new THREE.Matrix4(), c, phase, Infinity, checkedBody(models, id), caseLie(id));
      const gap = undersideGap(checkedGeometry(models, id)!, matrix, ground);
      const lie = caseLie(id);
      expect(gap, `${checkedStyle(id)} at ${phase.toFixed(3)} turned ${degrees(lie.turn).toFixed(0)}°, held ${lie.caught.toFixed(2)} m`).toBeGreaterThan(-0.012);
      expect(gap, `${checkedStyle(id)} at ${phase.toFixed(3)} turned ${degrees(lie.turn).toFixed(0)}°, held ${lie.caught.toFixed(2)} m`).toBeLessThan(0.012);
    }
    expect(styles).toEqual(new Set(CHECKED_STYLES));
  }, 60_000);

  it.each(belts)('stay on the plates of belt %i, against its lip unless held, clear of the feed and of each other', index => {
    const c = carousels[index], on = fullBelt(index).sort((a, b) => a.phase - b.phase);
    // The inlet the feed puts cases on the belt from: no case riding round reaches in as far as its end.
    const inlet = claimFeed(new MeshBuilder(), c, FLOOR_HEIGHT[FLOOR.arrivals]);
    const [left, bottom, back, width, height, depth] = models.get(MODULE)!.info.box;
    const toInlet = placement(new THREE.Matrix4(), inlet.x, inlet.y, inlet.h, inlet.facing, inlet.sx, inlet.sy, inlet.sz);
    const inletEnd = Math.min(...[left, left + width].flatMap(x => [back, back + depth].map(z =>
      inFromRim(c, 0, (([px, , pz]) => [px, -pz] as [number, number])(new THREE.Vector3(x, bottom + height, z).applyMatrix4(toInlet).toArray())))));
    expect(inletEnd).toBeGreaterThan(0.9);
    const outlines = on.map(({ id, phase }) => footprint(id, beltCaseMatrix(new THREE.Matrix4(), c, phase, Infinity, checkedBody(models, id), caseLie(id))));
    on.forEach(({ id, phase }, i) => {
      const lie = caseLie(id), depths = outlines[i].map(p => inFromRim(c, phase + lie.ahead / claimBeltLength(c), p));
      const what = `${checkedStyle(id)} at ${phase.toFixed(3)} turned ${degrees(lie.turn).toFixed(0)}°, held ${lie.caught.toFixed(2)} m`;
      // Its underside not over the rim, and down at the lip where the plates begin, 0.14 m in, unless it was held further up.
      expect(Math.min(...depths), what).toBeGreaterThan(-0.03);
      expect(Math.min(...depths), what).toBeLessThan(0.14 + lie.caught + 0.01);
      // A handle may reach out over the lip, but a case's side may not: one lying along the belt rests further in than the end of one lying square.
      const square = footprint(id, beltCaseMatrix(new THREE.Matrix4(), c, phase, Infinity, checkedBody(models, id), { ...lie, turn: 0, caught: 0 }));
      if (Math.abs(degrees(lie.turn)) > 60) expect(Math.min(...depths) - Math.min(...square.map(p => inFromRim(c, phase + lie.ahead / claimBeltLength(c), p))), what).toBeGreaterThan(0.04);
      expect(Math.max(...depths), what).toBeLessThan(Math.min(inletEnd, 1.06) - 0.03);
      const next = (i + 1) % on.length;
      expect(near(outlines[i], outlines[next], 0.02), `${what} and the next`).toBe(false);
    });
  });

  it.each(belts)('bring each handle to its owner at belt %i: the hand on it after a short step, leaning no further than a person can', index => {
    const c = carousels[index], length = claimBeltLength(c), model = withClaimMotions(models.get('traveller-92f20c')!);
    const level = FLOOR_HEIGHT[FLOOR.arrivals], path = Array.from({ length: 2000 }, (_, k) => claimBeltPoint(c, k / 2000));
    // Owners wait where the simulation stands them, beside a straight run of the belt.
    const stances = airport['claimStances'][index];
    expect(stances.length).toBeGreaterThan(10);
    for (let k = 0; k < 60; k++) {
      const id = 11000 + k * 17, owner = stances[(k * 7) % stances.length].phase;
      // The simulation's own timing: the slot its case is in when the owner's hand comes to it.
      const ledger = new BaggageClaim(carousels, { arrived: 0, delivered: 0, collected: 0, lost: 0, swept: 0 });
      ledger.register(id, 1, 1, index, 0, false);
      ledger.advance(0, () => false);
      const contact = ledger.pickup(1, index, owner, 1).wait + 1;
      const slot = ledger.cases(index, contact - 1e-6)[0].phase;
      expect(Math.abs(((slot - slotAtHandle(c, owner, id)) % 1 + 1.5) % 1 - 0.5) * length).toBeLessThan(0.002);
      const grip = CASE_GRIP.clone().applyMatrix4(beltCaseMatrix(new THREE.Matrix4(), c, slot, Infinity, checkedBody(models, id), caseLie(id)));
      const [sx, sy, facing] = claimPickupSpot(c, owner);
      const what = `${checkedStyle(id)} turned ${degrees(caseLie(id).turn).toFixed(0)}° for an owner at ${owner.toFixed(3)}`;
      // Its handle comes by within a short step of the owner, along the belt, and within reach across it.
      const along = (grip.x - sx) * Math.sin(facing) - (-grip.z - sy) * Math.cos(facing);
      const across = (grip.x - sx) * Math.cos(facing) + (-grip.z - sy) * Math.sin(facing);
      expect(Math.abs(along), what).toBeLessThan(0.15);
      expect(across, what).toBeGreaterThan(0.4);
      expect(across, what).toBeLessThan(0.95);
      // The owner as drawn when the hand meets it: the palm on the handle, standing outside the rim, near the spot waited at, bent as a person bends.
      const item = { id, member: 0, side: k % 2, carousel: index, contactPhase: owner, reachAt: contact - 0.55, contactAt: contact, liftedAt: contact + 0.7 };
      const actor = claimActor(model, item, c, contact, sx, sy, level, facing, 1, 0, k % 2, checkedBody(models, id));
      const palm = claimPalm(model, actor.frame, actor.hand, new THREE.Vector3());
      bendAtHip(bendAtHip(palm, actor.pitch, actor.hip), actor.ankle, 0).applyMatrix4(placement(new THREE.Matrix4(), actor.x, actor.y, actor.h, actor.face, 1, 1, 1));
      expect(palm.distanceTo(grip), what).toBeLessThan(0.002);
      expect(Math.min(...path.map(([x, y]) => Math.hypot(actor.x - x, actor.y - y))), what).toBeGreaterThan(0.9);
      // No more than a step: how far the handle lies along from them, the reaching hand's own reach to the side, and in to the edge.
      expect(Math.hypot(actor.x - sx, actor.y - sy), what).toBeLessThan(0.3);
      expect(degrees(actor.pitch), what).toBeLessThan(75);
      expect(degrees(Math.abs(actor.ankle)), what).toBeLessThan(20);
      // The step is taken before the lean: the feet stay where they are set down until the case is lifted.
      const at = (time: number) => claimActor(model, item, c, time, sx, sy, level, facing, 1, 0, k % 2, checkedBody(models, id));
      for (const time of [item.reachAt + 0.35, item.liftedAt - 0.01]) {
        const then = at(time);
        expect(Math.hypot(actor.x - then.x, actor.y - then.y), what).toBeLessThan(0.01);
      }
      // And it is a step, not a lunge: up to the belt and back no faster than a person walks.
      let fastest = 0;
      for (let time = item.reachAt; time < item.liftedAt + 0.8; time += 0.02) {
        const from = at(time), to = at(time + 0.02);
        fastest = Math.max(fastest, Math.hypot(to.x - from.x, to.y - from.y) / 0.02);
      }
      expect(fastest, what).toBeLessThan(1.2);
    }
  });
});

describe('odd-size items on a reclaim belt and in the hand', () => {
  const degreesOff = (turn: number) => Math.abs(Math.abs(degrees(turn)) - 90);
  /**
   * How far in from the outer rim of a belt a point in plan is: from the nearest side of a surveyed
   * outline, or beside the nearest point of the run of a belt with round ends, its rim 0.6 m out.
   */
  const inFromNearestRim = (c: Carousel, path: [number, number, number][], [x, y]: [number, number]) => {
    if (c.track) {
      const r = c.track.outline;
      let nearest = Infinity, inside = false;
      for (let i = 0; i < r.length; i += 2) {
        const j = (i + 2) % r.length, dx = r[j] - r[i], dy = r[j + 1] - r[i + 1];
        const t = Math.max(0, Math.min(1, ((x - r[i]) * dx + (y - r[i + 1]) * dy) / (dx * dx + dy * dy)));
        nearest = Math.min(nearest, Math.hypot(x - r[i] - dx * t, y - r[i + 1] - dy * t));
        if ((r[i + 1] > y) !== (r[j + 1] > y) && x < r[i] + (y - r[i + 1]) * dx / dy) inside = !inside;
      }
      return inside ? nearest : -nearest;
    }
    let best = 0, nearest = Infinity;
    path.forEach(([px, py], k) => { const d = Math.hypot(px - x, py - y); if (d < nearest) { nearest = d; best = k; } });
    return inFromRim(c, best / path.length, [x, y]);
  };

  it('are laid by how far in from the run of every belt the plates are under them: square to the nearest side of a surveyed outline, out from the line between round ends', () => {
    carousels.forEach((c, index) => {
      const offsets = [-0.55, -0.46, -0.2, 0, 0.3, 0.55];
      if (!c.track) {
        for (let k = 0; k < 200; k++) {
          const [x, y, heading] = claimBeltPoint(c, k / 200);
          for (const a of offsets) expect(claimBeltIn(c, x - Math.sin(heading) * a, y + Math.cos(heading) * a), `belt ${index}`).toBeCloseTo(a, 9);
        }
        return;
      }
      // Square to each side at its middle; never further in than from the side beside it anywhere.
      const r = c.track.path;
      for (let i = 0; i < r.length; i += 2) {
        const j = (i + 2) % r.length, length = Math.hypot(r[j] - r[i], r[j + 1] - r[i + 1]);
        const nx = -(r[j + 1] - r[i + 1]) / length, ny = (r[j] - r[i]) / length;
        for (const t of [0.5, 0.1, 0.9]) for (const a of offsets) {
          const x = r[i] + (r[j] - r[i]) * t + nx * a, y = r[i + 1] + (r[j + 1] - r[i + 1]) * t + ny * a, inn = claimBeltIn(c, x, y);
          if (t === 0.5) expect(inn, `belt ${index} side ${i / 2}`).toBeCloseTo(a, 9);
          else expect(inn, `belt ${index} side ${i / 2}`).toBeLessThanOrEqual(a + 1e-9);
        }
      }
    });
  });

  it('lie along the belt, a few degrees off straight, over two places, the same each time', () => {
    for (let k = 0; k < 200; k++) {
      const lie = caseLie(oddId(k));
      expect(degreesOff(lie.turn)).toBeLessThanOrEqual(6);
      expect(lie.ahead).toBeGreaterThanOrEqual(-1.25 / 2 - 0.1 - 1e-9);
      expect(lie.ahead).toBeLessThanOrEqual(-1.25 / 2 + 0.1 + 1e-9);
      expect(lie.caught).toBe(0);
    }
    expect(caseLie(oddId(3))).toEqual(caseLie(oddId(3)));
  });

  it.each(oddBelts)('rest on the drawn plates all round belt %i, its bends included, either side of their middle', index => {
    const c = carousels[index], ground = drawnNear(c, 30);
    for (let k = 0; k < 60; k++) {
      const id = oddId(k), phase = (k * 0.6180339887) % 1, lie = caseLie(id), body = checkedBody(models, id);
      const matrix = beltCaseMatrix(new THREE.Matrix4(), c, phase, Infinity, body, lie);
      // Sampled finely enough to find the one place a long stiff thing may rest on, and either side
      // of its middle along it: so not on one end, or on one point, with the rest in the air.
      const samples = undersideSamples(checkedGeometry(models, id)!, matrix, ground, 0.03), middle = (body.bottom + body.top) / 2;
      const lowest = (part: typeof samples) => Math.min(...part.map(s => s.gap));
      const what = `${checkedStyle(id)} at ${phase.toFixed(3)} turned ${degrees(lie.turn).toFixed(0)}°`;
      expect(lowest(samples), what).toBeGreaterThan(-0.012);
      expect(lowest(samples.filter(s => s.at.y < middle)), `${what}, nearer its foot`).toBeLessThan(0.012);
      expect(lowest(samples.filter(s => s.at.y >= middle)), `${what}, nearer its head`).toBeLessThan(0.012);
    }
  }, 60_000);

  it.each(oddBelts)('stay on the plates of belt %i among cases, against the lip at their ends, clear of each other', index => {
    const c = carousels[index], length = claimBeltLength(c), path = Array.from({ length: 2000 }, (_, k) => claimBeltPoint(c, k / 2000));
    // A belt filled from the feed, every third thing an odd-size item, gone round once and a half.
    const ledger = new BaggageClaim(carousels, { arrived: 0, delivered: 0, collected: 0, lost: 0, swept: 0 });
    const slots = Math.floor(length / 1.25);
    for (let k = 0; k < slots; k++) ledger.register(k % 3 === 1 ? oddId(k) : 5000 + k * 13, 9000 + k, 1, index, 0, false);
    const loop = length / 0.5;
    ledger.advance(loop * 3, () => false);
    const on = ledger.cases(index, loop * 3).sort((a, b) => a.phase - b.phase);
    expect(on.filter(b => b.id >= 2 ** 30).length).toBeGreaterThan(3);
    const outlines = on.map(({ id, phase }) => footprint(id, beltCaseMatrix(new THREE.Matrix4(), c, phase, Infinity, checkedBody(models, id), caseLie(id))));
    on.forEach(({ id, phase }, i) => {
      const what = `${checkedStyle(id)} at ${phase.toFixed(3)} turned ${degrees(caseLie(id).turn).toFixed(0)}°`;
      if (id >= 2 ** 30) {
        const depths = outlines[i].map(p => inFromNearestRim(c, path, p));
        // Not over the rim, down at the lip where the plates begin, and short of the island.
        expect(Math.min(...depths), what).toBeGreaterThan(-0.03);
        expect(Math.min(...depths), what).toBeLessThan(0.15);
        expect(Math.max(...depths), what).toBeLessThan(1.03);
      }
      const next = (i + 1) % on.length;
      expect(near(outlines[i], outlines[next], 0.02), `${what} and the next`).toBe(false);
    });
  });

  it.each(oddBelts)('bring each handle to its owner at belt %i, who pulls it away on its wheels', index => {
    const c = carousels[index], length = claimBeltLength(c), model = withClaimMotions(models.get('traveller-92f20c')!);
    const level = FLOOR_HEIGHT[FLOOR.arrivals], stances = airport['claimStances'][index];
    const poses = model.info.poses!, pull = poses.pull;
    for (let k = 0; k < 30; k++) {
      const id = oddId(k), owner = stances[(k * 7) % stances.length].phase;
      const ledger = new BaggageClaim(carousels, { arrived: 0, delivered: 0, collected: 0, lost: 0, swept: 0 });
      ledger.register(id, 1, 1, index, 0, false);
      ledger.advance(0, () => false);
      const contact = ledger.pickup(1, index, owner, 1).wait + 1;
      const slot = ledger.cases(index, contact - 1e-6)[0].phase;
      expect(Math.abs(((slot - slotAtHandle(c, owner, id)) % 1 + 1.5) % 1 - 0.5) * length).toBeLessThan(0.002);
      const body = checkedBody(models, id), lie = caseLie(id);
      const grip = CASE_GRIP.clone().multiplyScalar(body.scale!).applyMatrix4(new THREE.Matrix4().makeScale(1 / body.scale!, 1 / body.scale!, 1 / body.scale!))
        .applyMatrix4(beltCaseMatrix(new THREE.Matrix4(), c, slot, Infinity, body, lie));
      const [sx, sy, facing] = claimPickupSpot(c, owner);
      const what = `${checkedStyle(id)} turned ${degrees(lie.turn).toFixed(0)}° for an owner at ${owner.toFixed(3)}`;
      const along = (grip.x - sx) * Math.sin(facing) - (-grip.z - sy) * Math.cos(facing);
      const across = (grip.x - sx) * Math.cos(facing) + (-grip.z - sy) * Math.sin(facing);
      expect(Math.abs(along), what).toBeLessThan(0.15);
      expect(across, what).toBeGreaterThan(0.4);
      expect(across, what).toBeLessThan(0.95);
      // Taken as the party shared out its things: in its owner's hand 0, the hand they pull it with.
      const item = ledger.passengerCases(1, contact)[0];
      expect(item, what).toMatchObject({ id, member: 0, side: 0, contactAt: contact });
      const actor = claimActor(model, item, c, contact, sx, sy, level, facing, 1, 0, item.side, body, true, 1);
      const palm = claimPalm(model, actor.frame, actor.hand, new THREE.Vector3());
      bendAtHip(bendAtHip(palm, actor.pitch, actor.hip), actor.ankle, 0).applyMatrix4(placement(new THREE.Matrix4(), actor.x, actor.y, actor.h, actor.face, 1, 1, 1));
      expect(palm.distanceTo(grip), what).toBeLessThan(0.002);
      expect(degrees(actor.pitch), what).toBeLessThan(75);
      expect(degrees(Math.abs(actor.ankle)), what).toBeLessThan(20);
      // Lifted and walking off with it, or standing with it: their own walk with the arm that pulls held out and back, the handle in the hand, the wheels on the floor behind them, the bag back from the hand to its wheels, tilted back between 35° and 70°.
      const shape = checkedGeometry(models, id)!, v = new THREE.Vector3();
      for (const [walking, walked] of [[true, 0], [true, 0.35], [true, 0.7], [true, 1.05], [false, 0.2]] as const) {
        const time = item.liftedAt + 1, x = sx + 3 * Math.cos(facing), y = sy + 3 * Math.sin(facing);
        const walker = claimActor(model, item, c, time, x, y, level, facing, 1, walked, item.side, body, walking, 1);
        if (walking) expect(walker.frame - pull[0], what).toBeGreaterThanOrEqual(0);
        if (walking) expect(walker.frame - pull[0], what).toBeLessThan(pull[1]);
        else expect(walker.frame, what).toBe(poses.pullStand[0]);
        const transform = handCaseMatrix(new THREE.Matrix4(), model, walker, item, c, 1, time, item.side, body);
        const hand = claimPalm(model, walker.frame, item.side, new THREE.Vector3()).applyMatrix4(placement(new THREE.Matrix4(), walker.x, walker.y, walker.h, walker.face, 1, 1, 1));
        expect(CASE_GRIP.clone().applyMatrix4(transform).distanceTo(hand), what).toBeLessThan(0.002);
        // How far ahead of the walker along the way they face.
        const ahead = (p: THREE.Vector3) => (p.x - walker.x) * Math.cos(walker.face) + (-p.z - walker.y) * Math.sin(walker.face);
        let lowest = Infinity, wheels = 0, middle = 0;
        const xyz = shape.getAttribute('position');
        for (let i = 0; i < xyz.count; i++) {
          v.fromBufferAttribute(xyz, i).applyMatrix4(transform);
          if (v.y < lowest) { lowest = v.y; wheels = ahead(v); }
          middle += ahead(v) / xyz.count;
        }
        expect(Math.abs(lowest - level), what).toBeLessThan(0.01);
        expect(wheels, what).toBeLessThan(-0.3);
        expect(middle - ahead(hand), what).toBeLessThan(-0.3);
        const up = new THREE.Vector3(0, 1, 0).transformDirection(transform);
        expect(degrees(Math.acos(up.y)), what).toBeGreaterThan(35);
        expect(degrees(Math.acos(up.y)), what).toBeLessThan(70);
      }
    }
  });
});
