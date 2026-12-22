import { Box3, Ray, Triangle, Vector3 } from 'three';
import { SeatedHead } from '../src/render/models/cabin-gaze.ts';
import { cabinPassenger, cabinSit } from '../src/render/models/cabin-pose.ts';
import { readBone } from '../src/render/models/cabin-rig.ts';
import { LapMesh, type Face } from './helpers/lap-mesh.ts';
import { expect, it } from 'vitest';
import { CHILD, TRAVELLERS } from '../src/render/dynamic/people-layer.ts';
import { withClaimMotions } from '../src/render/models/claim-motion.ts';
import { travellerFace } from '../src/render/models/traveller-face.ts';
import data from '../src/render/models/traveller-anatomy.json' with { type: 'json' };
import { loadModelsFromDisk } from './helpers/models.ts';

const ids = [...TRAVELLERS.map(([id]) => id), CHILD];
const models = loadModelsFromDisk(ids);

function portrait(id: string) {
  const actor = withClaimMotions(models.get(id)!, id === CHILD ? 'child' : 'adult');
  const dressed = travellerFace(actor);
  const { geometry: { attributes: { position, bone, slot, portrait }, index }, info } = dressed;
  const hi = dressed.neck!.first, lo = hi - data.head.light.length;
  const eye = id === CHILD ? 1.072 : id.startsWith('spectator') ? 1.435 : 1.604;
  let top = 1;
  for (let j = 4; j < data.head.points.length; j += 3) if (data.head.points[j] > data.head.points[top]) top = j;
  const scale = (position.getY(lo + (top-1)/3) - eye) / (data.head.points[top] / 100000);
  const { bone: joint, slot: paint } = actor.geometry.attributes;
  const hat = new Set<number>();
  for (let i = 0; i < joint.count; i++) if (joint.getX(i) === 5) {
    const material = paint.getX(i);
    if (!['hair', 'Silver hair', 'face', 'body'].includes(info.parts![material])) hat.add(material);
  }
  const points: Vector3[] = [], kind = new Uint8Array(position.count);
  const faces: number[] = [], fibres: number[] = [];
  for (let i = lo; i < position.count; i++) {
    if (bone.getX(i) !== 5) continue;
    if (i < hi) kind[i] = 1;
    else if (portrait.getW(i) >= 8388608) {
      kind[i] = 2;
      fibres.push(i);
    } else if (hat.has(slot.getX(i))) kind[i] = 3;
    else continue;
    points[i] = new Vector3(position.getX(i), position.getY(i) - eye, position.getZ(i)).multiplyScalar(1000 / scale);
  }
  for (let i = 0; i < index!.count; i += 3) {
    const a = index!.getX(i), b = index!.getX(i+1), c = index!.getX(i+2);
    if (kind[a] && kind[b] && kind[c]) faces.push(a, b, c);
  }
  return { dressed, points, faces, kind, fibres, hat };
}

// Orthographic depth test at two millimetres a pixel. Sample what the
// camera can actually see. Locks can disappear into the backing surface
// and hatbands, but cannot stick out through the upper crown.
function photograph({ points, faces, kind, hat }: ReturnType<typeof portrait>, degrees: number, elevation: number) {
  const size = 202, centre = size / 2;
  const yaw = degrees * Math.PI / 180, pitch = elevation * Math.PI / 180;
  const c = Math.cos(yaw), s = Math.sin(yaw), p = Math.sin(pitch), q = Math.cos(pitch);
  const u = new Float32Array(points.length), v = new Float32Array(points.length), w = new Float32Array(points.length);
  const depth = new Float32Array(size * size).fill(-Infinity), label = new Uint8Array(size * size);
  for (let i = 0; i < points.length; i++) if (kind[i]) {
    const { x, y, z } = points[i], d = s * x + c * z;
    u[i] = centre + (c * x - s * z) / 2;
    v[i] = centre + (q * y - p * d) / 2;
    w[i] = q * d + p * y;
  }
  for (let j = 0; j < faces.length; j += 3) {
    const a = faces[j], b = faces[j+1], d = faces[j+2];
    const dx = u[b] - u[a], dy = v[b] - v[a], ex = u[d] - u[a], ey = v[d] - v[a];
    const area = dx * ey - dy * ex;
    if (area <= 0) continue;
    const x0 = Math.ceil(Math.min(u[a], u[b], u[d])), x1 = Math.max(u[a], u[b], u[d]);
    const y0 = Math.ceil(Math.min(v[a], v[b], v[d])), y1 = Math.max(v[a], v[b], v[d]);
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const l = (x - u[a]) * ey - (y - v[a]) * ex;
      const r = (y - v[a]) * dx - (x - u[a]) * dy;
      if (l < 0 || r < 0 || l + r > area) continue;
      const pixel = y * size + x;
      const at = w[a] + (l * (w[b] - w[a]) + r * (w[d] - w[a])) / area;
      if (at > depth[pixel]) { depth[pixel] = at; label[pixel] = kind[a]; }
    }
  }
  let bald = 0, through = 0, skin = 0, hair = 0, brim = 0;
  for (let i = 0; i < depth.length; i++) if (label[i]) {
    const a = (i % size - centre) * 2, b = (Math.floor(i / size) - centre) * 2;
    const d = q * depth[i] - p * b, y = q * b + p * depth[i], z = c * d - s * a;
    if (label[i] === 1) {
      skin++;
      if (y > 80 || (z < 18 && y > 34) || (z < -49 && y > -25)) {
        bald++;
      }
    } else if (label[i] === 2) {
      hair++;
      if (hat.size && y > 54) through++;
    } else brim++;
  }
  return { bald, through, skin, hair, brim };
}

const ray = new Ray(), hit = new Vector3();
function crosses(a: Vector3, b: Vector3, tri: Triangle): boolean {
  ray.origin.copy(a);
  ray.direction.subVectors(b, a);
  return !!ray.intersectTriangle(tri.a, tri.b, tri.c, false, hit) && hit.distanceToSquared(a) <= ray.direction.lengthSq();
}

function bites(a: Triangle, b: Triangle) {
  return crosses(a.a, a.b, b) || crosses(a.b, a.c, b) || crosses(a.c, a.a, b);
}

function contact({ dressed, fibres, kind }: ReturnType<typeof portrait>, seated: boolean) {
  const id = dressed.info.id;
  const model = seated ? cabinPassenger(dressed, id === CHILD) : dressed;
  const { attributes: { position, bone, slot }, index } = model.geometry;
  const cut = id === CHILD ? .71 : seated ? .94 : id.startsWith('spectator') ? 1.13 : 1.33;
  const sleeve: Face[] = [], ids: number[] = [];
  const points: Vector3[] = [];
  for (const i of fibres) points[i] = new Vector3();
  const joints = new Set([2, 3, 6, 7, 10, 11]);
  for (let j = 0; j < index!.count; j += 3) {
    const a = index!.getX(j), b = index!.getX(j+1), c = index!.getX(j+2);
    if (kind[a] === 2) { ids.push(a, b, c); continue; }
    if (Math.max(position.getY(a), position.getY(b), position.getY(c)) < cut) continue;
    if (!joints.has(bone.getX(a)) || !joints.has(bone.getX(b)) || !joints.has(bone.getX(c))) continue;
    if (model.info.parts![slot.getX(a)] === 'body') continue;
    const tri = new Triangle(...[a, b, c].map(i => new Vector3().fromBufferAttribute(position, i)));
    sleeve.push({ tri, box: new Box3().setFromPoints([tri.a, tri.b, tri.c]) });
  }
  const mesh = new LapMesh(sleeve), top = mesh.refit().max.y, box = new Box3(), tri = new Triangle();
  const head = new SeatedHead(model);
  const row = model.poses!.subarray(cabinSit(model, 1) * model.info.bones! * 12).slice(0, model.info.bones! * 12);
  return (yaw = 0, pitch = 0) => {
    if (seated) head.turn(row, 1, .455, { yaw, pitch });
    const transform = readBone(row, 5);
    let minGap = Infinity;
    for (const i of fibres) {
      const p = points[i].fromBufferAttribute(position, i);
      if (seated) p.applyMatrix4(transform);
      minGap = Math.min(minGap, p.y - top);
    }
    if (minGap > 0) return false;
    for (let i = 0; i < ids.length; i += 3) {
      const a = points[ids[i]], b = points[ids[i+1]], c = points[ids[i+2]];
      if (Math.min(a.y, b.y, c.y) > top) continue;
      tri.set(a, b, c);
      box.makeEmpty().expandByPoint(a).expandByPoint(b).expandByPoint(c);
      if (mesh.some(box, f => bites(tri, f.tri) || bites(f.tri, tri))) return true;
    }
    return false;
  };
}

it('covers the crown from all angles, with no hair through a hat or across the face', () => {
  const angles = [-180, -135, -90, -45, 0, 45, 90, 135, 180];
  let bare = 0, withHat = 0;
  for (const id of ids) {
    const head = portrait(id);
    if (!head.fibres.length) {
      // The city commuter is intentionally bald.
      expect(id).toBe('city-commuter-52a53f');
      expect(photograph(head, 0, 84).bald).toBeGreaterThan(3000);
      continue;
    }
    let locks = 0, headwear = 0;
    for (const degrees of angles) {
      const frame = photograph(head, degrees, degrees === 180 ? 81 : degrees % 90 ? 20 : 0);
      expect(frame.bald, id + ' at ' + degrees).toBe(0);
      expect(frame.through, id + ' at ' + degrees).toBe(0);
      if (degrees === 0) expect(frame.skin, id).toBeGreaterThan(3400);
      locks += frame.hair;
      headwear += frame.brim;
    }
    expect(locks, id).toBeGreaterThan(11000);
    if (head.hat.size) {
      withHat++;
      expect(headwear, id).toBeGreaterThan(35000);
    } else bare++;
  }
  expect(withHat).toBeGreaterThanOrEqual(10);
  expect(bare).toBeGreaterThanOrEqual(12);
});

it('keeps free ends clear of the actual shoulder seams when looking around or down at a buckle', () => {
  for (const id of ids) {
    const head = portrait(id);
    if (!head.fibres.length) continue;
    expect(contact(head, false)(), id).toBe(false);
    const atSeat = contact(head, true);
    for (const yaw of [-.489, -.244, 0, .244, .489]) for (const pitch of [-.07, 0, .14, .34]) {
      expect(atSeat(yaw, pitch), id + ' ' + yaw + ' ' + pitch).toBe(false);
    }
  }
});

it('gives strands a root, a moving end, and distinct shapes for the three neighbouring portraits', () => {
  const profiles: number[][] = [];
  for (const id of ['family-traveller-9af47e', 'luxury-first-class-guest', 'passenger-ac425a']) {
    const { fibres, dressed, points } = portrait(id);
    const { bone, normal, portrait: tags } = dressed.geometry.attributes;
    let fixed = 0, loose = 0, shortest = 1, valid = true;
    for (const i of fibres) {
      const tag = tags.getW(i), flex = (tag >> 16) & 15;
      valid &&= bone.getX(i) === 5 && Number.isInteger(tag) && tag < 2 ** 24;
      if (flex === 0) fixed++;
      if (flex >= 10) loose++;
      shortest = Math.min(shortest, new Vector3().fromBufferAttribute(normal, i).length());
    }
    expect(valid, id).toBe(true);
    expect(fixed, id).toBeGreaterThan(100);
    expect(loose, id).toBeGreaterThan(100);
    expect(shortest, id).toBeGreaterThan(.99);
    profiles.push([-1, 1].map(side => Math.min(...fibres.filter(i => points[i].x * side > 58).map(i => points[i].y))));
  }
  for (const [i, a] of profiles.entries()) for (const b of profiles.slice(i+1)) {
    expect(Math.hypot(a[0] - b[0], a[1] - b[1])).toBeGreaterThan(12);
  }
});
