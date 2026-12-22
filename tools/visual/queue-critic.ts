// The check-in approach which first showed a roller going through three
// posts. Reuse the same lane fitter, skin rows and luggage batches as the
// terminal. A centre-to-centre distance misses both the web and the base.
import { pathToFileURL } from 'node:url';
import { Box3, DirectionalLight, Matrix4, PerspectiveCamera, Ray, Triangle, Vector3,
  type BufferGeometry, type InstancedMesh, type Mesh } from 'three';
import { Obstacles } from '../../src/sim/behaviour/walking/obstacles.ts';
import { CONFIG } from '../../src/sim/config.ts';
import { carryOnKey } from '../../src/sim/terminal/inspect.ts';
import { ACT, People, ROLE } from '../../src/sim/terminal/people.ts';
import { FLOOR } from '../../src/sim/terminal/plan.ts';
import { ServiceQueue } from '../../src/sim/terminal/queue.ts';
import { PeopleLayer, TRAVELLERS } from '../../src/render/dynamic/people-layer.ts';
import { WalkingCrowd } from '../../src/render/dynamic/gait-crowd.ts';
import { claimPalm } from '../../src/render/models/claim-motion.ts';
import type { Model } from '../../src/render/models/library.ts';
import { checkedStyle, CHECKED_STYLES, personalStyle, pulledGrip, travelModel } from '../../src/render/models/luggage.ts';
import { fitQueue, queueMesh } from '../../src/render/static/checkin-queue.ts';
import { STANCHIONS } from '../../src/render/static/interiors.ts';
import { loadModelsFromDisk } from '../../test/helpers/models.ts';
import { results, type Finding } from './critic-result.ts';

// Seed 7, departures level 1, check-in 132, 08:30:00. Half-second samples
// on 62cdb73 before the change to aircraft taxiing. Repeat the stop for 1.5 s.
const route = { x: -735.318061, y: -272.580760, length: 18, width: 10, heading: -3.23891733 };
const path = [
  [-725.762146, -275.40744], [-725.718323, -274.736786], [-725.674438, -274.066132],
  [-725.630615, -273.395477], [-725.586731, -272.724823], [-725.542908, -272.054169],
  [-725.499023, -271.383514], [-725.4552, -270.71283], [-725.411316, -270.042175],
  [-725.384521, -269.63205], [-726.053467, -269.566742], [-726.628601, -269.51059],
  [-727.290283, -269.392609], [-727.36853, -269.378662], [-728.037476, -269.313354],
  [-728.70636, -269.248047], [-729.374634, -269.1828], [-730.042908, -269.117554],
  [-730.658691, -269.057434],
];
const serial = 1530, checked = 2273;
const rate = 30, duration = 10.5;
const matrix = new Matrix4(), second = new Vector3(), sample = new Vector3();

function skin(a: Float32Array, k: number, x: number, y: number, z: number, v: Vector3) {
  v.set(a[k]*x + a[k+1]*y + a[k+2]*z + a[k+3],
    a[k+4]*x + a[k+5]*y + a[k+6]*z + a[k+7], a[k+8]*x + a[k+9]*y + a[k+10]*z + a[k+11]);
}

class Surface {
  readonly geometry: BufferGeometry;
  readonly bounds = new Box3();
  private readonly points: Vector3[];

  constructor(geometry: BufferGeometry) {
    this.geometry = geometry;
    this.points = Array.from({ length: geometry.attributes.position.count }, () => new Vector3());
  }

  place(at: Matrix4) {
    this.bounds.makeEmpty();
    const p = this.geometry.attributes.position;
    for (let i = 0; i < p.count; i++) this.bounds.expandByPoint(this.points[i].fromBufferAttribute(p, i).applyMatrix4(at));
    return this;
  }

  pose(model: Model, row: number, at: Matrix4, lean: number, hip: number) {
    const { position, bone, portrait } = this.geometry.attributes;
    const c = Math.cos(lean), s = Math.sin(lean), a = model.poses!, first = model.info.bones! * row;
    this.bounds.makeEmpty();
    for (let i = 0; i < position.count; i++) {
      const x = position.getX(i), y = position.getY(i), z = position.getZ(i), b = bone.getX(i);
      const v = this.points[i], code = portrait?.getW(i) ?? 0;
      skin(a, 12 * (first + b), x, y, z, v);
      // Two-joint seams on the detailed coat. Match cloth-skin.ts.
      if (code > 0 && code < 8388608 && b < 22) {
        skin(a, 12 * (first + Math.floor(code / 256)), x, y, z, second);
        v.lerp(second, (code % 256) / 255);
      }
      if (lean && ((b >= 1 && b <= 13) || b >= 22)) {
        const dy = v.y - hip;
        v.y = hip + c * dy - s * v.z;
        v.z = s * dy + c * v.z;
      }
      this.bounds.expandByPoint(v.applyMatrix4(at));
    }
  }

  within(bounds: Box3, excludeGrip: boolean) {
    const { index, attributes } = this.geometry, p = this.points;
    const faces: { face: Triangle; box: Box3 }[] = [];
    let box = new Box3();
    for (let i = 0, n = index?.count ?? p.length; i < n; i += 3) {
      const j = index ? index.getX(i) : i;
      if (excludeGrip && attributes.bone.getX(j) === 13) continue;
      const a = p[j], b = p[index ? index.getX(i+1) : i+1], c = p[index ? index.getX(i+2) : i+2];
      box.makeEmpty().expandByPoint(a).expandByPoint(b).expandByPoint(c);
      if (!box.intersectsBox(bounds)) continue;
      faces.push({ face: new Triangle(a, b, c), box });
      box = new Box3();
    }
    return faces;
  }
}

const ray = new Ray();
function cuts(a: Vector3, b: Vector3, t: Triangle) {
  ray.origin.copy(a);
  ray.direction.subVectors(b, a);
  return !!ray.intersectTriangle(t.a, t.b, t.c, false, sample) && sample.distanceToSquared(a) < ray.direction.lengthSq();
}
function enters(s: Triangle, t: Triangle) {
  return cuts(s.a, s.b, t) || cuts(s.b, s.c, t) || cuts(s.c, s.a, t);
}
function crosses(a: Surface, b: Surface, excludeGrip = false) {
  if (!a.bounds.intersectsBox(b.bounds)) return false;
  const left = a.within(b.bounds, excludeGrip);
  if (!left.length) return false;
  const right = b.within(a.bounds, false);
  for (const x of left) for (const y of right) {
    if (x.box.intersectsBox(y.box) && (enters(x.face, y.face) || enters(y.face, x.face))) return true;
  }
  return false;
}

export function recordQueue(close = false, carryOn = false, checkedKey = checked) {
  const models = loadModelsFromDisk([...TRAVELLERS.map(t => t[0]), ...CHECKED_STYLES, STANCHIONS]);
  const q = new ServiceQueue(route, []), floor = FLOOR.landside;
  const ropes = q.ropes().map(pts => ({ floor, pts }));
  const { posts, links } = fitQueue(ropes, () => 0);
  const group = queueMesh(models.get(STANCHIONS)!.geometry, posts, links, false);
  const stands = group.children[0] as InstancedMesh, belts = group.children[1] as Mesh;
  const barriers = [new Surface(belts.geometry).place(matrix.identity())];
  for (let i = 0; i < stands.count; i++) {
    stands.getMatrixAt(i, matrix);
    barriers.push(new Surface(stands.geometry).place(matrix));
  }

  const layer = new PeopleLayer(16, models), p = new People(4, [], () => 0);
  const id = p.add(ROLE.passenger, floor, path[0][0], path[0][1], 1.12017, 0, 36878, 2, serial);
  p.act[id] = ACT.queued;
  p.queue[id] = p.addQueue(q);
  p.queueAhead[id] = 15.95076;
  p.facing[id] = 3.005064;
  const walls = new Obstacles();
  for (const { pts } of ropes) walls.add(pts[0], pts[1], pts[2], pts[3]);
  // The departures floor closes this opening to passers-by only.
  const back = q.firstLaneBack();
  if (back.length) walls.add(back[0], back[1], back[2], back[3]);
  p.obstacles = [];
  p.obstacles[floor] = walls;
  if (carryOn) p.cabinLuggage[id] = 1;
  else { p.luggage[id] = 1; p.departureCases.set(id, [checkedKey]); }
  const key = carryOn ? carryOnKey(serial, 0) : checkedKey;
  const luggage = travelModel(models, carryOn ? personalStyle(key) : checkedStyle(key), key)!;
  const stage = close ? { camera: new PerspectiveCamera(), sun: new DirectionalLight() } : undefined;
  const people: Surface[] = [], roots = [new Vector3(), new Vector3()];
  const previous = new Vector3(), hand = new Vector3();
  let bag: Surface | undefined;
  const contacts = { post: [] as number[], belt: [] as number[], owner: [] as number[], companion: [] as number[] };
  let spacing = Infinity, speed = 0, grip = 0, wheel = 0, clearance = Infinity, drift = 0, frames = 0;
  for (let n = 0; n <= duration * rate; n++) {
    const t = n / rate, step = Math.min(path.length - 1, Math.floor(t / CONFIG.dt));
    const a = path[step], b = path[step + 1] ?? a;
    p.px[id] = a[0]; p.py[id] = a[1]; p.x[id] = b[0]; p.y[id] = b[1];
    stage?.camera.position.set(a[0], 2, 4 - a[1]);
    layer.update(p, t / CONFIG.dt % 1, 6, a[0], a[1], 30600 + t, undefined, undefined, undefined, stage);
    const first = layer['crowdOf'](p, id, 0, false, close);
    for (let m = 0; m < 2; m++) {
      const crowd = m ? layer['crowdOf'](p, id, m, false, close) : first;
      const row = m && crowd === first ? 1 : 0;
      if (!(crowd instanceof WalkingCrowd) || crowd.mesh.count <= row || !crowd.liveRows) throw Error('Missing live walker at ' + t);
      const model = crowd.liveRows;
      if (!!model.geometry.attributes.portrait !== close) throw Error('Unexpected skin at ' + t);
      const surface = people[m] ??= new Surface(model.geometry);
      crowd.mesh.getMatrixAt(row, matrix);
      if (!m) claimPalm(model, row, 1, hand).applyMatrix4(matrix);
      surface.pose(model, row, matrix, crowd.look.getZ(row), crowd.look.getW(row));
      previous.copy(roots[m]);
      roots[m].setFromMatrixPosition(matrix);
      if (n) speed = Math.max(speed, previous.distanceTo(roots[m]) * rate);
      if (t >= 10) drift = Math.max(drift, previous.distanceTo(roots[m]));
    }
    const mesh = layer['bags'].group.children.find(b => b.userData.caseIds.includes(key)) as InstancedMesh;
    mesh.getMatrixAt(mesh.userData.caseIds.indexOf(key), matrix);
    (bag ??= new Surface(mesh.geometry)).place(matrix);
    spacing = Math.min(spacing, roots[0].distanceTo(roots[1]));
    grip = Math.max(grip, pulledGrip(luggage, sample).applyMatrix4(matrix).distanceTo(hand));
    if (luggage.info.pull) wheel = Math.max(wheel, Math.abs(bag.bounds.min.y));
    clearance = Math.min(clearance, bag.bounds.min.y);
    if (crosses(people[0], bag, true)) contacts.owner.push(n);
    if (crosses(people[1], bag) || crosses(people[0], people[1])) contacts.companion.push(n);
    for (const [i, item] of barriers.entries()) {
      if (crosses(bag, item) || crosses(people[0], item) || crosses(people[1], item)) {
        const list = i ? contacts.post : contacts.belt;
        if (list.at(-1) !== n) list.push(n);
      }
    }
    frames++;
  }
  return { frames, speed, spacing, grip, wheel, drift, contacts, clearance, carried: !luggage.info.pull };
}

export function judgeQueue(location: string, run: ReturnType<typeof recordQueue>): Finding[] {
  const findings: Finding[] = [];
  const add = (check: string, value: Finding['value'], ok: boolean, tolerance: string, suggestion: string) =>
    findings.push({ check, location, value, severity: ok ? 'pass' : 'fail', tolerance, suggestion });
  const mm = (m: number) => Math.round(m * 1e6) / 1000;
  const { speed, spacing, drift, grip, wheel, frames } = run;
  add('Approach and stop', [frames, Math.round(speed * 1000) / 1000, mm(spacing), mm(drift)],
    frames === duration * rate + 1 && speed >= 1 && speed <= 1.8 && spacing >= .65 && spacing < 1 && drift <= .002,
    'All samples · peak 1–1.8 m/s · minimum gap 650–1000 mm · settled motion at most 2 mm per frame',
    'Trace both travellers around the corner and keep each in their own place when the line stops.');
  if (run.carried) {
    add('Case grip and ground clearance (mm)', [mm(grip), mm(run.clearance)], grip <= .002 && run.clearance > .02,
      'Handle within 2 mm of the palm · at least 20 mm clear of the ground', 'Keep the carried case off the floor throughout the stride.');
  } else {
    add('Roller grip and ground (mm)', [mm(grip), mm(wheel)], grip <= .002 && wheel <= .002,
      'Within 2 mm of the hand and floor', 'Check both handle height and wheel tilt in the submitted pose.');
  }
  for (const [part, hits] of Object.entries(run.contacts)) {
    add('Crossing the ' + part, hits.length ? [hits.length, Math.round(1000 * hits[0] / rate)] : 0, !hits.length,
      'No intersections · frames and first time in ms if present', 'Inspect the case and both travellers against the queue hardware at the first crossing.');
  }
  return findings;
}

export function critiqueQueue() {
  const findings: Finding[] = [], coverage: string[] = [];
  const variants = [
    { key: checked, item: 'checked case', style: 'softside-rolling-suitcase' },
    { key: 1, item: 'wheeled duffel', style: 'wheeled-travel-duffel' },
    { key: 3, item: 'equipment case', style: 'hard-equipment-case' },
    { key: 0, item: 'carry-on variant' },
  ];
  for (const { key, item, style } of variants) for (const close of [false, true]) {
    const name = 'Check-in 132 · 1530 · ' + (close ? 'close' : 'regular') + ' · ' + item;
    try {
      if (style && checkedStyle(key) !== style) throw Error('Checked case ' + key + ' must be a ' + style);
      const run = recordQueue(close, !key, key);
      findings.push(...judgeQueue(name, run));
      coverage.push(name + ' · ' + run.frames + ' frames at ' + rate + ' Hz');
    } catch (error) {
      findings.push({ check: 'Queue replay', location: name, severity: 'unavailable',
        value: error instanceof Error ? error.message : String(error), tolerance: 'Every walker and prop submitted',
        suggestion: 'Check the floor, walker, case and barrier model bindings.' });
    }
  }
  return results(findings, coverage, [
    'Fixed replay of the 08:30 approach and stop, plus a shorter roller, duffel and carried equipment case on the same path. The queue geometry comes from the actual check-in profile.',
    'CPU triangle intersections at sample times on a level floor. The right hand may touch its own handle. Includes the weighted coat seams and torso lean.',
    'Does not cover every queue, interactions with other parties, expression changes, rendering on the GPU or contacts between samples.',
  ]);
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const report = critiqueQueue();
  console.log(JSON.stringify(report, null, 2));
  if (report.summary.fail || report.summary.unavailable) process.exitCode = 1;
}
