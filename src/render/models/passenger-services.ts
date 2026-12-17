// Removable under-bin passenger service units. The Airbus FAST 64 cabin
// equipment diagram (p. 23) and UTC's A320 family lighting sheet (p. 2)
// give the fittings. Use a 62.1 mm Collins 2LA455163 as the scale reference
// for the lens assemblies. This is our own fit to the game's locker bays.
import { InstancedMesh, Matrix4, type Material } from 'three';
import { MeshBuilder, rgb, shade, type RGB } from '../builder.ts';
import { SHELF, type Locker } from './cabin-bin.ts';

// Recess the fittings 10 mm between the shelf rails. The deepest
// outlet sits level with the bottom of the row strip at 1.680 m.
export const SERVICE_HEIGHT = SHELF.floor - 0.009;

// Detail dimensions below are millimetres. Depth increases down from
// the underside of the fixed shelf. +x points forward and +y to port.
const silvery = rgb(0xb3c0c6), white = rgb(0xf2f4ef), trim = rgb(0x74818b);
const recess = rgb(0x233440), dark = rgb(0x101f2a), ink = rgb(0x5b7281);
const diode = shade(rgb(0xbde8f3), 1.28), stop = shade(rgb(0xff5145), 1.7);
const blue = rgb(0x347c9e);

class Fittings extends MeshBuilder {
  point(x: number, y: number, depth: number, colour: RGB, nx = 0, ny = 0, nh = -1): number {
    return this.vertex(x * 0.001, y * 0.001, -depth * 0.001, nx, ny, nh, colour);
  }

  /** A turned rim with optional aperture. Wind toward the floor. */
  ring(x: number, y: number, R: number, depth: number, r: number, inside: number,
    colour: RGB, n = 16): void {
    const slope = inside - depth, length = Math.hypot(slope, R - r);
    const first = this.vertexCount;
    if (!r) this.point(x, y, inside, colour);
    for (let i = 0; i < n; i++) {
      const angle = i * Math.PI * 2 / n, c = Math.cos(angle), s = Math.sin(angle);
      const cx = c * slope / length, cy = s * slope / length, z = (r - R) / length;
      const a = this.point(x + R * c, y + R * s, depth, colour, cx, cy, z);
      if (!r) this.tri(first, first + 1 + (i+1) % n, a);
      else {
        this.point(x + r * c, y + r * s, inside, colour, cx, cy, z);
        const b = first + 2 * ((i+1) % n);
        this.quad(a, a+1, b+1, b);
      }
    }
  }

  /** Rounded rectangular cap, with a shallow bevel to catch grazing light. */
  plate(x: number, y: number, length: number, width: number, r: number, d: number, face: RGB, side: RGB): void {
    const start = this.vertexCount;
    this.point(x, y, d, face);
    for (let i = 0; i < 16; i++) {
      const corner = i >> 2, a = (corner + (i % 4) / 3) * Math.PI / 2;
      const c = Math.cos(a), s = Math.sin(a);
      const u = x + (corner === 0 || corner === 3 ? 1 : -1) * (length / 2 - r);
      const v = y + (corner < 2 ? 1 : -1) * (width / 2 - r);
      const bx = u + r * c, by = v + r * s;
      const j = this.point(bx, by, d, face);
      this.point(bx, by, d, side, c * 0.8, s * 0.8, -0.6);
      this.point(bx + 1.5*c, by + 1.5*s, d-2, side, c * 0.8, s * 0.8, -0.6);
      const k = start + 1 + 3 * ((i+1) % 16);
      this.tri(start, k, j);
      this.quad(j+2, j+1, k+1, k+2);
    }
  }

  stroke(x: number, y: number, dx: number, dy: number, w: number, d: number, colour: RGB): void {
    const k = w / (2 * Math.hypot(dx, dy)), u = -k * dy, v = k * dx;
    const i = this.point(x+u, y+v, d, colour);
    this.point(x+dx+u, y+dy+v, d, colour);
    this.point(x+dx-u, y+dy-v, d, colour);
    this.point(x-u, y-v, d, colour);
    this.quad(i, i+1, i+2, i+3);
  }
}

function outlet(b: Fittings, x: number, y: number): void {
  b.ring(x, y, 37, 4, 31, 7, white);
  b.ring(x, y, 31, 7, 24, 4, recess);
  b.ring(x, y, 24, 4, 20, 11, silvery);
  b.ring(x, y, 20, 11, 13, 16, white);
  b.ring(x, y, 13, 16, 10, 16, trim);
  b.ring(x, y, 10, 16, 8, 9, ink);
  b.ring(x, y, 8, 9, 0, 9, dark);
}

function readingLight(b: Fittings, x: number, y: number): void {
  b.ring(x, y, 31.05, 4, 28, 6, trim);
  b.ring(x, y, 28, 6, 25, 6, white);
  b.ring(x, y, 25, 6, 22, 5, dark);
  b.ring(x, y, 22, 5, 18, 10, ink);
  b.ring(x, y, 18, 10, 16, 10, white);
  b.ring(x, y, 16, 10, 11, 7, trim);
  b.ring(x, y, 11, 7, 0, 9, rgb(0xdbedeb));
  b.ring(x+5, y-3, 3, 9.3, 0, 9.3, white, 8);
  // Matching push switch with a little beam glyph.
  x -= 65;
  b.ring(x, y, 15, 4, 12, 6, trim, 12);
  b.ring(x, y, 12, 6, 0, 6, white, 12);
  b.stroke(x+3,y-4,0,8,3,6.6,ink);
  for (const v of [-1,0,1]) b.stroke(x, y + 2*v, -5, 3*v, 1.6, 6.6, ink);
}

function common(b: Fittings): void {
  // Three rings of holes in the speaker grille.
  const x = -69, y = -79;
  b.ring(x,y,50,4,47,6,trim,24);
  b.ring(x,y,47,6,0,6,silvery,24);
  for (let i = 0; i <= 3; i++) for (let j = 0; j < Math.max(1, i*6); j++) {
    const a = Math.PI * (j + 0.5) / (3*i || 1);
    b.ring(x+13*i*Math.cos(a), y+13*i*Math.sin(a), 3.2, 6.7, 0, 6.7, recess, 6);
  }
  const call = 34;
  b.ring(call,y,28,4,23,7,trim);
  b.ring(call,y,23,7,20,7,white);
  b.ring(call,y,20,7,0,7,blue);
  b.ring(call+7,y,4.5,7.6,0,7.6,white,12);
  b.stroke(call-2,y,0,15,3,7.6,white);
  b.stroke(call-5,y-6,0,12,9,7.6,white);
  b.stroke(call-12,y,0,15,2,7.6,white);
  b.stroke(call-13,y+3,0,8,2,7.6,white);
  // The belt legend is unlit at the gate. Keep only the prohibition lit.
  b.plate(-22,76,194,103,19,6,dark,ink);
  b.stroke(-22,30,0,92,1,7,ink);
  b.stroke(24,96,4,18,12,7,ink);
  b.stroke(24,78,0,20,25,7,ink);
  b.stroke(24,82,0,4,14,7.6,dark);
  b.stroke(24,73,0,-16,13,7,ink);
  b.stroke(24,69,0,-6,5,7.6,dark);
  b.stroke(24,59,4,-21,12,7,ink);
  b.stroke(-78,54,0,37,6,6.6,diode);
  b.stroke(-78,94,0,4,6,6.6,diode);
  b.stroke(-72,96,7,-3,2,6.6,diode);
  b.stroke(-65,93,8,3,2,6.6,diode);
  b.ring(-70,76,34,7.4,29,7.4,stop,24);
  b.stroke(-92,54,44,44,5,7.4,stop);
}

function channel(places: number) {
  const b = new Fittings();
  b.plate(0,0,598,360,20,2.1,ink,trim);
  b.plate(-222,0,134,342,15,4,silvery,recess);
  b.plate(-26,0,248,342,15,4,rgb(0xd1dbdb),recess);
  b.plate(197,0,184,342,15,4,silvery,recess);
  common(b);
  for (let i = 0; i < places; i++) {
    const y = (i - (places - 1) / 2) * 100;
    outlet(b, -222, y);
    readingLight(b, 224, y);
  }
  return b.build();
}

/** A bank can change from two to three seats partway down the aisle.
 * Keep each fitting round and each channel at its real size across pitches. */
export function passengerServices(boxes: Locker[], material: Material): InstancedMesh[] {
  const sets = new Map<number, Locker[]>();
  for (const box of boxes) {
    const size = box.seats.length;
    if (!sets.has(size)) sets.set(size, []);
    sets.get(size)!.push(box);
  }
  return Array.from(sets, ([count, group]) => {
    const mesh = new InstancedMesh(channel(count), material, group.length);
    mesh.name = 'passenger-services-' + count;
    const matrix = new Matrix4();
    group.forEach(({ x, aisle, side }, i) => {
      mesh.setMatrixAt(i, matrix.makeTranslation(x, SERVICE_HEIGHT, -aisle - side * (SHELF.front + SHELF.back) / 2));
    });
    return mesh;
  });
}
