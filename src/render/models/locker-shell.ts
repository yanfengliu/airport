// Original section profiles in metres. X is a fraction of the bay length.
// The other coordinates are depth into the bin and height above its hinge.
import { ShapeUtils, Vector2 } from 'three';
import { rgb, shade } from '../builder.ts';
import { SHELF } from './cabin-bin.ts';
import { CabinParts } from './cabin-seats.ts';
import { SERVICE_HEIGHT } from './passenger-services.ts';

const DEPTH = SHELF.back - SHELF.front, FLOOR = SHELF.floor - SHELF.hinge;
const SEAL = 0x324451, EDGE = 0x617586, LINER = 0xc3cdd1, PEARL = 0xe5eae9, ALLOY = 0x9cabb2;
export const FOOT = { depth: 0.236, h: -0.27 }, PIN = { depth: 0.010, h: -0.106 };

type Profile = [depth: number, h: number, hex: number][];

/** Sweep a closed section along the fuselage. The points run counterclockwise
 * in the depth/height plane. Mirror the winding along with the two banks. */
function mould(b: CabinParts, side: number, x: number, length: number, outline: Profile, end: number): void {
  const path = outline.map(([d, h]) => new Vector2(d, h));
  const faces = ShapeUtils.triangulateShape(path, []);
  const edges = path.map((p, i) => path[(i + 1) % path.length].clone().sub(p).normalize());
  const first = b.vertexCount;
  for (const [i, [d, h, hex]] of outline.entries()) {
    const normal = edges[i].clone().add(edges.at(i - 1)!).normalize();
    for (const sign of [-1, 1]) {
      b.vertex(x + sign * length / 2, side * d, h, 0, side * normal.y, -normal.x, rgb(hex));
    }
    const a = first + 2 * i, c = first + 2 * ((i + 1) % path.length);
    if (side > 0) b.quad(a, c, c + 1, a + 1);
    else b.quad(a, a + 1, c + 1, c);
  }
  for (const sign of [-1, 1]) {
    const start = b.vertexCount;
    for (const [d, h] of outline) b.vertex(x + sign * length / 2, side * d, h, sign, 0, 0, rgb(end));
    for (const [a, c, e] of faces) {
      if (side === sign) b.tri(start + a, start + c, start + e);
      else b.tri(start + a, start + e, start + c);
    }
  }
}

function pin(b: CabinParts, side: number, x: number, length: number, d: number, h: number, r: number, hex: number): void {
  const ring: Profile = [];
  for (let i = 0; i < 10; i++) {
    const angle = i * Math.PI / 5;
    ring.push([d + r * Math.cos(angle), h + r * Math.sin(angle), hex]);
  }
  mould(b, side, x, length, ring, hex);
}

// The released flag slides over the green witness. Raised, the outside of
// the handle faces up. There are only 10 mm between hinge and ceiling lamps.
export function releaseFlag(side: number): CabinParts {
  const b = new CabinParts();
  b.block(0, -side * 0.0076, -0.315, 0.049, 0.0008, 0.009, 0xff7440);
  return b;
}

export function lockerDoor(side: number): CabinParts {
  const b = new CabinParts(), lip = FLOOR + 0.001;
  // Rounded return at the grip, then a rolled nose above the row strip.
  // Even the raised hinge shoes stay inside the 16 mm roller clearance.
  mould(b, side, 0, 0.997, [
    [0.009,-0.001,EDGE], [0.005,-0.004,0xb8c4c9], [0,-0.029,PEARL],
    [-0.004,-0.083,0xfafaf2], [-0.005,-0.161,0xf7f8ef], [-0.002,-0.239,0xf2f3ed],
    [0.002,-0.276,PEARL], [0.003,-0.317,0xd3dce0], [0,-0.337,0xb5c3cb],
    [-0.004,-0.347,PEARL], [-0.0045,-0.353,0xfffdf5], [-0.003,-0.359,0xb4c2cd],
    [0.002,lip+0.004,ALLOY], [0.009,lip,EDGE], [0.013,lip+0.004,SEAL],
    [0.013,-0.35,ALLOY], [0.011,-0.325,LINER], [0.009,-0.156,PEARL],
    [0.012,-0.036,LINER], [0.013,-0.007,EDGE], [0.012,-0.002,EDGE],
  ], ALLOY);
  // Bezel, finger well, brushed paddle with rolled edge and safety witness.
  b.block(0, side * 0.0005, -0.287, 0.248, 0.007, 0.084, 0xa4b2b6, 0.003);
  b.block(0, -side * 0.002, -0.287, 0.23, 0.005, 0.073, 0x273845, 0.002);
  mould(b, side, 0, 0.205, [
    [-0.004,-0.254,EDGE], [-0.006,-0.257,0xeee9da], [-0.007,-0.267,0xcac6bc],
    [-0.008,-0.281,0x9a9b98], [-0.008,-0.286,0xf7f1e0], [-0.006,-0.29,0x848789],
    [-0.002,-0.288,SEAL], [-0.002,-0.254,SEAL],
  ], ALLOY);
  b.block(0, -side * 0.0055, -0.315, 0.047, 0.003, 0.008, 0x40ce9c);
  b.block(0, side * 0.012, -0.287, 0.19, 0.006, 0.061, ALLOY, 0.002);
  for (const sign of [-1, 1]) {
    b.block(sign * 0.086, side * 0.012, -0.35, 0.022, 0.007, 0.037, SEAL);
    b.block(sign * 0.469, side * 0.011, PIN.h, 0.044, 0.009, 0.043, EDGE, 0.004);
    pin(b, side, sign * 0.483, 0.022, PIN.depth, PIN.h, 0.0055, ALLOY);
    pin(b, side, sign * 0.4515, 0.077, 0, 0, 0.007, EDGE);
  }
  return b;
}

// A thin wear sheet over the honeycomb floor. The back corners get
// less light. The tops of the ribs stay exactly on the luggage plane.
function scuffPlate(b: CabinParts, side: number): void {
  const skin = SHELF.floor - SERVICE_HEIGHT;
  b.block(0, side * DEPTH / 2, FLOOR - (skin + 0.001) / 2, 0.996, DEPTH, skin - 0.001, LINER, 0.002);
  const across = [-0.5, -0.49, -0.455, -0.388, 0, 0.388, 0.455, 0.49, 0.5];
  const levels = [0.19, 0.32, 0.67, 0.92, 1, 0.92, 0.67, 0.32, 0.19];
  for (const [j, [d, light]] of [
    [0.027,0.6], [0.032,1], [0.035,0.65], [0.038,0.87],
    [0.102,0.82], [0.39,0.63], [0.55,0.43], [0.598,0.21], [DEPTH,0.15],
  ].entries()) {
    for (const [i, x] of across.entries()) {
      const edge = !i || i === across.length - 1 || !j || d === DEPTH;
      const p = b.vertex(x, side * d, FLOOR - (edge ? 0.001 : 0), 0, 0, 1, shade(rgb(LINER), light * levels[i]));
      const q = p - across.length;
      if (i && j) {
        if (side > 0) b.quad(q - 1, q, p, p - 1);
        else b.quad(q - 1, p - 1, p, q);
      }
    }
  }
}

export function lockerShelf(side: number, section = false): CabinParts {
  const b = new CabinParts();
  scuffPlate(b, side);
  b.block(0, side * 0.010, FLOOR - 0.0125, 0.998, 0.042, 0.025, 0x455b70, 0.003);
  // Liner darkens at the wall joint. Leave a clear line to the selected
  // case on a sectioned shelf, even from the end of the row.
  const top = section ? FLOOR + 0.04 : -0.172;
  mould(b, side, 0, 0.98, [
    [DEPTH-0.009,top,ALLOY], [DEPTH-0.01,top-0.006,LINER],
    [DEPTH-0.01,FLOOR+0.022,0x8d9fa9], [DEPTH-0.01,FLOOR,EDGE],
    [DEPTH,FLOOR,EDGE], [DEPTH,top,EDGE],
  ], EDGE);
  const ink = section ? 0xf6b442 : ALLOY;
  b.block(0, side * (DEPTH - 0.004), top, 1, 0.011, 0.006, ink);
  for (const sign of [-1, 1]) {
    const x = sign * 0.495;
    if (section) {
      b.block(x, side * DEPTH / 2, FLOOR + 0.039, 0.01, DEPTH, 0.078, ALLOY);
      b.block(x, side * DEPTH / 2, FLOOR + 0.078, 0.012, DEPTH, 0.006, ink);
      b.block(x, side * (DEPTH - 0.004), FLOOR / 2, 0.012, 0.014, -FLOOR, ALLOY);
      continue;
    }
    // Scalloped cheeks support the two gas springs without hiding the
    // next compartment. The upper rail connects each pivot to the frame.
    mould(b, side, x, 0.01, [
      [0.017,-0.354,EDGE], [0.017,FLOOR,SEAL], [DEPTH,FLOOR,SEAL],
      [DEPTH,-0.009,ALLOY], [0.566,-0.01,PEARL], [0.531,-0.019,PEARL],
      [0.505,-0.046,PEARL], [0.39,-0.194,PEARL], [0.348,-0.224,PEARL],
      [0.3,-0.234,PEARL], [0.112,-0.268,PEARL], [0.072,-0.291,PEARL],
    ], 0xa7b6be);
    b.block(x, side * (DEPTH + 0.004) / 2, -0.007, 0.01, DEPTH - 0.004, 0.014, ALLOY);
    pin(b, side, x, 0.01, 0, 0, 0.007, ALLOY);
    for (const [d, h] of [[FOOT.depth, FOOT.h], [0.554,-0.071]]) {
      pin(b, side, sign * 0.49, 0.022, d, h, 0.018, EDGE);
      pin(b, side, sign * 0.49, 0.024, d, h, 0.009, PEARL);
    }
  }
  return b;
}

/** The two turned barrels are one instance. Their two polished piston
 * rods are another, driven from the door end so neither stretches. */
export function gasSprings(rod: boolean): CabinParts {
  const b = new CabinParts();
  const profile = rod ? [[0,0.006,EDGE], [0.012,0.006,EDGE], [0.014,0.0035,ALLOY], [0.219,0.0035,ALLOY]]
    : [[0,0.006,SEAL], [0.22,0.006,SEAL], [0.222,0.007,ALLOY], [0.233,0.007,ALLOY], [0.236,0.006,SEAL]];
  const n = 8;
  for (const sign of [-1, 1]) for (const [i, [z, r, hex]] of profile.entries()) {
    const start = b.vertexCount;
    for (let j = 0; j < n; j++) {
      const a = j * 2 * Math.PI / n, x = Math.cos(a), h = Math.sin(a);
      const p = b.vertex(sign * 0.483 + r*x, -z, r*h, x, 0, h, shade(rgb(hex), 1 + 0.22*x));
      const q = start + (j + 1) % n;
      if (i) b.quad(p - n, q - n, q, p);
    }
  }
  return b;
}

/** Keep the wall channel and the two webs at occupied bays when cutting
 * away the ceiling. Between webs the cut exposes the outboard seats. */
export function lockerMount(side: number, gap: number): CabinParts {
  const b = new CabinParts();
  const rear = DEPTH + gap;
  const anchors: Profile = [
    [DEPTH,-0.012,LINER], [DEPTH,-0.349,EDGE], [DEPTH+gap*0.055,-0.345,ALLOY],
    [DEPTH+gap*0.18,-0.23,LINER], [DEPTH+gap*0.32,-0.154,LINER],
    [DEPTH+gap*0.53,-0.112,LINER], [rear,-0.097,ALLOY], [rear,-0.012,LINER],
  ];
  for (const sign of [-1, 1]) {
    const x = sign * 0.464;
    mould(b, side, x, 0.035, anchors, 0x8296a2);
    b.block(x, side * (DEPTH + gap / 2), -0.014, 0.07, gap, 0.021, 0xd4dcdf, 0.005);
    b.block(x, side * (DEPTH + 0.0115), -0.185, 0.072, 0.023, 0.355, ALLOY);
    for (const f of [0.105, 0.87]) pin(b, side, x, 0.038, DEPTH + gap * f, -0.061, 0.014, SEAL);
  }
  b.block(0, side * (DEPTH + 0.013), -0.036, 1, 0.026, 0.071, LINER, 0.006);
  b.block(0, side * (DEPTH + 0.011), -0.184, 1, 0.022, 0.032, EDGE);
  return b;
}

/** The upper liner comes off separately for views through the outboard
 * wall. The cheeks, stays and sill remain in their installed positions. */
export function lockerBack(side: number): CabinParts {
  const b = new CabinParts();
  mould(b, side, 0, 0.98, [
    [DEPTH-0.006,-0.01,EDGE], [DEPTH-0.009,-0.034,0xa6b6be], [DEPTH-0.009,-0.163,0x899ca6],
    [DEPTH-0.007,-0.172,EDGE], [DEPTH,-0.172,ALLOY], [DEPTH,-0.01,LINER],
  ], ALLOY);
  return b;
}

export function lockerChannel(b: CabinParts, x: number, length: number, bound: number, side: number, gap: number): void {
  const w = Math.min(gap, 0.112);
  b.block(x, bound - side * w / 2, 2.01, length, w, 0.115, ALLOY, 0.012);
  b.block(x, bound - side * w, 2.006, length, 0.005, 0.038, SEAL);
  b.block(x, bound - side * w, 1.965, length, 0.009, 0.015, PEARL);
}

/** Rounded inboard band and a shadow line above the under-shelf lamp. */
export function lockerLining(b: CabinParts, x: number, length: number, outside: number, side: number, gap: number): void {
  const d = outside * side;
  mould(b, side, x, length, [
    [d,2.074,0xaabac2], [d,2.025,LINER], [d,1.887,0x8799a4], [d,1.69,SEAL],
    [d+gap*0.06,1.69,EDGE], [d+gap*0.14,1.703,LINER], [d+gap*0.88,1.703,PEARL],
    [d+gap,1.687,ALLOY], [d+gap,2.074,LINER],
  ], LINER);
  b.block(x, outside + side * gap / 2, 1.692, length, gap * 0.77, 0.021, 0xfff3d1, 0.007);
}
