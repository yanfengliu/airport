// The seat cover is developed around the bolster, in metres. Contact coordinates
// (0.45 m pan, 0.10 rad recline) belong to the passenger and restraint rigs.
// Construction reference: https://thepointsguy.com/airline/reviews/hawaiian-airlines-a321neo-economy

import * as THREE from 'three';
import { rgb, shade, type RGB } from '../builder.ts';
import type { CabinParts } from './cabin-seats.ts';

export const backAt = (h: number): number => -0.115 - Math.tan(0.10) * (h - 0.45);
export type Sample = [x: number, y: number, h: number, colour: RGB, u?: number, v?: number];
export const finish = { back: 1, seat: 2, head: 3, shell: 4, pocket: 5, hardware: 6 } as const;

/** Sew successive contours with a single shared vertex at each crossing. Use unit
 * tangents on both sides of a bevel so its short radius survives a long flat span.
 * UVs are metres. Separate each finish by four metres of V, decoded in the vertex
 * shader. The rest of the cabin uses the builder's ordinary, zero UVs. */
export function form(b: CabinParts, tag: number, rows: Sample[][], closed = true): void {
  const n = rows[0].length, last = rows.length - 1;
  const p = rows.map(row => row.map(([x, y, h]) => new THREE.Vector3(x, y, h)));
  const tangent = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3): THREE.Vector3 =>
    c.clone().sub(b).normalize().add(b.clone().sub(a).normalize());
  const vertices = rows.map((row, j) => row.map(([x, y, h, colour, u = y, v = h], i) => {
    const before = closed ? (i + n - 1) % n : Math.max(0, i - 1);
    const after = closed ? (i + 1) % n : Math.min(n - 1, i + 1);
    const across = tangent(p[j][before], p[j][i], p[j][after]);
    const along = tangent(p[Math.max(0, j - 1)][i], p[j][i], p[Math.min(last, j + 1)][i]);
    const normal = across.cross(along).normalize();
    return b.vertex(x, y, h, normal.x, normal.y, normal.z, colour, u, tag * 4 + v);
  }));
  for (let j = 0; j < last; j++) for (let i = 0; i < (closed ? n : n - 1); i++) {
    const k = (i + 1) % n;
    b.tri(vertices[j][i], vertices[j][k], vertices[j + 1][k]);
    b.tri(vertices[j][i], vertices[j + 1][k], vertices[j + 1][i]);
  }
  if (!closed) return;
  // A fresh edge for the planes on the two ends of the part.
  for (const j of [0, last]) {
    const centre = p[j].reduce((sum, point) => sum.add(point), new THREE.Vector3()).divideScalar(n);
    const normal = new THREE.Vector3();
    for (let i = 0; i < n; i++) normal.add(p[j][i].clone().sub(centre).cross(p[j][(i + 1) % n].clone().sub(centre)));
    normal.normalize().multiplyScalar(j === 0 ? -1 : 1);
    const end = rows[j].map(([x, y, h, c, u = y, v = h], i) => {
      // Soft edges turn over into the bearing face. Metal retains its sharp rim.
      const smooth = j && (tag === finish.head || tag === finish.back);
      const n = smooth ? normal.clone().lerp(p[j][i].clone().sub(centre).normalize(), 0.31).normalize() : normal;
      return b.vertex(x, y, h, n.x, n.y, n.z, c, u, tag * 4 + v);
    });
    const centreId = b.vertex(centre.x, centre.y, centre.z, normal.x, normal.y, normal.z, rows[j][0][3],
      rows[j].reduce((sum, [, y, , , u = y]) => sum + u, 0) / n,
      tag * 4 + rows[j].reduce((sum, [, , h, , , v = h]) => sum + v, 0) / n);
    for (let i = 0; i < n; i++) {
      const k = (i + 1) % n;
      b.tri(centreId, end[j ? i : k], end[j ? k : i]);
    }
  }
}

/** Rounded rectangle in the two transverse coordinates of a part, anticlockwise. */
export function outline(w: number, h: number, r: number, segments = 2): [number, number][] {
  const points: [number, number][] = [];
  for (let i = 0; i < 4; i++) {
    const x = (i === 0 || i === 3 ? 1 : -1) * (w / 2 - r);
    const y = (i < 2 ? 1 : -1) * (h / 2 - r);
    for (let k = 0; k <= segments; k++) {
      const t = (i + k / segments) * Math.PI / 2;
      points.push([x + r * Math.cos(t), y + r * Math.sin(t)]);
    }
  }
  return points;
}

export function upholstery(b: CabinParts, width: number, plus: boolean): void {
  const cloth = rgb(plus ? 0x3b507d : 0x345675);
  const wing = rgb(plus ? 0x406389 : 0x345e78);
  const pad = rgb(plus ? 0x62504b : 0x534e50);
  const seam = rgb(plus ? 0x98735e : 0x756a64);
  const half = width / 2;

  // Pan and rolled cushion nose. Keep the level bearing surface exactly at hip height.
  b.block(0.067, 0, 0.354, 0.425, width - 0.006, 0.048, 0x38444e);
  form(b, finish.seat, [
    [0.368, 0.029, 0.56], [0.382, 0.008, 0.72], [0.413, 0, 0.94],
    [0.439, 0.009, 1], [0.45, 0.031, 1],
  ].map(([h, inset, light]) => outline(0.46 - 2 * inset, width - 2 * inset, 0.044, 2).map(([dx, y]): Sample => {
    const arc = 0.45 - h + inset - 0.031;
    const u = y + arc * (y / (half - inset)) ** 5;
    const v = dx + 0.25 + arc * (dx / (0.23 - inset)) ** 5;
    return [0.075 + dx, y, h, shade(cloth, light), u, v];
  })));

  // From the spine out to the raised wing, round the side into the rear casing.
  // The welt bows away from the lumbar region towards the top of the shoulder.
  const profile = [
    [0, 0.017], [0.29, 0.016], [0.53, 0.012], [0.65, 0.009], [0.76, 0.027],
    [0.855, 0.034], [0.944, 0.02], [0.992, -0.004], [1, -0.03],
    [0.974, -0.053], [0.91, -0.065],
  ];
  const rings: Sample[][] = [];
  for (const [base, size, roll, relief] of [
    [0.403, 0.9, 0, 0.62], [0.464, 0.984, 0, 0.95], [0.601, 1, 0, 1],
    [0.762, 1, 0.04, 1], [0.901, 0.995, 0.15, 0.97], [1.055, 0.99, 0.34, 0.84],
    [1.203, 0.977, 0.76, 0.81], [1.268, 0.944, 1, 0.79], [1.3, 0.902, 1, 0.58],
    [1.315, 0.822, 1, 0.39],
  ]) {
    const ring: Sample[] = [];
    for (const sign of [1, -1]) {
      let distance = 0;
      const section: Sample[] = [];
      for (const [u, x] of profile) {
        const y = sign * u * size * half;
        const h = base - roll * (0.021 * u * u + 0.013 * u ** 8);
        const end = base === 0.403 || base === 1.315;
        const contour = end && u < 0.9 ? 0.03 - 0.012 * u * u : x;
        const depth = -0.065 + relief * (contour + 0.065);
        const last = section.at(-1);
        if (last) distance += Math.hypot(y - last[1], backAt(h) + depth - last[0]);
        const light = (0.71 + 0.29 * Math.min(1, (base - 0.403) / 0.24)) * (u === 0.65 ? 0.78 : 1);
        // Continue the warp over the crown instead of pinching it into a line
        // where the last contour turns over to meet the rear shroud.
        const v = base + Math.max(0, (base - 1.25) / 0.065) * (-0.007 - depth);
        section.push([backAt(h) + depth, y, h, shade(u > 0.65 ? wing : cloth, light), sign * distance, v]);
      }
      if (sign < 0) {
        // Carry the crest smoothly over the rear. Use the developed distance
        // along the cover so the weave does not break over the shoulder.
        for (const across of [0.47, 0, -0.47]) {
          const h = base - roll * (0.007 + 0.021 * across ** 2);
          ring.push([backAt(h) - 0.065, across * size * half, h, cloth, across * distance / 0.91, base + 0.052 * roll]);
        }
      }
      ring.push(...(sign > 0 ? section : section.slice(1).reverse()));
    }
    rings.push(ring);
  }
  form(b, finish.back, rings);

  // A shallow concave head pad with turned edges and a separate line of piping.
  const layers: Sample[][] = [];
  for (const [f, d, light] of [[0.89, -0.011, 0.4], [1, 0.016, 0.66], [1, 0.043, 0.86],
    [0.986, 0.049, 1], [0.965, 0.052, 1], [0.899, 0.062, 1]]) {
    const layer: Sample[] = [];
    const loop = outline(width * 0.808 * f, 0.193 * f, 0.063 * f, 4);
    loop.splice(5, 0, [0.057 * f, 0.101 * f], [0, 0.102 * f], [-0.057 * f, 0.101 * f]);
    loop.splice(18, 0, [0, -0.095 * f]);
    for (const [y, dy] of loop) {
      const u = y / (0.41 * width);
      const h = 1.189 + dy - (0.013 + 0.01 * dy / 0.096) * u * u;
      layer.push([backAt(h) + d + 0.023 * u * u, y, h, d === 0.049 ? seam : shade(pad, light)]);
    }
    layers.push(layer);
  }
  form(b, finish.head, layers);
}

// A filtered twill, with a coarser diagonal repeat on the side bolsters.
// Each frequency fades independently as the camera moves down the aisle.
const fabric = `
varying vec4 vCover;
varying vec3 vChair;
varying vec3 vSeatAcross;
varying vec3 vSeatUp;
float seatLine(float d, float halfWidth) {
  float w = max(0.00001, fwidth(d));
  return (1. - smoothstep(max(0., halfWidth - w*.5), halfWidth + w*.5, abs(d))) * min(1., 2.*halfWidth/w);
}
float seatWave(float t) {
  return cos(6.2831853*t) * (1. - smoothstep(.29,.69,fwidth(t)));
}
float seatStitch(float distanceToSeam, float along) {
  float shadow = seatLine(distanceToSeam, .0011);
  float thread = seatLine(distanceToSeam - .0031, .0007);
  float dash = .48 + .52 * seatWave(along/.0051);
  return 1. - .29 * shadow - .12 * seatLine(distanceToSeam,.0034) + thread * (.17 + .8*dash);
}
float seatFold(float d) {
  return clamp(d * 350., -1., 1.) * (1. - smoothstep(.002,.012,abs(d)))
    * (1. - smoothstep(.004,.012,fwidth(d)));
}
`;

const surface = `
{
  vec2 uvSeat = vCover.xy;
  float kind = vCover.z;
  float side = abs(vChair.z);
  float hSeat = vChair.y;
  if (kind > .5 && kind < 2.5) {
    bool backrest = kind < 1.5;
    vec2 q = vec2(uvSeat.x + uvSeat.y, uvSeat.x - uvSeat.y) + vCover.w * .006;
    float selvedge = smoothstep(.128, .195, side);
    float warp = seatWave(q.x / .0073);
    float weft = seatWave(q.y / .0073);
    float yarn = seatWave(uvSeat.x / .0022) + seatWave(uvSeat.y / .0021);
    float jacquard = 1. + (.117 + .029 * selvedge) * (warp + weft) - .096 * warp * weft + .095 * yarn;
    float thread = 1.;
    if (backrest) {
      float rise = clamp((hSeat - .59)/.52, 0., 1.);
      float turn = side - (.091 + rise*rise*.089);
      float u = side * 7.;
      float lower = hSeat - .834 - .029*u*u;
      float upper = hSeat - .922 - .028*u*u;
      float arc = hSeat - .996 + .036*u*u;
      float pattern = abs(lower) < abs(upper) ? lower : upper;
      if (abs(arc) < abs(pattern)) pattern = arc;
      float edge = max(turn, .562 - hSeat + .017*u*u);
      float front = smoothstep(-.046, -.006, vChair.x + .115 + .10033467*(hSeat - .45));
      float welt = seatStitch(edge, hSeat + side);
      float quilting = seatStitch(pattern, uvSeat.x);
      thread = mix(1., welt * mix(quilting, 1., smoothstep(-.001,.002,edge)), front);
      float seam = seatFold(edge);
      float crossSeam = seatFold(pattern) * (1. - smoothstep(-.005,.002,edge));
      vec3 depression = vSeatAcross * sign(vChair.z) * seam + vSeatUp * crossSeam;
      normal = normalize(normal - .34 * front * depression);
      thread *= 1. - .47 * front * smoothstep(1.044,1.106,hSeat) * (1.-smoothstep(.157,.191,side));
    } else {
      thread = seatStitch(side - .147, uvSeat.y);
    }
    float sheen = 1. - clamp(dot(normal, normalize(vViewPosition)), 0., 1.);
    diffuseColor.rgb *= jacquard * thread * (.965 + .07*vCover.w + .26 * sheen*sheen);
    roughnessFactor = .94;
  } else if (abs(kind - ${finish.head}.) < .5) {
    float panel = side - .082 - .024 * smoothstep(1.1,1.279,hSeat);
    float face = abs(dot(normal, cross(vSeatAcross, vSeatUp)));
    float grain = seatWave(uvSeat.x/.0019 + uvSeat.y/.0023) * seatWave(uvSeat.y/.0021) * smoothstep(.35,.82,face);
    diffuseColor.rgb *= seatStitch(panel, hSeat) * (1. + .058*grain);
    vec3 relief = vSeatAcross * sign(vChair.z) * (.25*seatFold(panel) - .82*panel);
    normal = normalize(normal - relief + vSeatUp * (hSeat - 1.189) * 2.5);
    diffuseColor.rgb *= .92 + .08*vCover.w + .12 * smoothstep(1.104,1.265,hSeat);
    roughnessFactor = .52 + .08 * grain;
  } else if (abs(kind - ${finish.shell}.) < .5) {
    roughnessFactor = .47;
    if (hSeat > 1.14 && vChair.x < -.263 && diffuseColor.r < .19) {
      diffuseColor.rgb *= 1. - .73 * smoothstep(1.146,1.229,hSeat);
    }
  } else if (abs(kind - ${finish.pocket}.) < .5) {
    float seam = max(side - .128, hSeat - .57);
    float net = seatWave((uvSeat.x+uvSeat.y)/.0049) * seatWave((uvSeat.x-uvSeat.y)/.0049);
    diffuseColor.rgb *= mix(.35 + .18*net, 1., smoothstep(-.001, .001, seam)) * seatStitch(seam, side+hSeat);
  } else if (abs(kind - ${finish.hardware}.) < .5) {
    roughnessFactor = .3;
    metalnessFactor = .52;
  }
}
`;

const covers = new WeakMap<THREE.MeshStandardMaterial, THREE.MeshStandardMaterial>();

/** Keep the room's lighting hooks and uniforms. The cover has the same lifetime
 * as its source, even when several rows or decks share that source. */
export function seatCover(room: THREE.Material): THREE.Material {
  if (!(room instanceof THREE.MeshStandardMaterial)) return room;
  const known = covers.get(room);
  if (known) return known;
  const cover = room.clone();
  const light = room.onBeforeCompile;
  const key = room.customProgramCacheKey();
  cover.customProgramCacheKey = () => key + '-seat-cover';
  cover.onBeforeCompile = (shader, renderer) => {
    light.call(room, shader, renderer);
    shader.vertexShader = 'varying vec4 vCover; varying vec3 vChair, vSeatAcross, vSeatUp;\n' + shader.vertexShader.replace('#include <begin_vertex>', `
      #include <begin_vertex>
      float finishId = floor((uv.y + 0.5) * 0.25);
      float bolt = .5;
      #ifdef USE_INSTANCING
        bolt = fract(dot(instanceMatrix[3].xz, vec2(1.83, .73)));
      #endif
      vCover = vec4(uv.x, uv.y - 4. * finishId, finishId, bolt);
      vChair = position;
      vSeatAcross = normalize(normalMatrix * vec3(0.,0.,-1.));
      vSeatUp = normalize(normalMatrix * vec3(0.,1.,0.));
    `);
    shader.fragmentShader = fabric + shader.fragmentShader.replace('#include <normal_fragment_maps>',
      '#include <normal_fragment_maps>\n' + surface);
  };
  const dispose = () => {
    room.removeEventListener('dispose', dispose);
    covers.delete(room);
    cover.dispose();
  };
  room.addEventListener('dispose', dispose);
  covers.set(room, cover);
  return cover;
}
