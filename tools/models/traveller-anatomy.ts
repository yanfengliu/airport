// Adapt just the face and hand of MakeHuman's CC0 base mesh. The body,
// skeleton, clothes, animation and passenger identities belong to the app.
// Run with Node 24, optionally providing the path to an offline base.obj.
import { headShapes } from './head-shapes.ts';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { Box3, Ray, Triangle, Vector3 } from 'three';

const commit = '3c701a8e52f09e69922e8b598d23be2d7dfc49e3';
const url = 'https://raw.githubusercontent.com/makehumancommunity/makehuman/' + commit + '/makehuman/data/3dobjs/base.obj';
const sha256 = '8e761e6624b8f54536409135d1636da63b32486a90d4897f84e121d144f6fb4c';
async function getMesh() {
  const response = await fetch(url);
  if (!response.ok) throw new Error('MakeHuman source unavailable, status ' + response.status);
  return Buffer.from(await response.arrayBuffer());
}
const bytes = process.argv[2] ? readFileSync(process.argv[2]) : await getMesh();
if (createHash('sha256').update(bytes).digest('hex') !== sha256) throw new Error('Unexpected MakeHuman source');
const vertices: Vector3[] = [];
const groups = new Map<string, number[][]>();
let group: number[][] = [];
for (const line of bytes.toString('utf8').split(/\r?\n/)) {
  const [k, ...args] = line.split(/\s+/);
  if (k === 'v') vertices.push(new Vector3().fromArray(args.map(Number)));
  if (k === 'g') groups.set(args[0], group = []);
  if (k === 'f') group.push(args.map(s => parseInt(s, 10) - 1));
}

function joint(name: string): Vector3 {
  const points = [...new Set(groups.get('joint-l-' + name)!.flat())];
  return points.reduce((sum, i) => sum.add(vertices[i]), new Vector3()).divideScalar(points.length);
}

// Bake the short-range diffuse occlusion in the nostrils, ears, sockets,
// lips and between fingers once. Trace a cosine-weighted hemisphere over
// each vertex, on these surfaces only. No lamp or camera is baked in.
interface Tree {
  box: Box3;
  leaf?: Triangle[];
  lo?: Tree;
  hi?: Tree;
}

function partition(faces: Triangle[]): Tree {
  const box = new Box3();
  for (const t of faces) box.expandByPoint(t.a).expandByPoint(t.b).expandByPoint(t.c);
  if (faces.length < 9) return { box, leaf: faces };
  const span = box.getSize(new Vector3());
  const axis = span.x > Math.max(span.y, span.z) ? 'x' : span.y > span.z ? 'y' : 'z';
  const key = (t: Triangle) => t.a[axis] + t.b[axis] + t.c[axis];
  faces.sort((a, b) => key(a) - key(b));
  const half = faces.length >> 1;
  return { box, lo: partition(faces.slice(0, half)), hi: partition(faces.slice(half)) };
}

function ambient(points: Vector3[], faces: number[]) {
  const normals = points.map(() => new Vector3());
  const triangles: Triangle[] = [];
  for (let k = 0; k < faces.length; k += 3) {
    const [a, b, c] = faces.slice(k, k + 3);
    const t = new Triangle(points[a], points[b], points[c]);
    const n = t.getNormal(new Vector3());
    for (const i of [a, b, c]) normals[i].add(n);
    triangles.push(t);
  }
  const root = partition(triangles);
  const ray = new Ray(), hit = new Vector3();
  function reach(tree: Tree, max: number): number {
    if (!ray.intersectsBox(tree.box)) return max;
    if (!tree.leaf) return reach(tree.hi!, reach(tree.lo!, max));
    for (const { a, b, c } of tree.leaf) {
      if (ray.intersectTriangle(a, b, c, false, hit)) max = Math.min(max, ray.origin.distanceTo(hit));
    }
    return max;
  }
  return points.map((p, i) => {
    const n = normals[i].normalize();
    const x = new Vector3(n.z, 0, -n.x);
    if (x.lengthSq() < 1e-7) x.set(1, 0, 0);
    x.normalize();
    const y = new Vector3().crossVectors(n, x);
    const count = 80;
    let ambient = 0;
    ray.origin.copy(p).addScaledVector(n, 0.15);
    for (let j = 0; j < count; j++) {
      const r = Math.sqrt((j + 0.5) / count), theta = j * 2.39996323;
      ray.direction.copy(n).multiplyScalar(Math.sqrt(1 - r*r)).addScaledVector(x, r*Math.cos(theta)).addScaledVector(y, r*Math.sin(theta));
      const depth = reach(root, 38);
      ambient += 1 - (1 - depth / 38) ** 2;
    }
    return Math.round(255 * ambient / count);
  });
}

/** Coordinates in millimetres relative to the neck and wrist joints.
 * Store at 10 micrometre precision. The rig and GPU work in metres. */
function piece(position: (v: Vector3) => Vector3 | null, source?: number[]) {
  const ids = new Map<number, number>();
  const points: Vector3[] = [], faces: number[] = [];
  const local = vertices.map(position);
  for (const f of groups.get('body')!) {
    if (!f.every(i => local[i])) continue;
    if (f.length !== 4) throw Error('Expected MakeHuman base quads');
    const [a, b, c, d] = f.map(i => {
      if (!ids.has(i)) {
        ids.set(i, points.length);
        source?.push(i);
        points.push(local[i]!);
      }
      return ids.get(i)!;
    });
    faces.push(a, b, c, a, c, d);
  }
  const light = ambient(points, faces);
  return { points: points.flatMap(p => p.toArray().map(v => Math.round(v * 100))), faces, light };
}

const eye = joint('eye');
const face = (p: Vector3) => new Vector3(p.x, p.y - eye.y, p.z - 0.45).multiplyScalar(100);
const source: number[] = [];
const head = piece(v => v.y >= 5.82 ? face(v) : null, source);
const profiles = await headShapes(source, head.points, [...new Set(groups.get('joint-l-eye')!.flat())], process.argv[3]);
const wrist = joint('hand');
const length = joint('finger-3-1').sub(wrist).normalize();
const across = joint('finger-2-1').sub(joint('finger-5-1')).normalize();
const back = new Vector3().crossVectors(across, length).normalize();
across.crossVectors(length, back);
const hand = piece(v => {
  if (v.x < 3.2) return null;
  const p = v.clone().sub(wrist);
  if (p.dot(length) < -0.24) return null;
  return new Vector3(p.dot(length), p.dot(back), p.dot(across)).multiplyScalar(100);
});
const data = {
  credit: 'MakeHuman base hm08, Data Collection AB, Joel Palmius and Jonas Hauquier, 2020, CC0 1.0',
  url, sha256, eye: face(eye).toArray().map(v => Math.round(v * 100)), head, hand,
};
console.log(head.points.length / 3, 'head vertices,', hand.points.length / 3, 'hand vertices');
writeFileSync(new URL('../../src/render/models/traveller-anatomy.json', import.meta.url), JSON.stringify(data) + '\n');writeFileSync(new URL('../../src/render/models/traveller-profiles.json', import.meta.url), JSON.stringify(profiles) + '\n');
