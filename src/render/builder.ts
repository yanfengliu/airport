// Geometry assembly for the static world. Callers work in map coordinates (x east, y north,
// h up, metres); the builder writes three.js positions (x, h, -y) so north is -Z and up is +Y.

import * as THREE from 'three';
import type { Flat, PolygonData } from '../shared/layout.ts';
import { mitredNormal } from '../shared/strip.ts';

export type RGB = readonly [number, number, number];

/** A linear-space colour triple from an sRGB hex value. */
export function rgb(hex: number): RGB {
  const c = new THREE.Color(hex);
  return [c.r, c.g, c.b];
}

export function shade(c: RGB, factor: number): RGB {
  return [c[0] * factor, c[1] * factor, c[2] * factor];
}

export function mix(a: RGB, b: RGB, t: number): RGB {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

export class MeshBuilder {
  private positions: Float32Array;
  private normals: Float32Array;
  private colors: Float32Array;
  private uvs: Float32Array;
  private indices: Uint32Array | Uint16Array;
  private vCap: number;
  private iCap: number;
  private count = 0;
  private idxCount = 0;
  private bounds?: number[];

  constructor(initialVerts = 256) {
    const cap = Math.max(256, initialVerts);
    this.vCap = cap;
    this.iCap = cap * 6;
    this.positions = new Float32Array(cap * 3);
    this.normals = new Float32Array(cap * 3);
    this.colors = new Float32Array(cap * 3);
    this.uvs = new Float32Array(cap * 2);
    this.indices = new Uint32Array(this.iCap);
  }
  /**
   * The mark of the triangles added from now on: 0, or 1 for one that a view leaves out, as the
   * Arrivals view leaves out what lies over the arrivals curbs (src/render/static/cut-away.ts).
   * Marking adds nothing and moves nothing: the mesh is built as it would be without.
   */
  mark = 0;
  /** Where the mark changed, as pairs: the triangle from which on, and the mark from there. */
  private readonly markRuns: number[] = [];
  private lastMark = 0;
  private anyMarked = false;

  get vertexCount(): number {
    return this.count;
  }

  get triangleCount(): number {
    return this.idxCount / 3;
  }

  private growVerts(): void {
    const next = this.vCap * 2;
    const p = new Float32Array(next * 3); p.set(this.positions); this.positions = p;
    const n = new Float32Array(next * 3); n.set(this.normals); this.normals = n;
    const c = new Float32Array(next * 3); c.set(this.colors); this.colors = c;
    const u = new Float32Array(next * 2); u.set(this.uvs); this.uvs = u;
    this.vCap = next;
  }

  private growIdx(need: number): void {
    let next = this.iCap * 2;
    while (next < need) next *= 2;
    const idx = new Uint32Array(next);
    idx.set(this.indices);
    this.indices = idx;
    this.iCap = next;
  }

  private marked(): void {
    if (this.mark === this.lastMark) return;
    this.markRuns.push(this.idxCount / 3, this.mark);
    this.lastMark = this.mark;
    if (this.mark !== 0) this.anyMarked = true;
  }

  /** The index of the triangles not marked, in the order they were added; null if none is marked. */
  unmarkedIndex(): Uint16Array | Uint32Array | null {
    if (!this.anyMarked) return null;
    const out = this.count > 65535 ? new Uint32Array(this.idxCount) : new Uint16Array(this.idxCount);
    const indices = this.indices;
    let at = 0;
    const keep = (from: number, to: number): void => {
      out.set(indices.subarray(from * 3, to * 3), at);
      at += (to - from) * 3;
    };
    let from = 0;
    let mark = 0;
    for (let i = 0; i < this.markRuns.length; i += 2) {
      if (mark === 0) keep(from, this.markRuns[i]);
      from = this.markRuns[i];
      mark = this.markRuns[i + 1];
    }
    if (mark === 0) keep(from, this.idxCount / 3);
    return out.subarray(0, at);
  }

  /** Add a vertex given in map coordinates with a map-space normal (nx east, ny north, nz up). */
  vertex(x: number, y: number, h: number, nx: number, ny: number, nz: number, c: RGB, u = 0, v = 0): number {
    const id = this.count;
    if (id === this.vCap) this.growVerts();
    const o3 = id * 3;
    const o2 = id * 2;
    this.positions[o3] = x;
    this.positions[o3 + 1] = h;
    this.positions[o3 + 2] = -y;
    this.normals[o3] = nx;
    this.normals[o3 + 1] = nz;
    this.normals[o3 + 2] = -ny;
    this.colors[o3] = c[0];
    this.colors[o3 + 1] = c[1];
    this.colors[o3 + 2] = c[2];
    this.uvs[o2] = u;
    this.uvs[o2 + 1] = v;
    this.count = id + 1;
    return id;
  }

  tri(a: number, b: number, c: number): void {
    this.marked();
    const at = this.idxCount;
    if (at + 3 > this.iCap) this.growIdx(at + 3);
    const idx = this.indices;
    idx[at] = a;
    idx[at + 1] = b;
    idx[at + 2] = c;
    this.idxCount = at + 3;
  }

  /** Two triangles a-b-c, a-c-d; give the corners counter-clockwise seen from the front. */
  quad(a: number, b: number, c: number, d: number): void {
    this.marked();
    const at = this.idxCount;
    if (at + 6 > this.iCap) this.growIdx(at + 6);
    const idx = this.indices;
    idx[at] = a;
    idx[at + 1] = b;
    idx[at + 2] = c;
    idx[at + 3] = a;
    idx[at + 4] = c;
    idx[at + 5] = d;
    this.idxCount = at + 6;
  }

  /** Finalize an immutable batch for the build. Leave out spare capacity and
   * compute the identical Three.js bounds once, while we still have the CPU data. */
  seal(): void {
    this.positions = this.positions.subarray(0, this.count * 3);
    this.normals = this.normals.subarray(0, this.count * 3);
    this.colors = this.colors.subarray(0, this.count * 3);
    this.uvs = this.uvs.subarray(0, this.count * 2);
    this.indices = this.indices.subarray(0, this.idxCount);
    if (this.count <= 65535) this.indices = new Uint16Array(this.indices);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.positions, 3));
    g.computeBoundingBox();
    g.computeBoundingSphere();
    const box = g.boundingBox!, sphere = g.boundingSphere!;
    this.bounds = [...box.min.toArray(), ...box.max.toArray(), ...sphere.center.toArray(), sphere.radius];
  }

  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    const n3 = this.count * 3;
    const n2 = this.count * 2;
    g.setAttribute('position', new THREE.BufferAttribute(this.bounds ? this.positions : this.positions.slice(0, n3), 3));
    g.setAttribute('normal', new THREE.BufferAttribute(this.bounds ? this.normals : this.normals.slice(0, n3), 3));
    g.setAttribute('color', new THREE.BufferAttribute(this.bounds ? this.colors : this.colors.slice(0, n3), 3));
    g.setAttribute('uv', new THREE.BufferAttribute(this.bounds ? this.uvs : this.uvs.slice(0, n2), 2));
    if (this.bounds) {
      g.setIndex(new THREE.BufferAttribute(this.indices, 1));
    } else if (this.count > 65535) {
      g.setIndex(new THREE.Uint32BufferAttribute(this.indices.subarray(0, this.idxCount), 1));
    } else {
      const u16 = new Uint16Array(this.idxCount);
      u16.set(this.indices.subarray(0, this.idxCount));
      g.setIndex(new THREE.Uint16BufferAttribute(u16, 1));
    }
    if (this.bounds) {
      g.boundingBox = new THREE.Box3(new THREE.Vector3().fromArray(this.bounds), new THREE.Vector3().fromArray(this.bounds, 3));
      g.boundingSphere = new THREE.Sphere(new THREE.Vector3().fromArray(this.bounds, 6), this.bounds[9]);
    } else {
      g.computeBoundingSphere();
      g.computeBoundingBox();
    }
    return g;
  }
}

const ringPoints = (flat: Flat): THREE.Vector2[] => {
  const out: THREE.Vector2[] = [];
  for (let i = 0; i < flat.length; i += 2) out.push(new THREE.Vector2(flat[i], flat[i + 1]));
  return out;
};

function signedArea(flat: Flat): number {
  let twice = 0;
  for (let i = 0, j = flat.length - 2; i < flat.length; j = i, i += 2) twice += flat[j] * flat[i + 1] - flat[i] * flat[j + 1];
  return twice / 2;
}

/** A flat, upward-facing fill of a polygon at height h. uvScale maps metres to texture units. */
export function fillPolygon(b: MeshBuilder, poly: PolygonData, h: number, c: RGB, uvScale = 0): void {
  const contour = ringPoints(poly.outer);
  if (contour.length < 3) return;
  const holes = (poly.holes ?? []).map(ringPoints).filter((r) => r.length >= 3);
  const all = [contour, ...holes].flat();
  let faces: number[][];
  try {
    faces = THREE.ShapeUtils.triangulateShape(contour, holes);
  } catch {
    return;
  }
  const base = b.vertexCount;
  for (const p of all) b.vertex(p.x, p.y, h, 0, 0, 1, c, p.x * uvScale, p.y * uvScale);
  for (const f of faces) {
    const p0 = all[f[0]];
    const p1 = all[f[1]];
    const p2 = all[f[2]];
    const cross = (p1.x - p0.x) * (p2.y - p0.y) - (p1.y - p0.y) * (p2.x - p0.x);
    if (cross >= 0) b.tri(base + f[0], base + f[1], base + f[2]);
    else b.tri(base + f[0], base + f[2], base + f[1]);
  }
}

/** An opening in a wall along an edge: a stretch of it, as fractions from the edge's start, open from `bottom` to `top`. */
export interface Opening {
  from: number;
  to: number;
  bottom: number;
  top: number;
}

/** The openings in the walls along a polygon's edges: for each edge, in order along it and apart. */
export type WallApertures = (edge: [number, number, number, number]) => Opening[];

/** Openings made one where they overlap along an edge, open from the lowest bottom to the highest top among them, in order. */
export function mergeOpenings(openings: readonly Opening[]): Opening[] {
  const out: Opening[] = [];
  for (const o of [...openings].sort((p, q) => p.from - q.from)) {
    const last = out[out.length - 1];
    if (last && o.from <= last.to) Object.assign(last, { to: Math.max(last.to, o.to), bottom: Math.min(last.bottom, o.bottom), top: Math.max(last.top, o.top) });
    else out.push({ ...o });
  }
  return out;
}

/**
 * The edges a polygon's walls stand on, ring by ring, each as x0, y0, x1, y1 in the order its wall
 * walks them: with the solid on the left, counter-clockwise round the outer ring and clockwise round
 * the holes. The edge given to a wall's `openings` is one of these.
 */
export function wallEdges(poly: PolygonData): [number, number, number, number][][] {
  const rings: { flat: Flat; outer: boolean }[] = [{ flat: poly.outer, outer: true }, ...(poly.holes ?? []).map((flat) => ({ flat, outer: false }))];
  const out: [number, number, number, number][][] = [];
  for (const { flat, outer } of rings) {
    const n = flat.length / 2;
    if (n < 3) continue;
    const forward = signedArea(flat) > 0 === outer;
    const edges: [number, number, number, number][] = [];
    for (let k = 0; k < n; k += 1) {
      const i = forward ? k : n - 1 - k;
      const j = forward ? (k + 1) % n : (n - 2 - k + n) % n;
      edges.push([flat[i * 2], flat[i * 2 + 1], flat[j * 2], flat[j * 2 + 1]]);
    }
    out.push(edges);
  }
  return out;
}

/** Vertical walls around every ring of a polygon, from h0 up to h1, facing away from the solid. */
export function wallPolygon(b: MeshBuilder, poly: PolygonData, h0: number, h1: number, c: RGB, uvScale = 0, openings?: WallApertures): void {
  for (const ring of wallEdges(poly)) {
    let run = 0;
    for (const [x0, y0, x1, y1] of ring) {
      const len = Math.hypot(x1 - x0, y1 - y0);
      if (len < 0.01) continue;
      const nx = (y1 - y0) / len;
      const ny = -(x1 - x0) / len;
      const panel = (from: number, to: number, low: number, high: number): void => {
        if (to <= from || high <= low) return;
        const ax = x0 + (x1 - x0) * from, ay = y0 + (y1 - y0) * from;
        const bx = x0 + (x1 - x0) * to, by = y0 + (y1 - y0) * to;
        const u0 = (run + len * from) * uvScale, u1 = (run + len * to) * uvScale;
        const a = b.vertex(ax, ay, low, nx, ny, 0, c, u0, low * uvScale);
        const bb = b.vertex(bx, by, low, nx, ny, 0, c, u1, low * uvScale);
        const cc = b.vertex(bx, by, high, nx, ny, 0, c, u1, high * uvScale);
        const d = b.vertex(ax, ay, high, nx, ny, 0, c, u0, high * uvScale);
        b.quad(a, bb, cc, d);
      };
      const active = (openings ? openings([x0, y0, x1, y1]) : []).filter((o) => o.to > o.from && o.bottom < h1 && o.top > h0);
      if (!active.length) {
        panel(0, 1, h0, h1);
      } else {
        // Exact 2D subtraction of openings on this edge so stacked storeys (e.g. an arrivals door
        // beneath a departures door or elevated road) keep the solid spandrel between them.
        const stops = [0, 1];
        for (const o of active) {
          const f = Math.max(0, Math.min(1, o.from));
          const t = Math.max(0, Math.min(1, o.to));
          if (f > 0 && f < 1) stops.push(f);
          if (t > 0 && t < 1) stops.push(t);
        }
        stops.sort((a, b2) => a - b2);
        const xs: number[] = [stops[0]];
        for (let s = 1; s < stops.length; s += 1) {
          if (stops[s] - xs[xs.length - 1] > 1e-6) xs.push(stops[s]);
        }
        for (let s = 0; s < xs.length - 1; s += 1) {
          const from = xs[s];
          const to = xs[s + 1];
          const mid = (from + to) / 2;
          const holes: [number, number][] = [];
          for (const o of active) {
            if (o.from <= mid && o.to >= mid) holes.push([Math.max(h0, o.bottom), Math.min(h1, o.top)]);
          }
          if (!holes.length) {
            panel(from, to, h0, h1);
            continue;
          }
          holes.sort((a, b2) => a[0] - b2[0]);
          let zAt = h0;
          for (const [lo, hi] of holes) {
            if (lo > zAt) panel(from, to, zAt, lo);
            if (hi > zAt) zAt = hi;
          }
          if (zAt < h1) panel(from, to, zAt, h1);
        }
      }
      run += len;
    }
  }
}

/** A closed prism: walls from h0 to h1 with a roof on top. */
export function extrudePolygon(b: MeshBuilder, poly: PolygonData, h0: number, h1: number, wall: RGB, roof: RGB): void {
  wallPolygon(b, poly, h0, h1, wall);
  fillPolygon(b, poly, h1, roof);
}

export interface RibbonOptions {
  /** Texture repeats once per this many metres along the ribbon; 0 leaves v at 0. */
  vLength?: number;
  /** Extra height added to every point. */
  lift?: number;
  /** Shift the ribbon sideways, positive to the left of travel. */
  offset?: number;
  /** A width for each point, in place of the one width. */
  widths?: readonly number[];
  /**
   * How far the strip reaches to the left and to the right of each point, in place of half the
   * width each way. The texture stays where it would be on a strip of the whole width, so a strip
   * drawn in on one side loses what was painted there and keeps the rest unsqueezed.
   */
  lefts?: readonly number[];
  rights?: readonly number[];
  /** Lay only the stretch between these two points, its corners as they are in the whole line. */
  from?: number;
  to?: number;
  /** How far a corner's mitre may lengthen the strip's width, as the least cosine of half its turn. */
  mitre?: number;
  /** The mark of the stretch from each point to the next (`MeshBuilder.mark`); unmarked without. */
  marks?: ArrayLike<number>;
}

/**
 * A flat strip of the given width following a polyline. `pts` holds `stride` numbers per point
 * (x, y) or (x, y, h). Corners are mitred, with the mitre capped so sharp turns do not spike.
 */
export function ribbon(b: MeshBuilder, pts: readonly number[], stride: 2 | 3, width: number, c: RGB, options: RibbonOptions = {}): void {
  const n = pts.length / stride;
  if (n < 2) return;
  const mark = b.mark;
  const marks = options.marks;
  const half = width / 2;
  const lift = options.lift ?? 0;
  const offset = options.offset ?? 0;
  const vLength = options.vLength ?? 0;
  let run = 0;
  let prevLeft = -1;
  let prevRight = -1;
  const from = options.from ?? 0;
  const to = options.to ?? n - 1;
  for (let i = 0; i <= to; i += 1) {
    const x = pts[i * stride];
    const y = pts[i * stride + 1];
    const h = (stride === 3 ? pts[i * stride + 2] : 0) + lift;
    // Left normal of the averaged tangent, lengthened so the strip keeps its width round the bend:
    // the paving is reckoned with the same (src/shared/paving.ts).
    const [lx, ly] = mitredNormal(pts, stride, i, options.mitre);
    if (i > 0) run += Math.hypot(x - pts[(i - 1) * stride], y - pts[(i - 1) * stride + 1]);
    if (i < from) continue;
    const v = vLength ? run / vLength : 0;
    const w = options.widths ? options.widths[i] / 2 : half;
    const toLeft = options.lefts ? options.lefts[i] : w + offset;
    const toRight = options.rights ? options.rights[i] : w - offset;
    const left = b.vertex(x + lx * toLeft, y + ly * toLeft, h, 0, 0, 1, c, options.lefts ? (half - toLeft) / width : 0, v);
    const right = b.vertex(x - lx * toRight, y - ly * toRight, h, 0, 0, 1, c, options.rights ? (half + toRight) / width : 1, v);
    if (i > from) {
      if (marks) b.mark = marks[i - 1];
      b.quad(prevRight, right, left, prevLeft);
    }
    prevLeft = left;
    prevRight = right;
  }
  b.mark = mark;
}

/** An upward-facing disc, for covering the gap where ribbons meet. */
export function disc(b: MeshBuilder, x: number, y: number, h: number, radius: number, c: RGB, segments = 14): void {
  const centre = b.vertex(x, y, h, 0, 0, 1, c, 0.5, 0.5);
  let prev = -1;
  let first = -1;
  for (let i = 0; i < segments; i += 1) {
    const a = (i / segments) * Math.PI * 2;
    const v = b.vertex(x + Math.cos(a) * radius, y + Math.sin(a) * radius, h, 0, 0, 1, c, 0.5, 0.5);
    if (i === 0) first = v;
    else b.tri(centre, prev, v);
    prev = v;
  }
  b.tri(centre, prev, first);
}

/** An axis-free box: centre (x, y), base height h0, top h1, half-extents along a heading. */
export function box(b: MeshBuilder, x: number, y: number, h0: number, h1: number, halfLength: number, halfWidth: number, headingRad: number, side: RGB, top: RGB): void {
  const ux = Math.cos(headingRad);
  const uy = Math.sin(headingRad);
  const corners: [number, number][] = [
    [x + ux * halfLength - uy * halfWidth, y + uy * halfLength + ux * halfWidth],
    [x - ux * halfLength - uy * halfWidth, y - uy * halfLength + ux * halfWidth],
    [x - ux * halfLength + uy * halfWidth, y - uy * halfLength - ux * halfWidth],
    [x + ux * halfLength + uy * halfWidth, y + uy * halfLength - ux * halfWidth],
  ];
  const flat = corners.flat();
  extrudePolygon(b, { outer: flat }, h0, h1, side, top);
}
