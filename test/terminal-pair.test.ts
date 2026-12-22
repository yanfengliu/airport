// Recreate a two-person gate change with the submitted mesh transforms, including the
// coat sleeves, swinging hands and both pulled cases. Centre spacing misses collisions
// between a traveller and their companion's case when their strides are out of phase.
import { Box3, Matrix4, Ray, Triangle, Vector3, type BufferGeometry, type InstancedMesh } from 'three';
import { expect, it } from 'vitest';
import { PeopleLayer, TRAVELLERS } from '../src/render/dynamic/people-layer.ts';
import { WalkingCrowd } from '../src/render/dynamic/gait-crowd.ts';
import { CHECKED_STYLES } from '../src/render/models/luggage.ts';
import { carryOnKey } from '../src/sim/terminal/inspect.ts';
import { Obstacles } from '../src/sim/behaviour/walking/obstacles.ts';
import { ACT, People, ROLE } from '../src/sim/terminal/people.ts';
import { SPACING } from '../src/sim/terminal/queue.ts';
import { FLOOR } from '../src/sim/terminal/plan.ts';
import { CONFIG } from '../src/sim/config.ts';
import { loadModelsFromDisk } from './helpers/models.ts';
import { posedVertices } from './helpers/posed.ts';

function surface(geometry: BufferGeometry, points: Vector3[]) {
  const bounds = new Box3().setFromPoints(points);
  const candidates = (space: Box3) => {
    const index = geometry.index!, result: { face: Triangle; box: Box3 }[] = [];
    let box = new Box3();
    for (let k = 0; k < index.count; k += 3) {
      const a = points[index.getX(k)], b = points[index.getX(k + 1)], c = points[index.getX(k + 2)];
      box.makeEmpty().expandByPoint(a).expandByPoint(b).expandByPoint(c);
      if (!box.intersectsBox(space)) continue;
      result.push({ face: new Triangle(a, b, c), box });
      box = new Box3();
    }
    return result;
  };
  return { bounds, candidates };
}

function crosses(a: ReturnType<typeof surface>, b: ReturnType<typeof surface>) {
  if (!a.bounds.intersectsBox(b.bounds)) return false;
  const ray = new Ray(), hit = new Vector3();
  function cuts(p: Vector3, q: Vector3, t: Triangle) {
    ray.origin.copy(p);
    ray.direction.subVectors(q, p);
    return !!ray.intersectTriangle(t.a, t.b, t.c, false, hit) && hit.distanceToSquared(p) < ray.direction.lengthSq();
  }
  const through = (t: Triangle, u: Triangle) => cuts(t.a, t.b, u) || cuts(t.b, t.c, u) || cuts(t.c, t.a, u);
  const other = b.candidates(a.bounds);
  for (const p of a.candidates(b.bounds)) for (const q of other) {
    if (p.box.intersectsBox(q.box) && (through(p.face, q.face) || through(q.face, p.face))) return true;
  }
  return false;
}

it('keeps two departing adults and their rollers clear of each other walking, waiting and moving up in line', () => {
  const models = loadModelsFromDisk([...TRAVELLERS.map(([id]) => id), ...CHECKED_STYLES]);
  const layer = new PeopleLayer(8, models), p = new People(4, [], () => 7.2);
  const id = p.add(ROLE.passenger, FLOOR.airside, -1048.02, 207.56, 1.33, 0, 0x6464, 2);
  p.cabinLuggage[id] = 2;
  const transform = new Matrix4();
  function member(m: number) {
    const actor = layer['crowdOf'](p, id, m)!;
    const row = m && actor === layer['crowdOf'](p, id, 0) ? 1 : 0;
    actor.mesh.getMatrixAt(row, transform);
    // A close walker uses their own texture row, including the loaded arm.
    const live = actor instanceof WalkingCrowd ? actor.liveRows : undefined;
    const vertices = posedVertices(live ?? actor.model, live ? row : actor.look.getX(row), transform);
    const body = surface(actor.model.geometry, vertices.map(v => v.at));
    const key = carryOnKey(p.serial[id], m);
    const mesh = layer['bags'].group.children.find(o => o.userData.caseIds.includes(key)) as InstancedMesh;
    mesh.getMatrixAt(mesh.userData.caseIds.indexOf(key), transform);
    const xyz = mesh.geometry.attributes.position;
    const bag = surface(mesh.geometry, Array.from({ length: xyz.count }, (_, i) => new Vector3().fromBufferAttribute(xyz, i).applyMatrix4(transform)));
    return { body, bag };
  }
  const contacts: string[] = [];
  function draw(k: number, t0: number) {
    for (let j = 0; j < 5; j++) {
      layer.update(p, j / 5, 8, p.x[id], p.y[id], t0 + (k + j / 5) * CONFIG.dt);
      const a = member(0), b = member(1);
      if (crosses(a.body, b.body) || crosses(a.body, b.bag) || crosses(a.bag, b.body) || crosses(a.bag, b.bag)) contacts.push(p.serial[id] + ' at ' + k + '/' + j);
    }
  }
  // 13:36:51 at F10 was a fresh draw at the start of the half-second step.
  for (const serial of [10014, 1805, 4339, 107]) {
    p.serial[id] = serial;
    p.x[id] = -1048.02;
    p.y[id] = 207.56;
    p.facing[id] = 3 * Math.PI / 4;
    for (let k = 0; k < 12; k++) {
      p.px[id] = p.x[id];
      p.py[id] = p.y[id];
      p.act[id] = k < 8 ? ACT.walk : ACT.idle;
      if (k < 8) { p.x[id] -= 0.47; p.y[id] += 0.47; }
      draw(k, 49010.5);
    }
  }
  // The F10 queue advances by two places and waits. Only line motion is under test.
  p.serial[id] = 10014;
  p.act[id] = ACT.queued;
  p.facing[id] = 0;
  const pace = p.speed[id] * 1.2 * CONFIG.dt;
  for (let k = 0; k < 12; k++) {
    p.px[id] = p.x[id];
    p.py[id] = p.y[id];
    p.x[id] += Math.max(0, Math.min(pace, 2 * SPACING - (k % 6) * pace));
    draw(k, 49010.5);
  }
  expect(contacts.slice(0, 5)).toEqual([]);
});

it('lets the companion slide along a corner without jumping toward the leader', () => {
  // The bend near F10, translated to the origin. The leader clears the end
  // of the segment by 10 cm, then the follower needs the full 20 cm.
  const wall = new Obstacles();
  wall.add(-1.324, -2.551, 0, 0);
  wall.add(0, 0, -9.6, 4.7);
  const p = new People(4, [], () => 0);
  p.obstacles = [wall, wall, wall];
  const id = p.add(ROLE.passenger, FLOOR.airside, -1.88, 2.02, 1.33, 0, 0x6464, 2);
  p.serial[id] = 10014;
  p.cabinLuggage[id] = 2;
  p.act[id] = ACT.walk;
  const layer = new PeopleLayer(8, loadModelsFromDisk([TRAVELLERS[0][0], ...CHECKED_STYLES]));
  let previous: {x: number; y: number}[] = [], furthest = 0;
  for (let k = 0; k < 8; k++) {
    p.px[id] = p.x[id];
    p.py[id] = p.y[id];
    p.x[id] += 0.47;
    p.y[id] -= 0.47;
    for (let j = 0; j < 30; j++) {
      const alpha = j / 30, x = p.px[id] + alpha * (p.x[id] - p.px[id]), y = p.py[id] + alpha * (p.y[id] - p.py[id]);
      layer.update(p, alpha, 8, x, y, 49052.5 + (k + alpha) * CONFIG.dt);
      previous = layer['memberPoses'].slice(0, 2).map((member, m) => {
        expect(wall.crosses(x, y, member.x, member.y)).toBe(false);
        expect(wall.clearance(member.x, member.y, 0.2)).toBeGreaterThan(wall.clearance(x, y, 0.2) - 0.0001);
        if (previous[m]) furthest = Math.max(furthest, Math.hypot(member.x - previous[m].x, member.y - previous[m].y));
        return { x: member.x, y: member.y };
      });
    }
  }
  expect(furthest).toBeLessThan(0.08);
});

it('leaves the next party its place in line even when the party ahead stands close together', () => {
  const layer = new PeopleLayer(8, loadModelsFromDisk([TRAVELLERS[0][0]]));
  for (const jitter of [0, 0x6464, 0xc7c7]) {
    const p = new People(4, [], () => 0);
    const id = p.add(ROLE.passenger, FLOOR.airside, 10, 10, 1.33, 0, jitter, 2);
    p.act[id] = ACT.queued;
    p.facing[id] = 0;
    layer.update(p, 0, 8, 10, 10, jitter);
    const [a, b] = layer['memberPoses'];
    expect(a.x - b.x).toBeGreaterThan(0.64);
    expect(a.x - b.x).toBeLessThan(p.room(id) / 2 + 0.001);
    expect(Math.abs(a.y - b.y)).toBeLessThan(0.1);
  }
});
