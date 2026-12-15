// Low beams in the fitted vehicle frame, clipped to the asphalt that the camera actually sees.
// Metres throughout. The light patterns approximate dipped beams for this scene.
import * as THREE from 'three';
import { boxFile, boxOf, boxesOverlap, minusConvex } from '../../shared/convex.ts';
import { convexOverlap } from '../../shared/over-arrivals-curbs.ts';
import type { CutAway } from '../static/cut-away.ts';
import { forEachRoadTriangle } from '../static/road-pools.ts';

export const BEAM_REACH = 54;
export const BEAM_DISTANCE = 520;
const CELL = 24;
const key = (x: number, y: number) => x * 65536 + y;
const CAPACITY = 65_535;
const DROP = 2.25;
const SPREAD = 0.2;
const LIFT = 0.004;

interface Surface {
  points: number[];
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  /** Upward slope of this triangle, metres per metre east and north. */
  east: number;
  north: number;
  /** Only triangles removed in Arrivals have an owner to check. */
  whole?: THREE.Mesh;
  seen: number;
}

// Each vertex in the clipping workspace carries map x, y, h then forward, left and down
// relative to the midpoint of the two lenses. Linear interpolation preserves both planes.
const STRIDE = 6;
function clip(src: Float64Array, dst: Float64Array, count: number, axis: number, sign: number, offset: number, spread: number): number {
  let out = 0, a = (count - 1) * STRIDE;
  let before = src[a + axis] * sign + offset + spread * src[a + 3];
  for (let b = 0; b < count * STRIDE; b += STRIDE) {
    const after = src[b + axis] * sign + offset + spread * src[b + 3];
    if ((before < 0) !== (after < 0)) {
      const t = before / (before - after);
      for (let i = 0; i < STRIDE; i++) dst[out++] = src[a + i] + t * (src[b + i] - src[a + i]);
    }
    if (after >= 0) for (let i = 0; i < STRIDE; i++) dst[out++] = src[b + i];
    a = b;
    before = after;
  }
  return out / STRIDE;
}

interface Panel {
  ring: number[];
  /** Height at the first corner, and slopes east and north. */
  height: number;
  east: number;
  north: number;
  whole?: THREE.Mesh;
  /** Twice the plan area, used only for sorting. */
  area: number;
}

function level(p: Panel, x: number, y: number): number {
  return p.height + p.east * (x - p.ring[0]) + p.north * (y - p.ring[1]);
}

/** At a junction the disc and two strips may cover the same pavement. Remove coplanar
 * overlaps before adding any light. Larger panels go first to minimise fragmentation. */
function pavement(streets: THREE.Group, cut: CutAway | undefined, add: (p: Panel, ring: number[]) => void): void {
  const panels: Panel[] = [];
  forEachRoadTriangle(streets, cut, (mesh, p, a, b, c, hidden) => {
    const ax = p.getX(a), ay = -p.getZ(a), ah = p.getY(a);
    const bx = p.getX(b), by = -p.getZ(b), bh = p.getY(b);
    const cx = p.getX(c), cy = -p.getZ(c), ch = p.getY(c);
    const area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
    if (area < 1e-6) return;
    const whole = hidden ? mesh : undefined;
    // Keep the two triangles of a flat ribbon panel together while cutting it. Both
    // turns at the shared diagonal must face outwards for the quad to stay convex.
    const prev = panels[panels.length - 1], r = prev?.ring;
    if (r?.length === 6 && prev.whole === whole && prev.height === ah && bh === ah && ch === ah &&
        !prev.east && !prev.north && r[0] === ax && r[1] === ay && r[4] === bx && r[5] === by &&
        (bx - r[2]) * (cy - by) > (by - r[3]) * (cx - bx) && (ax - cx) * (r[3] - ay) > (ay - cy) * (r[2] - ax)) {
      r.push(cx, cy);
      prev.area += area;
      return;
    }
    panels.push({
      ring: [ax, ay, bx, by, cx, cy], height: ah, whole, area,
      east: ((bh - ah) * (cy - ay) - (ch - ah) * (by - ay)) / area,
      north: ((ch - ah) * (bx - ax) - (bh - ah) * (cx - ax)) / area,
    });
  });
  // Always keep the pavement that remains in Arrivals when a cut strip overlaps it.
  panels.sort((a, b) => Number(!!a.whole) - Number(!!b.whole) || b.area - a.area);
  const boxes = panels.map((p) => boxOf(p.ring));
  const nearby = boxFile(boxes);
  panels.forEach((p, i) => {
    const cuts: number[][] = [];
    for (const j of nearby(boxes[i])) {
      if (j >= i || !boxesOverlap(boxes[i], boxes[j])) continue;
      const q = panels[j];
      let coplanar = true;
      for (let k = 0; k < p.ring.length; k += 2) {
        const x = p.ring[k], y = p.ring[k + 1];
        if (Math.abs(level(q, x, y) - level(p, x, y)) > 0.008) { coplanar = false; break; }
      }
      if (coplanar && convexOverlap(p.ring, q.ring)) cuts.push(q.ring);
    }
    if (!cuts.length) add(p, p.ring);
    else for (const part of minusConvex(p.ring, cuts)) add(p, part);
  });
}

function beamMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false,
    polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -16,
    uniforms: { night: { value: 0 } },
    vertexShader: /* glsl */ `
      attribute vec3 localBeam, optics;
      varying vec3 ray, settings;
      void main() {
        ray = localBeam;
        settings = optics;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform float night;
      varying vec3 ray, settings;
      void main() {
        float f = ray.x, left = ray.y, down = ray.z;
        float halfSpan = settings.x, reach = settings.y, gain = settings.z;
        // Two distinct pools by the bumper, merging as they broaden. A softer wash to
        // either side, and a lower cutoff on the left, towards oncoming traffic.
        float centre = left + .016 * f;
        vec2 d = (centre + halfSpan * vec2(-1., 1.)) / (.31 + .13 * f);
        vec2 lobes = max(1. - d * d, vec2(0.));
        float edge = left / (halfSpan + .65 + .2 * f);
        float wash = max(0., 1. - edge * edge);
        float slope = mix(.005, .014, smoothstep(-.7, .7, left));
        float beam = smoothstep((slope - .003) * f, (slope + .004) * f + .06, down);
        beam *= 1. - smoothstep(1.35, 2.25, down);
        beam *= smoothstep(.15 + .5 * down, .48 + 3.0 * down, f);
        beam *= 1. - smoothstep(.72 * reach, reach, f);
        float light = (.66 * dot(lobes, lobes) + .17 * wash * wash) / (1. + f * f / 289.);
        gl_FragColor = vec4(.51, .49, .44, light * beam * gain * night);
      }`,
  });
}

/** One dynamic draw for nearby traffic. The spatial index and all clipping storage are
 * reused. The GPU receives only the clipped polygons, even on very long survey strips. */
export class HeadlightBeams {
  readonly mesh: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private readonly cells = new Map<number, Surface[]>();
  private readonly vertices = new THREE.InterleavedBuffer(new Float32Array(CAPACITY * 9), 9).setUsage(THREE.DynamicDrawUsage);
  private readonly indices = new THREE.BufferAttribute(new Uint16Array(CAPACITY * 3), 1).setUsage(THREE.DynamicDrawUsage);
  // A triangle clipped against six planes can gain at most six vertices.
  private readonly input = new Float64Array(9 * STRIDE);
  private readonly output = new Float64Array(9 * STRIDE);
  private eye?: THREE.Vector3;
  private stamp = 0;
  private used = 0;
  private count = 0;

  constructor(streets: THREE.Group, cut?: CutAway) {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.InterleavedBufferAttribute(this.vertices, 3, 0));
    geometry.setAttribute('localBeam', new THREE.InterleavedBufferAttribute(this.vertices, 3, 3));
    geometry.setAttribute('optics', new THREE.InterleavedBufferAttribute(this.vertices, 3, 6));
    geometry.setIndex(this.indices);
    geometry.setDrawRange(0, 0);
    this.mesh = new THREE.Mesh(geometry, beamMaterial());
    this.mesh.name = 'headlight-beams';
    this.mesh.visible = false;
    this.mesh.frustumCulled = this.mesh.matrixAutoUpdate = false;
    this.mesh.renderOrder = 13;

    // A moving partial buffer cannot keep the bounding sphere of its first visible frame.
    const bounds = new THREE.Box3(), point = new THREE.Vector3();
    pavement(streets, cut, (panel, ring) => {
      const { whole, east, north } = panel;
      const ax = ring[0], ay = ring[1], ah = level(panel, ax, ay);
      bounds.expandByPoint(point.set(ax, ah + LIFT, -ay));
      for (let k = 4; k < ring.length; k += 2) {
        const bx = ring[k - 2], by = ring[k - 1], bh = level(panel, bx, by);
        const cx = ring[k], cy = ring[k + 1], ch = level(panel, cx, cy);
        bounds.expandByPoint(point.set(bx, bh + LIFT, -by));
        bounds.expandByPoint(point.set(cx, ch + LIFT, -cy));
        this.file({
          points: [ax, ay, ah, bx, by, bh, cx, cy, ch],
          x0: Math.min(ax, bx, cx), y0: Math.min(ay, by, cy),
          x1: Math.max(ax, bx, cx), y1: Math.max(ay, by, cy),
          east, north, whole, seen: 0,
        });
      }
    });
    geometry.boundingSphere = bounds.getBoundingSphere(new THREE.Sphere());
  }

  private file(surface: Surface): void {
    for (let i = Math.floor(surface.x0 / CELL); i <= Math.floor(surface.x1 / CELL); i++) {
      for (let j = Math.floor(surface.y0 / CELL); j <= Math.floor(surface.y1 / CELL); j++) {
        const id = key(i, j);
        const bucket = this.cells.get(id);
        if (bucket) bucket.push(surface);
        else this.cells.set(id, [surface]);
      }
    }
  }

  /** Camera position in Three world coordinates. */
  begin(eye?: THREE.Vector3): void {
    this.used = this.count = 0;
    this.eye = eye;
  }

  /** Map coordinates of the lens midpoint. Positive pitch raises the nose, positive roll
   * raises the left. The optional obstruction distance starts at the lenses. */
  add(x: number, y: number, h: number, c: number, s: number, pitch: number, halfSpan: number, roll = 0, limit = Infinity): void {
    const reach = Math.min(BEAM_REACH, limit);
    if (reach <= 0.3 || this.used >= CAPACITY - 9) return;
    let fade = 1;
    if (this.eye) {
      const d2 = (x - this.eye.x) ** 2 + (y + this.eye.z) ** 2 + (h - this.eye.y) ** 2;
      if (d2 >= BEAM_DISTANCE ** 2) return;
      fade -= THREE.MathUtils.smoothstep(Math.sqrt(d2), 300, BEAM_DISTANCE);
    }
    const cp = Math.cos(pitch), sp = Math.sin(pitch), cr = Math.cos(roll), sr = Math.sin(roll);
    const width = halfSpan + 0.65;
    const spread = width + SPREAD * reach;
    const ex = Math.abs(s) * spread + 1, ey = Math.abs(c) * spread + 1;
    const x0 = x + Math.min(0, c * reach) - ex, x1 = x + Math.max(0, c * reach) + ex;
    const y0 = y + Math.min(0, s * reach) - ey, y1 = y + Math.max(0, s * reach) + ey;
    const stamp = ++this.stamp;
    for (let i = Math.floor(x0 / CELL); i <= Math.floor(x1 / CELL); i++) {
      for (let j = Math.floor(y0 / CELL); j <= Math.floor(y1 / CELL); j++) {
        const bucket = this.cells.get(key(i, j));
        if (!bucket) continue;
        for (let k = 0; k < bucket.length; k++) {
          const face = bucket[k];
          if (face.seen === stamp) continue;
          face.seen = stamp;
          if (face.x1 < x0 || face.x0 > x1 || face.y1 < y0 || face.y0 > y1 || (face.whole && !face.whole.visible)) continue;
          const p = face.points;
          // A low beam cannot shine up through a deck or down onto the road under its own
          // bridge. Check both the reflecting plane back at the lens and the pitch of the ray.
          const above = h - p[2] - face.east * (x - p[0]) - face.north * (y - p[1]);
          if (above <= 0 || above >= 3) continue;
          let any = 0, all = 63;
          for (let a = 0, b = 0; a < 9; a += 3, b += STRIDE) {
            const dx = p[a] - x, dy = p[a + 1] - y, dz = p[a + 2] - h;
            const ahead = dx * c + dy * s, side = dy * c - dx * s;
            const f = ahead * cp + dz * sp, drop = ahead * sp - dz * cp;
            const left = side * cr - drop * sr, down = drop * cr + side * sr;
            const w = width + SPREAD * f;
            const outside = (f < 0 ? 1 : 0) | (f > reach ? 2 : 0) | (left < -w ? 4 : 0) |
              (left > w ? 8 : 0) | (down < 0 ? 16 : 0) | (down > DROP ? 32 : 0);
            any |= outside;
            all &= outside;
            this.input[b] = p[a];
            this.input[b + 1] = p[a + 1];
            this.input[b + 2] = p[a + 2];
            this.input[b + 3] = f;
            this.input[b + 4] = left;
            this.input[b + 5] = down;
          }
          if (all) continue;
          const incidence = THREE.MathUtils.smoothstep(above, 0, 0.3) * (1 - THREE.MathUtils.smoothstep(above, 2, 3));
          this.project(any, halfSpan, reach, fade * incidence);
          if (this.used >= CAPACITY - 9) return;
        }
      }
    }
  }

  private project(mask: number, span: number, reach: number, gain: number): void {
    let src = this.input, dst = this.output, n = 3;
    for (let bit = 1; bit <= mask; bit *= 2) {
      if (!(mask & bit)) continue;
      const axis = bit <= 2 ? 3 : bit <= 8 ? 4 : 5;
      const offset = bit === 2 ? reach : axis === 4 ? span + 0.65 : bit === 32 ? DROP : 0;
      const lower = bit === 1 || bit === 4 || bit === 16;
      n = clip(src, dst, n, axis, lower ? 1 : -1, offset, axis === 4 ? SPREAD : 0);
      if (n < 3) return;
      const swap = src;
      src = dst;
      dst = swap;
    }
    const data = this.vertices.array, index = this.indices.array, start = this.used;
    for (let i = 0, j = this.used * 9; i < n * STRIDE; i += STRIDE) {
      data[j++] = src[i];
      data[j++] = src[i + 2] + LIFT;
      data[j++] = -src[i + 1];
      data[j++] = src[i + 3];
      data[j++] = src[i + 4];
      data[j++] = src[i + 5];
      data[j++] = span;
      data[j++] = reach;
      data[j++] = gain;
    }
    for (let i = 2; i < n; i++) {
      index[this.count++] = start;
      index[this.count++] = start + i - 1;
      index[this.count++] = start + i;
    }
    this.used += n;
  }

  end(night: number): void {
    this.mesh.visible = night > 0.02 && this.count > 0;
    this.mesh.geometry.setDrawRange(0, this.mesh.visible ? this.count : 0);
    if (!this.mesh.visible) return;
    this.mesh.material.uniforms.night.value = night;
    this.vertices.clearUpdateRanges();
    this.vertices.addUpdateRange(0, this.used * 9);
    this.vertices.needsUpdate = true;
    this.indices.clearUpdateRanges();
    this.indices.addUpdateRange(0, this.count);
    this.indices.needsUpdate = true;
  }
}
