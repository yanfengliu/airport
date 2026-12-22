// The shore is the mapped waterline. Only that line, never the artificial edges
// closing the polygon far inland, contributes a bank or a band of shallow water.
import * as THREE from 'three';
import type { PolygonData } from '../../shared/layout.ts';
import { mitredNormal } from '../../shared/strip.ts';
import type { Wind } from '../../sim/weather.ts';
import { MeshBuilder, mix, rgb } from '../builder.ts';
import { ofTheGround } from './common.ts';

const SIZE = 1536;
const PITCH = 6;
const REACH = 340;

/** Distance out from the mapped shore, in a square centred on the airfield.
 * Square root encoding leaves extra levels for the fringe at the waterline. */
export function coastalDepth(patches: PolygonData[]): Uint8Array {
  const data = new Uint8Array(SIZE * SIZE).fill(255);
  for (const { outer } of patches) {
    for (let i = 4; i < outer.length - 6; i += 2) {
      const x = outer[i - 2], y = outer[i - 1], ex = outer[i], ey = outer[i + 1];
      const dx = ex - x, dy = ey - y;
      const scale = 1 / (dx * dx + dy * dy || 1);
      const from = (v: number) => Math.max(0, Math.floor((v - REACH) / PITCH + SIZE / 2));
      const to = (v: number) => Math.min(SIZE - 1, Math.ceil((v + REACH) / PITCH + SIZE / 2));
      const a = from(Math.min(x, ex)), b = to(Math.max(x, ex));
      const c = from(Math.min(y, ey)), d = to(Math.max(y, ey));
      for (let j = c; j <= d; j++) {
        const py = (j + 0.5 - SIZE / 2) * PITCH - y;
        for (let k = a; k <= b; k++) {
          const px = (k + 0.5 - SIZE / 2) * PITCH - x;
          const t = Math.max(0, Math.min(1, (px * dx + py * dy) * scale));
          const ox = px - t * dx, oy = py - t * dy;
          const sq = ox * ox + oy * oy;
          if (sq < REACH * REACH) {
            const at = j * SIZE + k;
            const value = Math.round(255 * Math.sqrt(Math.sqrt(sq) / REACH));
            if (value < data[at]) data[at] = value;
          }
        }
      }
    }
  }
  return data;
}

/** Graded rock armour around the runway embankment. The polygon is wound
 * counter-clockwise. Its seaward normal points to the right of each segment. */
export function riprap(edges: MeshBuilder, patch: PolygonData, level: number): void {
  const line = patch.outer.slice(2, -6);
  const top = rgb(0xada899), bottom = rgb(0x534e48);
  let previous = -1;
  for (let i = 2; i < line.length; i += 2) {
    const x = line[i - 2], y = line[i - 1], dx = line[i] - x, dy = line[i + 1] - y;
    if (x < -1750 || x > 2050 || y < -1650 || y > 2000) {
      previous = -1;
      continue;
    }
    const [ax, ay] = mitredNormal(line, 2, i / 2 - 1);
    const [bx, by] = mitredNormal(line, 2, i / 2);
    const steps = Math.max(1, Math.ceil(Math.hypot(dx, dy) / 2.9));
    for (let j = previous < 0 ? 0 : 1; j <= steps; j++) {
      const t = j / steps;
      const u = -ax + (ax - bx) * t, v = -ay + (ay - by) * t;
      const k = edges.vertexCount;
      for (let row = 0; row < 4; row++) {
        const n = Math.imul((k + row) ^ (k >>> 3), 0x9e3779b9) >>> 0;
        const r = ((n >>> 8) % 1000) / 1000;
        const w = row === 0 ? 0 : 1.45 * row + 0.75 * r;
        const h = row === 0 ? 0.16 : row === 3 ? level - 0.26 - 0.22 * r : level * row / 2.45 + 0.38 * r;
        const tone = mix(top, bottom, row * 0.17 + r * 0.43);
        edges.vertex(x + t * dx + u * w, y + t * dy + v * w, h, 0.46 * u, 0.46 * v, 0.89, tone);
      }
      if (previous >= 0) for (let m = 0; m < 3; m++) {
        edges.quad(previous + m, previous + m + 1, k + m + 1, k + m);
      }
      previous = k;
    }
  }
}

/** Several short wave trains with different headings and periods break up
 * repetition. The normal field stays in map coordinates through camera moves. */
export function bayWater(ripples: THREE.DataTexture, depth: Uint8Array, level: number) {
  const shore = new THREE.DataTexture(depth, SIZE, SIZE, THREE.RedFormat);
  shore.generateMipmaps = true;
  shore.minFilter = THREE.LinearMipmapLinearFilter;
  shore.magFilter = THREE.LinearFilter;
  shore.needsUpdate = true;
  const phase = new THREE.Vector4();
  const wind = new THREE.Vector3(1, 0, 1);
  const material = ofTheGround(new THREE.MeshStandardMaterial({
    color: 0x3c7679, roughness: 0.26, metalness: 0.025, normalMap: ripples,
    envMapIntensity: 1.85, polygonOffset: true, polygonOffsetFactor: 2, polygonOffsetUnits: 8,
  }));
  material.onBeforeCompile = shader => {
    shader.uniforms.shore = { value: shore };
    shader.uniforms.phase = { value: phase };
    shader.uniforms.waterWind = { value: wind };
    shader.vertexShader = 'varying vec2 bayPoint;\n' + shader.vertexShader.replace('#include <begin_vertex>', `
      #include <begin_vertex>
      bayPoint = position.xy;
    `);
    shader.fragmentShader = `
      varying vec2 bayPoint;
      uniform sampler2D shore;
      uniform vec4 phase;
      uniform vec3 waterWind;
    ` + shader.fragmentShader.replace('#include <color_fragment>', `
      #include <color_fragment>
      vec2 p = bayPoint;
      vec2 q = mat2(0.835, 0.55, -0.55, 0.835) * p;
      float dist = texture2D(shore, p / ${PITCH * SIZE}. + 0.5).r;
      dist = dist * dist * ${REACH}.;
      float sweep = texture2D(normalMap, q / vec2(6200., 3750.)).a;
      float channels = texture2D(normalMap, p / 1700. + vec2(sweep * 0.18)).a;
      float sediment = texture2D(normalMap, q / 465.).a;
      float silt = clamp(0.65 * sweep + 0.35 * channels + 0.14 * sediment - 0.08, 0., 1.);
      float shoal = 1. - smoothstep(0., 70. + 160. * channels, dist);
      vec3 deep = mix(vec3(0.027, 0.092, 0.139), vec3(0.089, 0.20, 0.194), silt);
      diffuseColor.rgb = mix(deep, vec3(0.20, 0.272, 0.219), shoal * (0.14 + 0.62 * sediment));
      float wash = texture2D(normalMap, q / 37. + phase.xz).a;
      diffuseColor.rgb += (1. - smoothstep(3., 9. + 6. * wash, dist)) * smoothstep(0.37, 0.86, wash) * 0.26;
    `).replace('#include <normal_fragment_maps>', `
      vec2 a = texture2D(normalMap, p / vec2(152., 238.) - phase.xy).rg - 0.5;
      vec2 b = texture2D(normalMap, q / vec2(54., 82.) - phase.zw).rg - 0.5;
      vec2 c = texture2D(normalMap, p.yx / vec2(11., 15.) + phase.wy).gr - 0.5;
      vec2 slope = 0.31 * a + 0.39 * b + 0.28 * c;
      slope += 0.36 * waterWind.xy * dot(slope, waterWind.xy);
      normal = normalize(tbn * vec3(slope * waterWind.z, 1.0));
    `);
  };
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(90_000, 90_000), material);
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.y = level;
  mesh.receiveShadow = true;
  mesh.name = 'bay';
  return {
    mesh,
    animate(seconds: number, breeze: Wind): void {
      // Reduce offsets on the CPU so evening ripples retain sub-texel precision.
      phase.set((seconds / 101) % 1, (seconds / 357) % 1, (seconds / 57) % 1, (seconds / 159) % 1);
      wind.set(Math.cos(breeze.direction), Math.sin(breeze.direction), Math.min(1.35, 0.38 + 0.038 * breeze.knots));
      material.roughness = 0.19 + wind.z * 0.07;
    },
  };
}
