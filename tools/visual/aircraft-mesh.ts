// Read only triangles submitted for a single aircraft. Strip out rigid flight
// motion so that a banking or pitching wing cannot be mistaken for a moving flap.
import { Box3, BufferGeometry, DoubleSide, InstancedMesh, Matrix4, Mesh, MeshBasicMaterial, Raycaster, Vector3, type Object3D } from 'three';
import { AircraftGroundShade } from '../../src/render/dynamic/aircraft-ground-shade.ts';
import type { AircraftType } from '../../src/sim/fleet.ts';
import { airframe } from '../../src/shared/airframe.ts';

export interface Surface {
  points: Vector3[];
  triangles: number[];
}

/** Probe the fixed cowl at blade-tip radius. A fan can rotate and still
 * intersect the bright original duct or a pylon at twelve o'clock. Ignore
 * the rounded forward lip and stop before the rear compressor. */
export function ductIntrusions(geometry: BufferGeometry, type: AircraftType) {
  const p=geometry.getAttribute('position'), t=geometry.index!;
  const sector=new BufferGeometry().setAttribute('position',p);
  const shell = new Mesh(sector, new MeshBasicMaterial({ side:DoubleSide }));
  const ray = new Raycaster();
  ray.ray.direction.set(-1,0,0);
  let blocked = 0;
  for (const {side,engines} of airframe(type).sides) for (const e of engines) {
    const r=e.radius;
    const centre=side*Math.abs(e.y);
    const indices:number[]=[];
    for(let j=0;j<t.count;j+=3) {
      const a=t.getX(j),b=t.getX(j+1),c=t.getX(j+2);
      if (Math.max(p.getX(a),p.getX(b),p.getX(c))<e.front-.735*r ||
        Math.min(p.getX(a),p.getX(b),p.getX(c))>e.front-.285*r ||
        Math.max(p.getZ(a),p.getZ(b),p.getZ(c))<centre-.72*r ||
        Math.min(p.getZ(a),p.getZ(b),p.getZ(c))>centre+.72*r) continue;
      indices.push(a,b,c);
    }
    sector.setIndex(indices);
    ray.far=.45*r;
    for (let i=0; i<32; i++) for (const radius of [.40,.71]) {
      const a=i*Math.PI/16;
      ray.ray.origin.set(e.front-.285*r,e.z+r*radius*Math.cos(a),centre+r*radius*Math.sin(a));
      if (ray.intersectObject(shell,false).length) blocked++;
    }
  }
  shell.material.dispose();
  sector.dispose();
  return blocked;
}

// Most frames only need vertex extrema. Reuse their vectors and omit the
// topology in that case. Traversal still follows the actual index and draw
// range so unused source vertices can never supply a missing wheel.
export function readSurface(root: Object3D, body: Matrix4,
  frame: Surface = { points:[], triangles:[] }, topology = true): Surface {
  const { points, triangles } = frame;
  let vertices = 0, indices = 0;
  const inverse = body.clone().invert();
  root.updateWorldMatrix(true, true);
  root.traverseVisible(mesh => {
    // An apron decal has no airframe surface. Its separate check uses
    // the actual tyre positions before and after the gear retracts.
    if (!(mesh instanceof Mesh) || mesh instanceof AircraftGroundShade) return;
    if (!Array.isArray(mesh.material) && !mesh.material.visible) return;
    const instanced = mesh instanceof InstancedMesh;
    const count = instanced ? mesh.count : 1;
    if (!count) return;
    const g = mesh.geometry;
    const p = g.getAttribute('position');
    const { start, count: size } = g.drawRange;
    const end = Math.min(start + size, g.index?.count ?? p.count);
    const model = new Matrix4();
    for (let i = 0; i < count; i++) {
      const toBody = new Matrix4().multiplyMatrices(inverse, mesh.matrixWorld);
      if (instanced) {
        mesh.getMatrixAt(i, model);
        toBody.multiply(model);
      }
      const seen = new Int32Array(p.count).fill(-1);
      for (let j = start; j < end; j++) {
        const k = g.index ? g.index.getX(j) : j;
        if (seen[k] === -1) {
          seen[k] = vertices;
          const point = points[vertices] ??= new Vector3();
          point.fromBufferAttribute(p,k).applyMatrix4(toBody);
          vertices++;
        }
        if (topology) triangles[indices++] = seen[k];
      }
    }
  });
  points.length = vertices;
  triangles.length = indices;
  return frame;
}

// Tyres are separate indexed tread shells. Count them from their connectivity,
// not from material slots, colour, a rig name or the number of axles expected.
function connected({ points, triangles }: Surface) {
  const parents = Int32Array.from(points, (_, i) => i);
  const root = (i: number) => {
    while (i !== parents[i]) i = parents[i] = parents[parents[i]];
    return i;
  };
  for (let i = 0; i < triangles.length; i += 3) {
    const first = root(triangles[i]);
    parents[root(triangles[i + 1])] = first;
    parents[root(triangles[i + 2])] = first;
  }
  const pieces = new Map<number, { box: Box3, vertices: number[] }>();
  points.forEach((p, i) => {
    const id = root(i);
    if (!pieces.has(id)) pieces.set(id, { box: new Box3(), vertices: [] });
    const piece = pieces.get(id)!;
    piece.box.expandByPoint(p);
    piece.vertices.push(i);
  });
  return [...pieces.values()];
}

function tyres(pieces: ReturnType<typeof connected>) {
  return pieces.map(p => p.box).filter(b => b.min.y < .16 && b.max.y < 2.3 &&
    b.max.x - b.min.x > .4 && b.max.y - b.min.y > .4 && b.max.z - b.min.z < 1);
}

function undercarriage(frame: Surface, length: number) {
  const wheels = tyres(connected(frame));
  const main = wheels.filter(b => b.max.x < length * .2);
  const nose = wheels.filter(b => b.min.x > length * .2);
  const middle = (boxes: Box3[]) => boxes.reduce((sum, b) => sum + b.max.x + b.min.x, 0) / (2 * boxes.length);
  return {
    nose: nose.length, left: main.filter(b => b.max.z < 0).length, right: main.filter(b => b.min.z > 0).length,
    mainX: middle(main), wheelbase: middle(nose) - middle(main),
    width: Math.max(...main.map(b => b.max.z)) - Math.min(...main.map(b => b.min.z)),
    oval: Math.max(...wheels.map(b => Math.abs(1 - (b.max.x - b.min.x) / (b.max.y - b.min.y)))),
    wheelGap: Math.max(...wheels.map(b => Math.abs(b.min.y))),
  };
}

/** Track separate rim geometry. A featureless tyre, even one with a perfectly
 * circular contour, cannot by itself establish rotation. Forward is local +x,
 * so tread and rim should turn clockwise in the local x/y plane. */
export function wheelRoll(before: Surface, after: Surface, length: number, distance: number) {
  const pieces = connected(before);
  const wheels = tyres(pieces).filter(b => b.max.x < length * .2);
  let hubs = 0, rolling = 0;
  for (const tyre of wheels) {
    const axle = tyre.getCenter(new Vector3());
    const radius = (tyre.max.y - tyre.min.y) / 2;
    const hub = pieces.find(({ box }) => {
      const c = box.getCenter(new Vector3()), size = box.getSize(new Vector3());
      const inset = Math.min(Math.abs(c.z - tyre.min.z), Math.abs(c.z - tyre.max.z));
      return inset < .1 && size.z < .15 && Math.hypot(c.x - axle.x, c.y - axle.y) < .2 * radius &&
        Math.min(size.x, size.y) > .5 * radius && Math.max(size.x, size.y) < 1.6 * radius;
    });
    if (!hub) continue;
    hubs++;
    const centre = hub.box.getCenter(new Vector3());
    const angle = -distance / radius;
    const matches = hub.vertices.filter(i => {
      const p = before.points[i], q = after.points[i];
      if (!q || Math.abs(p.z - q.z) > .02) return false;
      const x = p.x - centre.x, y = p.y - centre.y;
      const u = q.x - centre.x, v = q.y - centre.y;
      if (Math.hypot(x,y) < .15 * radius || Math.abs(Math.hypot(x,y) - Math.hypot(u,v)) > .05) return false;
      const actual = Math.atan2(x*v - y*u, x*u + y*v);
      return Math.cos(actual - angle) > Math.cos(.35);
    }).length;
    if (matches >= 6) rolling++;
  }
  return { mains: wheels.length, hubs, rolling };
}

/** Intersect the actual facets, including wings built with no intermediate stations. */
function section({ points, triangles }: Surface, axis: 'x' | 'z', at: number) {
  const cuts: Vector3[] = [];
  for (let i = 0; i < triangles.length; i += 3) {
    let a = points[triangles[i + 2]];
    for (let j = 0; j < 3; j++) {
      const b = points[triangles[i + j]];
      if ((a[axis] > at) !== (b[axis] > at)) cuts.push(a.clone().lerp(b, (at - a[axis]) / (b[axis] - a[axis])));
      a = b;
    }
  }
  return cuts;
}

// Two clear cuts outboard of the inboard engine, a third outboard of the
// A380's second engine. Measure relative to the leading edge to reject pure flex.
export function wingSections(frame: Surface, type: AircraftType) {
  return [-1, 1].map(sign => [.45, .5, .66].map(portion => {
    const cuts = section(frame, 'z', sign * portion * type.span / 2);
    const { min, max } = new Box3().setFromPoints(cuts);
    const chord = max.x - min.x;
    const leading = cuts.filter(p => p.x >= max.x - chord * .2);
    const trailing = cuts.filter(p => p.x <= min.x + chord * .3);
    const ahead = new Box3().setFromPoints(leading).getCenter(new Vector3()).y;
    return { chord, leading: max.x, trailing: min.x, lower: Math.min(...trailing.map(p => p.y)) - ahead, top: max.y - ahead };
  }));
}

export type Sections = ReturnType<typeof wingSections>;

export function panelMotion(before: Sections, after: Sections, panel: 'flaps' | 'spoilers') {
  return Math.min(...before.map((wing, side) => Math.max(...wing.map((a, i) => {
    const b = after[side][i];
    return panel === 'flaps' ? Math.max(a.lower - b.lower, a.trailing - b.trailing) : b.top - a.top;
  }))));
}

export function silhouette(frame: Surface, type: AircraftType) {
  const { points } = frame;
  const { min, max } = new Box3().setFromPoints(points);
  const width = (x: number) => new Box3().setFromPoints(section(frame, 'x', x)).getSize(new Vector3()).z;
  const cabin = new Box3().setFromPoints(section(frame, 'x', type.length * .27));
  const widthAtCabin = cabin.max.z - cabin.min.z;
  const wings = wingSections(frame, type);
  const fin = points.filter(p => p.x < -.2 * type.length && Math.abs(p.z) < .2 * type.fuselage);
  return {
    length: max.x - min.x, span: max.z - min.z, height: Math.max(...fin.map(p => p.y)),
    nose: max.x, tail: -min.x, cabin: widthAtCabin, belly: cabin.min.y, taper: width(max.x - .012 * type.length) / widthAtCabin,
    symmetry: Math.max(Math.abs(max.z + min.z), ...wings[0].flatMap((p, i) => {
      const q = wings[1][i];
      return [Math.abs(p.chord - q.chord), Math.abs(p.leading - q.leading)];
    })),
    minChord: Math.min(...wings.flat().map(w => w.chord)),
    sweep: Math.min(...wings.map(w => w[0].leading - w[2].leading)),
    gear: undercarriage(frame, type.length),
  };
}

/** Include both trucks and the nose. Use a narrower corridor for the local
 * lower envelope to avoid treating a low engine lip as a half-stowed strut. */
export function gearClearance(frame: Surface, profile: ReturnType<typeof silhouette>) {
  let floor = Infinity, gear = Infinity;
  for (const p of frame.points) {
    floor = Math.min(floor, p.y);
    if (Math.abs(p.z) <= profile.gear.width / 2 + .2) gear = Math.min(gear, p.y);
  }
  return { floor, gear };
}

/** First intersection in 32 forward views into the fan annulus. A turning
 * assembly behind a solid cap would otherwise count as working. Project
 * triangles onto the inlet plane, then interpolate depth at each sample. */
function firstFaces({ points, triangles }: Surface, x: number, y: number, z: number, radius: number) {
  const rays = Array.from({ length: 32 }, (_,i) => {
    const r = (i % 2 ? .41 : .58) * radius, t = i * Math.PI / 16;
    return { y: y + r*Math.cos(t), z: z + r*Math.sin(t), depth: x-radius, hit: -1 };
  });
  const r = .6 * radius;
  for (let i=0; i<triangles.length; i+=3) {
    const a = points[triangles[i]], b = points[triangles[i+1]], c = points[triangles[i+2]];
    if (Math.max(a.x,b.x,c.x) < x-radius || Math.min(a.z,b.z,c.z) > z+r || Math.max(a.z,b.z,c.z) < z-r ||
      Math.min(a.y,b.y,c.y) > y+r || Math.max(a.y,b.y,c.y) < y-r) continue;
    const by = b.y-a.y, bz = b.z-a.z, cy = c.y-a.y, cz = c.z-a.z;
    const det = by*cz-bz*cy;
    if (Math.abs(det)<1e-10) continue;
    for (const ray of rays) {
      const u = ((ray.y-a.y)*cz - (ray.z-a.z)*cy)/det;
      const v = (by*(ray.z-a.z) - bz*(ray.y-a.y))/det;
      if (u<0 || v<0 || u+v>1) continue;
      const depth = a.x + u*(b.x-a.x) + v*(c.x-a.x);
      if (depth > ray.depth) { ray.depth = depth; ray.hit = i; }
    }
  }
  return rays.map(ray => ray.hit);
}

export function fans(frames: Surface[], type: AircraftType) {
  const engine = airframe(type).sides[0].engines;
  let intakes = 0, rotating = 0;
  for (const side of [-1, 1]) for (const e of engine) {
    const sectors = new Set<number>();
    const candidates: number[] = [];
    frames[0].points.forEach((p, i) => {
      if (p.x < e.front - e.radius || p.x > e.front + .25 * e.radius) return;
      const y = p.y - e.z, z = p.z - side * e.y;
      const r = Math.hypot(y, z) / e.radius;
      if (r > .65 && r < 1.2) sectors.add(Math.floor(Math.atan2(y, z) * 4 / Math.PI + 4) % 8);
      if (r > .12 && r < .82) candidates.push(i);
    });
    if (sectors.size < 7) continue;
    intakes++;
    const visible = firstFaces(frames[0], e.front, e.z, side*e.y, e.radius);
    const triangles = frames[0].triangles;
    const spins = frames.slice(1).some(frame => {
      const clockwise = new Set<number>(), counter = new Set<number>();
      for (const i of candidates) {
        const a = frames[0].points[i], b = frame.points[i];
        if (!b || Math.abs(a.x - b.x) > .025) continue;
        const y = a.y - e.z, z = a.z - side * e.y, v = b.y - e.z, w = b.z - side * e.y;
        if (Math.abs(Math.hypot(y, z) - Math.hypot(v, w)) > .025) continue;
        const turn = Math.atan2(y * w - z * v, y * v + z * w);
        if (turn > .05) clockwise.add(i);
        if (turn < -.05) counter.add(i);
      }
      const moving = clockwise.size > counter.size ? clockwise : counter;
      return moving.size >= 6 && visible.filter(j => j >= 0 &&
        [0,1,2].filter(k => moving.has(triangles[j+k])).length >= 2).length >= 12;
    });
    if (spins) rotating++;
  }
  return { intakes, rotating };
}

/** Lowest points relative to the actual runway, after the layer's pitch and
 * lift correction. Check each side separately, even if the other side touches. */
export function clearance(frame: Surface, matrix: Matrix4, type: AircraftType) {
  const m = matrix.elements;
  let floor = Infinity, left = Infinity, right = Infinity, nose = Infinity, tail = Infinity;
  for (const p of frame.points) {
    const h = m[1] * p.x + m[5] * p.y + m[9] * p.z + m[13];
    floor = Math.min(floor, h);
    if (p.x < -.2 * type.length) tail = Math.min(tail, h);
    else if (p.x > .2 * type.length) nose = Math.min(nose, h);
    else if (p.z < 0) left = Math.min(left, h);
    else right = Math.min(right, h);
  }
  return { floor, left, right, nose, tail };
}
