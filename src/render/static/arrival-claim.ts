// Adapt the catalog's 4 m reclaim module to each mapped edge. Sharing the corner
// cross-sections makes its sloping plates and metal skirt meet at each bend.
import * as THREE from 'three';
import { terminal2ClaimNumber, type ClaimTrack } from '../../shared/claim-track.ts';
import type { Carousel } from '../../sim/terminal/fittings.ts';
import type { Model } from '../models/library.ts';
import { extrudePolygon, MeshBuilder, rgb } from '../builder.ts';

export function mappedClaimBelt(b: MeshBuilder, track: ClaimTrack, h: number, model: Model | null): void {
  const { outline, inner } = track;
  extrudePolygon(b, { outer: inner }, h, h + 0.85, rgb(0x91969c), rgb(0xbdc2c6));
  if (!model) {
    extrudePolygon(b, { outer: outline, holes: [inner] }, h, h + 0.54, rgb(0x484d53), rgb(0x9da3a7));
    return;
  }
  const { position, color } = model.geometry.attributes, indices = model.geometry.index!;
  const [left, , back, width, , depth] = model.info.box;
  for (let i = 0; i < outline.length; i += 2) {
    const j = (i + 2) % outline.length;
    const length = Math.hypot(outline[j] - outline[i], outline[j+1] - outline[i+1]);
    const copies = Math.max(1, Math.round(length / width));
    for (let k = 0; k < copies; k++) {
      const base = b.vertexCount;
      for (let v = 0; v < position.count; v++) {
        const t = (k + (position.getX(v) - left) / width) / copies;
        // The high back of the module faces the island, its low front faces the passenger.
        const inset = 1 - (position.getZ(v) - back) / depth;
        const ox = outline[i] + (outline[j] - outline[i]) * t, oy = outline[i+1] + (outline[j+1] - outline[i+1]) * t;
        const ix = inner[i] + (inner[j] - inner[i]) * t, iy = inner[i+1] + (inner[j+1] - inner[i+1]) * t;
        b.vertex(ox + (ix - ox) * inset, oy + (iy - oy) * inset, h + position.getY(v), 0, 0, 1,
          [color.getX(v), color.getY(v), color.getZ(v)]);
      }
      for (let n = 0; n < indices.count; n += 3)
        b.tri(base + indices.getX(n), base + indices.getX(n + 1), base + indices.getX(n + 2));
    }
  }
}

/** Metres along the module its faces are cut into, so that it bends round a curve without cutting across it. */
const SLICE = 0.25;
interface Sliced { position: number[]; colour: number[] }
const sliced = new WeakMap<Model, Sliced>();

/** The module's triangles, each cut where it crosses a slice's end, as a list of corners. */
function slicedModule(model: Model): Sliced {
  const known = sliced.get(model);
  if (known) return known;
  const { position, color } = model.geometry.attributes, indices = model.geometry.index!;
  const [left, , , width] = model.info.box;
  const out: Sliced = { position: [], colour: [] };
  type Corner = number[];
  const corner = (i: number): Corner => [position.getX(i), position.getY(i), position.getZ(i), color.getX(i), color.getY(i), color.getZ(i)];
  const lerp = (a: Corner, b: Corner, s: number): Corner => a.map((v, k) => v + (b[k] - v) * s);
  // Keep the part of a polygon on one side of x = at (side 1, beyond it; side -1, short of it).
  const clip = (poly: Corner[], at: number, side: number): Corner[] => {
    const kept: Corner[] = [];
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i], b = poly[(i + 1) % poly.length];
      const ina = side * (a[0] - at) >= 0, inb = side * (b[0] - at) >= 0;
      if (ina) kept.push(a);
      if (ina !== inb) kept.push(lerp(a, b, (at - a[0]) / (b[0] - a[0])));
    }
    return kept;
  };
  const slices = Math.max(1, Math.round(width / SLICE));
  for (let n = 0; n < indices.count; n += 3) {
    const triangle = [0, 1, 2].map(k => corner(indices.getX(n + k)));
    const xs = triangle.map(c => c[0]);
    const first = Math.max(0, Math.floor((Math.min(...xs) - left) / width * slices));
    const last = Math.min(slices - 1, Math.ceil((Math.max(...xs) - left) / width * slices) - 1);
    for (let s = first; s <= last; s++) {
      const piece = clip(clip(triangle, left + width * s / slices, 1), left + width * (s + 1) / slices, -1);
      for (let k = 1; k + 1 < piece.length; k++) {
        for (const c of [piece[0], piece[k], piece[k + 1]]) {
          out.position.push(c[0], c[1], c[2]);
          out.colour.push(c[3], c[4], c[5]);
        }
      }
    }
  }
  sliced.set(model, out);
  return out;
}

/**
 * The module bent round an arc about (cx, cy), from angle `from` to `to` the way the belt runs
 * (anticlockwise, the island on the left), its low front at radius `outer` and high back at
 * `inner`: the round ends of a belt with no surveyed outline, sloping as its straight runs do.
 */
export function claimBeltArc(b: MeshBuilder, cx: number, cy: number, from: number, to: number, outer: number, inner: number, h: number, model: Model): void {
  const { position, colour } = slicedModule(model);
  const [left, , back, width, , depth] = model.info.box;
  const copies = Math.max(1, Math.round(Math.abs(to - from) * outer / width));
  for (let k = 0; k < copies; k++) {
    const base = b.vertexCount;
    for (let v = 0; v < position.length; v += 3) {
      const t = (k + (position[v] - left) / width) / copies, angle = from + (to - from) * t;
      const inset = 1 - (position[v + 2] - back) / depth, r = outer + (inner - outer) * inset;
      b.vertex(cx + r * Math.cos(angle), cy + r * Math.sin(angle), h + position[v + 1], 0, 0, 1, [colour[v], colour[v + 1], colour[v + 2]]);
    }
    for (let v = base; v < b.vertexCount; v += 3) b.tri(v, v + 1, v + 2);
  }
}

/** One atlas serves the two faces of each board. Each cell belongs to its physical
 * track, so a different fitting iteration order prints the same labels in the hall. */
export function claimSignFaces(belts: readonly Carousel[], h: number, terminal: 2 | 3): THREE.Mesh | null {
  if (!belts.length) return null;
  const canvas = document.createElement('canvas');
  canvas.width = 512; canvas.height = 80 * belts.length;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#f4f5f1'; ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#172c3d'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  const b = new MeshBuilder(), white = rgb(0xffffff);
  belts.forEach((c, row) => {
    const number = c.publicNumber ?? (c.track && terminal2ClaimNumber(c.track.outline));
    const mid = row * 80 + 42;
    if (terminal === 3 && number !== undefined) {
      ctx.font = '600 46px Helvetica, Arial, sans-serif';
      ctx.fillText('T3 · Baggage Claim ' + number, 256, mid);
    } else {
      ctx.font = '600 48px Helvetica, Arial, sans-serif';
      ctx.fillText('Baggage Claim', number ? 209 : 256, mid);
      if (number) {
        ctx.font = 'bold 68px Helvetica, Arial, sans-serif';
        ctx.fillText(String(number), 444, mid);
      }
    }
    for (const turn of [-1, 1]) {
      const face = c.heading + turn * Math.PI / 2, nx = Math.cos(face), ny = Math.sin(face);
      const corner = (side: number, up: number) => b.vertex(c.x + 0.152 * nx - side * 1.16 * ny,
        c.y + 0.152 * ny + side * 1.16 * nx, h + 2.9 + 0.167 * up, nx, ny, 0, white,
        (side + 1) / 2, 1 - (row + (1 - up) / 2) / belts.length);
      b.quad(corner(-1,-1), corner(1,-1), corner(1,1), corner(-1,1));
    }
  });
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace; map.anisotropy = 8;
  const mesh = new THREE.Mesh(b.build(), new THREE.MeshBasicMaterial({ map }));
  mesh.name = terminal === 3 ? 'interior-down-t3-claim-sign-faces' : 'interior-down-claim-sign-faces';
  return mesh;
}
