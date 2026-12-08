// Generalized Polyfork 3D-maker modular prop & spline-swept conveyor builder.
// Takes any linear Polyfork GLB model (e.g. `roller-conveyor-run-738ae2`, `baggage-reclaim-carousel-7ceef0`)
// and smoothly slices and deforms its real 3D geometry along any continuous 3D path (straight runs,
// circular-fillet bends, inclines, declines, and clean open-side merge/diverge junctions) with zero
// jagged corners, zero V-gaps, and zero intersecting guardrails.

import { samplePath3DInto, type Path3D, type SampledPose } from '../../shared/baggage-network.ts';
import { MeshBuilder, box, type RGB } from '../builder.ts';
import type { Model } from '../models/library.ts';

/** Longitudinal slice step (metres) used when cutting a Polyfork module for smooth curve bending. */
const SLICE_STEP = 0.22;

interface SlicedModule {
  /** Flat list of triangle vertices: `[u01, vAcross, yUp]` where `u01 ∈ [0, 1]` along length. */
  coords: Float32Array;
  /** Flat RGB vertex colours matching `coords`. */
  colours: Float32Array;
  /** Original module length along its primary axis, metres. */
  length: number;
  /** Original module height, metres. */
  height: number;
  /** Original module width across its secondary axis, metres. */
  width: number;
  /** True when local +X is the length axis (so +Z maps to path-right to keep right-handed winding). */
  alongX: boolean;
}

const sliceCache = new WeakMap<Model, Map<number, SlicedModule>>();

/**
 * Slice a Polyfork model's triangles cleanly along its primary lengthwise axis (X or Z) so it bends
 * smoothly around curves without faceted gaps. Optionally discards triangles whose vertices all lie
 * below `dropBelowY` (e.g. floor legs removed when sweeping an elevated chute or mezzanine bridge).
 */
function getSlicedModule(model: Model, dropBelowY: number): SlicedModule {
  let byDrop = sliceCache.get(model);
  if (!byDrop) {
    byDrop = new Map();
    sliceCache.set(model, byDrop);
  }
  const key = Math.round(dropBelowY * 1000);
  const hit = byDrop.get(key);
  if (hit) return hit;

  const { position, color } = model.geometry.attributes;
  const indices = model.geometry.index!;
  const [x0, y0, z0, sx, sy, sz] = model.info.box;
  // Detect primary lengthwise axis automatically (X if wider along X, else Z).
  const alongX = sx >= sz;
  const uMin = alongX ? x0 : z0;
  const uLen = Math.max(0.1, alongX ? sx : sz);
  const vMid = alongX ? z0 + sz * 0.5 : x0 + sx * 0.5;
  const vWid = Math.max(0.1, alongX ? sz : sx);

  type Vert = [number, number, number, number, number, number]; // [u, v, y, r, g, b]
  const readVert = (idx: number): Vert => {
    const x = position.getX(idx);
    const y = position.getY(idx) - y0;
    const z = position.getZ(idx);
    const u = alongX ? x : z;
    const v = (alongX ? z : x) - vMid;
    return [u, v, y, color.getX(idx), color.getY(idx), color.getZ(idx)];
  };
  const lerpVert = (a: Vert, b: Vert, t: number): Vert => [
    a[0] + (b[0] - a[0]) * t,
    a[1] + (b[1] - a[1]) * t,
    a[2] + (b[2] - a[2]) * t,
    a[3] + (b[3] - a[3]) * t,
    a[4] + (b[4] - a[4]) * t,
    a[5] + (b[5] - a[5]) * t,
  ];
  const clipPlane = (poly: Vert[], at: number, side: 1 | -1): Vert[] => {
    const kept: Vert[] = [];
    for (let i = 0; i < poly.length; i += 1) {
      const a = poly[i];
      const b = poly[(i + 1) % poly.length];
      const ina = side * (a[0] - at) >= -1e-6;
      const inb = side * (b[0] - at) >= -1e-6;
      if (ina) kept.push(a);
      if (ina !== inb) {
        const denom = b[0] - a[0];
        const t = Math.abs(denom) > 1e-9 ? (at - a[0]) / denom : 0;
        kept.push(lerpVert(a, b, Math.max(0, Math.min(1, t))));
      }
    }
    return kept;
  };

  const slices = Math.max(2, Math.round(uLen / SLICE_STEP));
  const outCoords: number[] = [];
  const outColours: number[] = [];

  for (let n = 0; n < indices.count; n += 3) {
    const v0 = readVert(indices.getX(n));
    const v1 = readVert(indices.getX(n + 1));
    const v2 = readVert(indices.getX(n + 2));
    // Optionally skip support legs when rendering an elevated/sloped conveyor run.
    if (dropBelowY > 0 && v0[2] < dropBelowY && v1[2] < dropBelowY && v2[2] < dropBelowY) continue;

    const minU = Math.min(v0[0], v1[0], v2[0]);
    const maxU = Math.max(v0[0], v1[0], v2[0]);
    const first = Math.max(0, Math.floor(((minU - uMin) / uLen) * slices));
    const last = Math.min(slices - 1, Math.ceil(((maxU - uMin) / uLen) * slices) - 1);
    const tri: Vert[] = [v0, v1, v2];
    for (let s = first; s <= last; s += 1) {
      const lo = uMin + (uLen * s) / slices;
      const hi = uMin + (uLen * (s + 1)) / slices;
      const piece = clipPlane(clipPlane(tri, lo, 1), hi, -1);
      for (let k = 1; k + 1 < piece.length; k += 1) {
        const triOut = [piece[0], piece[k], piece[k + 1]];
        for (const c of triOut) {
          outCoords.push((c[0] - uMin) / uLen, c[1], c[2]);
          outColours.push(c[3], c[4], c[5]);
        }
      }
    }
  }

  const result: SlicedModule = {
    coords: new Float32Array(outCoords),
    colours: new Float32Array(outColours),
    length: uLen,
    height: sy,
    width: vWid,
    alongX,
  };
  byDrop.set(key, result);
  return result;
}

export interface SweepOptions {
  /** Scale applied across the conveyor width (default 1.0). */
  widthScale?: number;
  /** Scale applied to the module's vertical profile (default 1.0). */
  heightScale?: number;
  /** Local height inside the model that should align with `path`'s belt surface `h` (default `model.height`). */
  surfaceY?: number;
  /** Metres trimmed from the start of the path (keeps side-branching spurs flush at main belt edges). */
  trimStart?: number;
  /** Metres trimmed from the end of the path. */
  trimEnd?: number;
  /** Discard module vertices whose triangle sits entirely below this local Y (removes legs on overhead belts). */
  dropBelowY?: number;
  /** Flip winding if needed when mirroring; default false. */
  flipAcross?: boolean;
}

const SCRATCH_POSE: SampledPose = { x: 0, y: 0, h: 0, heading: 0, pitch: 0 };

/**
 * Continuously sweep and bend a real Polyfork 3D-maker module along any smooth 3D `Path3D`.
 * Every vertex is projected onto the path's continuous horizontal normal frame so straight runs,
 * curved bends, and sloped ramps join seamlessly with zero V-gaps or faceted seams.
 */
export function sweepModelAlongPath(
  builder: MeshBuilder,
  model: Model,
  path: Path3D,
  options: SweepOptions = {},
): void {
  const trimStart = options.trimStart ?? 0;
  const trimEnd = options.trimEnd ?? 0;
  const usable = path.length - trimStart - trimEnd;
  if (usable < 0.2) return;

  const sliced = getSlicedModule(model, options.dropBelowY ?? 0);
  const wScale = options.widthScale ?? 1;
  const hScale = options.heightScale ?? 1;
  const surfaceY = options.surfaceY ?? sliced.height;
  const copies = Math.max(1, Math.round(usable / sliced.length));
  const stepLen = usable / copies;
  const { coords, colours, alongX } = sliced;
  // Preserve right-handed outward triangle winding in airport (x, y, h) coordinates:
  // when length is +X, +Z maps to path-right (+sin, -cos); when length is +Z, +X maps to path-left (-sin, +cos).
  const handSign = (alongX ? 1 : -1) * (options.flipAcross ? -1 : 1);

  for (let k = 0; k < copies; k += 1) {
    const baseDist = trimStart + k * stepLen;
    for (let i = 0; i < coords.length; i += 9) {
      const base = builder.vertexCount;
      // Compute world positions for the 3 vertices of this triangle, then its true flat face normal.
      let x0 = 0, y0 = 0, z0 = 0;
      let x1 = 0, y1 = 0, z1 = 0;
      let x2 = 0, y2 = 0, z2 = 0;
      for (let corner = 0; corner < 3; corner += 1) {
        const o = i + corner * 3;
        const dist = baseDist + coords[o] * stepLen;
        const vAcross = coords[o + 1] * wScale * handSign;
        const yOff = (coords[o + 2] - surfaceY) * hScale;
        samplePath3DInto(path, dist, SCRATCH_POSE);
        const rx = Math.sin(SCRATCH_POSE.heading);
        const ry = -Math.cos(SCRATCH_POSE.heading);
        const wx = SCRATCH_POSE.x + rx * vAcross;
        const wy = SCRATCH_POSE.y + ry * vAcross;
        const wh = SCRATCH_POSE.h + yOff;
        if (corner === 0) { x0 = wx; y0 = wy; z0 = wh; }
        else if (corner === 1) { x1 = wx; y1 = wy; z1 = wh; }
        else { x2 = wx; y2 = wy; z2 = wh; }
      }
      // Compute clean outward flat-shaded normal in airport (x, y, h) coordinates.
      const ax = x1 - x0, ay = y1 - y0, az = z1 - z0;
      const bx = x2 - x0, by = y2 - y0, bz = z2 - z0;
      let fnx = ay * bz - az * by;
      let fny = az * bx - ax * bz;
      let fnz = ax * by - ay * bx;
      const flen = Math.hypot(fnx, fny, fnz);
      if (flen > 1e-8) {
        fnx /= flen;
        fny /= flen;
        fnz /= flen;
      } else {
        fnx = 0;
        fny = 0;
        fnz = 1;
      }
      builder.vertex(x0, y0, z0, fnx, fny, fnz, [colours[i], colours[i + 1], colours[i + 2]]);
      builder.vertex(x1, y1, z1, fnx, fny, fnz, [colours[i + 3], colours[i + 4], colours[i + 5]]);
      builder.vertex(x2, y2, z2, fnx, fny, fnz, [colours[i + 6], colours[i + 7], colours[i + 8]]);
      builder.tri(base, base + 1, base + 2);
    }
  }
}

/** Add clean structural steel H-stanchion supports under an elevated conveyor wherever a solid floor sits underneath. */
export function addConveyorSupports(
  builder: MeshBuilder,
  path: Path3D,
  floorHAt: (x: number, y: number, beltH: number) => number | null,
  halfW: number,
  spacing: number,
  steelColor: RGB,
): void {
  if (path.length < 1.2) return;
  for (let d = 1.2; d < path.length - 0.8; d += spacing) {
    samplePath3DInto(path, d, SCRATCH_POSE);
    const base = floorHAt(SCRATCH_POSE.x, SCRATCH_POSE.y, SCRATCH_POSE.h);
    if (base === null) continue;
    const top = SCRATCH_POSE.h - 0.22;
    if (top - base < 0.25 || top - base > 11) continue;
    const nx = -Math.sin(SCRATCH_POSE.heading);
    const ny = Math.cos(SCRATCH_POSE.heading);
    for (const side of [-1, 1]) {
      box(
        builder,
        SCRATCH_POSE.x + nx * side * halfW,
        SCRATCH_POSE.y + ny * side * halfW,
        base,
        top,
        0.055,
        0.055,
        SCRATCH_POSE.heading,
        steelColor,
        steelColor,
      );
    }
    // Cross-tie beam under the conveyor deck
    box(builder, SCRATCH_POSE.x, SCRATCH_POSE.y, top - 0.1, top, 0.05, halfW + 0.04, SCRATCH_POSE.heading, steelColor, steelColor);
  }
}

/**
 * Compute the exact `placement(..., facing)` angle to orient a Polyfork prop whose front/length axis
 * is `+X` or `+Z` along a target world heading (radians from east).
 */
export function facingForAxis(heading: number, primaryAxis: '+Z' | '-Z' | '+X' | '-X'): number {
  if (primaryAxis === '+Z') return heading;
  if (primaryAxis === '-Z') return heading + Math.PI;
  if (primaryAxis === '+X') return heading - Math.PI / 2;
  return heading + Math.PI / 2;
}
