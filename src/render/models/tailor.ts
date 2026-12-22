// Shared surface for a fitted traveller. Every point has one joint in the
// bind pose and a wardrobe slot or a fixed linear pigment.
import { BufferGeometry, Float32BufferAttribute, Uint8BufferAttribute } from 'three';

export const TAU = 2 * Math.PI;
export type Tint = [number, number, number];
const white: Tint = [1, 1, 1];
export const clamp = (x: number) => Math.min(1, Math.max(0, x));
export const spot = (x: number, y: number) => Math.exp(-x*x-y*y);

export class Surface {
  xyz: number[] = [];
  slots: number[] = [];
  bones: number[] = [];
  tint: number[] = [];
  triangles: number[] = [];
  lining: number[] = [];
  attributes: number[] = [];
  eye = 1.604;
  size = 1;
  wide = 1;

  /** Negative indices are paint mixed here, independent of the outfit. */
  point(x: number, y: number, z: number, slot: number, shade = 1, colour: Tint = white, joint = 5, blink = 0): number {
    return this.vertex(x * 0.001 * this.wide, this.eye + y * 0.001 * this.size, z * 0.001 * this.size,
      joint, slot, shade, colour, blink, clamp((y + 142) / 47));
  }

  vertex(x: number, y: number, z: number, joint: number, slot: number, shade = 1, colour: Tint = white,
    blink = 0, face = 0, eye = 0): number {
    const index = this.slots.length;
    this.xyz.push(x, y, z);
    this.bones.push(joint);
    this.slots.push(Math.max(0, slot));
    this.lining.push(Math.max(0, slot));
    this.tint.push(colour[0]*shade, colour[1]*shade, colour[2]*shade, slot < 0 ? 1 : 0);
    this.attributes.push(blink, face, eye);
    return index;
  }

  cap(apex: number, ring: number, n: number, flip = false): void {
    for (let i = 0; i < n; i++) {
      const a = ring + i, b = ring + (i+1)%n;
      if (flip) this.triangles.push(apex, b, a);
      else this.triangles.push(apex, a, b);
    }
  }

  /** Outward quads with a shared seam between consecutive rings. */
  stitch(a: number, b: number, segments: number, reverse = false): void {
    for (let i = 0; i < segments; i++) {
      const j = (i + 1) % segments;
      if (reverse) this.triangles.push(a+i, a+j, b+i, b+i, a+j, b+j);
      else this.triangles.push(a+i, b+i, a+j, b+i, b+j, a+j);
    }
  }

  finish(): BufferGeometry {
    const g = new BufferGeometry().setIndex(this.triangles);
    g.setAttribute('position', new Float32BufferAttribute(this.xyz, 3));
    g.setAttribute('slot', new Uint8BufferAttribute(this.slots, 1));
    g.setAttribute('bone', new Uint8BufferAttribute(this.bones, 1));
    g.setAttribute('tint', new Float32BufferAttribute(this.tint, 4));
    g.setAttribute('portrait', new Float32BufferAttribute(this.attributes, 3));
    g.computeVertexNormals();
    g.computeBoundingSphere();
    return g;
  }
}

/** Directed edges around the cut in a triangulated piece. Use that exact
 * vertex sequence to grow the neck or cuff without cracks under movement. */
export function border(faces: number[]): number[] {
  const edges = new Map<number, number>();
  for (let i = 0; i < faces.length; i += 3) for (let k = 0; k < 3; k++) {
    const a = faces[i+k], b = faces[i+(k+1)%3];
    if (!edges.delete((b << 16) + a)) edges.set((a << 16) + b, a);
  }
  const next = new Map([...edges].map(([key, a]) => [a, key & 0xffff]));
  const ring = [[...next.keys()][0]];
  while (ring.length < edges.size) ring.push(next.get(ring.at(-1)!)!);
  if (next.get(ring.at(-1)!) !== ring[0] || new Set(ring).size !== edges.size) throw Error('Expected one closed ring');
  return ring;
}
