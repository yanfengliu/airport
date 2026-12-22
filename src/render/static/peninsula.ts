// A draped street plan for views beyond the last simulated city block. The streets
// follow Census centre lines. Roof colours, lot sizes and street lamps are illustrative.
import * as THREE from 'three';
import { streets } from './peninsula-streets.ts';

const SIZE = 3072;
const SIDE = 19200;
const PITCH = SIDE / SIZE;
const WEST = -12000, SOUTH = -9600;

/** Interleaved surface tone and lamplight. Generated once when baking the terrain.
 * The two passes put streets over the lots even where two or more meet. */
export function peninsulaPixels(): Uint8Array {
  const bytes = Uint8Array.from(atob(streets), ch => ch.charCodeAt(0));
  const points = new DataView(bytes.buffer);
  const out = new Uint8Array(SIZE * SIZE * 2);
  const next = (i: number) => points.getInt16(2 * i, true);
  for (const road of [false, true]) {
    let k = 0;
    while (k * 2 < bytes.length) {
      const width = next(k++), count = next(k++);
      let x = next(k++) - WEST, y = next(k++) - SOUTH;
      let chain = k % 190;
      const developed = width === 8 || width === 12;
      const half = width / 2;
      const reach = road ? half + 3 : 42;
      for (let j = 1; j < count; j++) {
        const ex = next(k++) - WEST, ey = next(k++) - SOUTH;
        const len = Math.hypot(ex - x, ey - y);
        if (!len) continue;
        const u = (ex - x) / len, v = (ey - y) / len;
        const i0 = Math.max(0, Math.floor((Math.min(x, ex) - reach) / PITCH));
        const i1 = Math.min(SIZE - 1, Math.floor((Math.max(x, ex) + reach) / PITCH));
        const j0 = Math.max(0, Math.floor((Math.min(y, ey) - reach) / PITCH));
        const j1 = Math.min(SIZE - 1, Math.floor((Math.max(y, ey) + reach) / PITCH));
        if (road || developed) for (let row = j0; row <= j1; row++) {
          const dy = (row + 0.5) * PITCH - y;
          for (let col = i0; col <= i1; col++) {
            const dx = (col + 0.5) * PITCH - x;
            const s = u * dx + v * dy;
            const t = u * dy - v * dx;
            const d = Math.abs(t);
            if (d > reach || s < -half || s > len + half) continue;
            const index = (row * SIZE + col) * 2;
            const along = s + chain;
            if (road) {
              const lane = d < half;
              out[index] = lane ? 82 : 150;
              const post = Math.abs(along % 43 - 21.5) < 3.5 && t >= 0;
              out[index + 1] = Math.max(out[index + 1], post ? 245 : width > 10 ? 33 : 14);
            } else {
              const lot = Math.floor(along / 17);
              const hash = Math.imul(0x9e3779b9, (t < 0 ? -k : k) + lot * 97) >>> 0;
              const setback = 10 + (hash & 3);
              const roof = along - lot * 17 < 12 && d > setback && d < setback + 16 && (hash & 7) !== 0;
              const tone = roof ? 114 + ((hash >>> 16) % 83) : 59 + ((hash >>> 11) % 56);
              if (!out[index] || roof) out[index] = tone;
              if (roof && (hash >>> 28) < 4) out[index + 1] = (hash >>> 21) % 80;
            }
          }
        }
        chain += len;
        x = ex;
        y = ey;
      }
    }
  }
  return out;
}

/** Use the same world-space sampling on the flat map, its cover and the USGS slopes.
 * Mipmaps blend individual lots back into the town at long distance. */
export function peninsulaMaterial(pixels: Uint8Array, noise: THREE.Texture) {
  const towns = new THREE.DataTexture(pixels, SIZE, SIZE, THREE.RGFormat);
  towns.generateMipmaps = true;
  towns.minFilter = THREE.LinearMipmapLinearFilter;
  towns.magFilter = THREE.LinearFilter;
  towns.anisotropy = 4;
  towns.needsUpdate = true;
  const night = { value: 0 };
  function apply<T extends THREE.Material>(material: T): T {
    material.onBeforeCompile = shader => {
      shader.uniforms.townPlan = { value: towns };
      shader.uniforms.landNoise = { value: noise };
      shader.uniforms.townLight = night;
      shader.vertexShader = 'varying vec2 landPoint;\n' + shader.vertexShader.replace('#include <begin_vertex>', `
        #include <begin_vertex>
        landPoint = vec2(position.x, -position.z);
      `);
      shader.fragmentShader = `
        varying vec2 landPoint;
        uniform sampler2D townPlan;
        uniform sampler2D landNoise;
        uniform float townLight;
      ` + shader.fragmentShader.replace('#include <color_fragment>', `
        #include <color_fragment>
        vec2 p = landPoint;
        vec2 q = mat2(0.882, -0.471, 0.471, 0.882) * p;
        float large = texture2D(landNoise, p / 2300.).a - 0.5;
        float mid = texture2D(landNoise, q / 630.).a - 0.5;
        float tufts = texture2D(landNoise, p / 93.).a - 0.5;
        float grain = texture2D(landNoise, q / 14.).a - 0.5;
        float patches = large * 0.72 + mid * 0.58 + tufts * 0.46;
        float grass = smoothstep(0.01, 0.065, diffuseColor.g - diffuseColor.b);
        float mowing = 0.018 * sin(q.y * 0.52) * (1.0 - smoothstep(2., 12., fwidth(q.y)));
        diffuseColor.rgb *= max(0.12, 0.91 + patches + 0.24 * grain + mowing * grass);
        diffuseColor.rb *= 1.0 + grass * vec2(0.55, -0.28) * (large - mid);

        // Leave the OSM airport and streets intact. Feather the backdrop into the
        // last blocks, with the same edge on all surfaces at the foot of the hills.
        vec2 uv = (p - vec2(${WEST}., ${SOUTH}.)) / ${SIDE}.;
        vec2 plan = texture2D(townPlan, uv).rg;
        float edge = min(min(uv.x, uv.y), min(1. - uv.x, 1. - uv.y));
        float outside = max(max(-p.x - 3040., p.x - 2050.), max(-p.y - 2150., p.y - 2830.));
        float weight = smoothstep(0., 460., outside + 210. * mid) * smoothstep(0., 0.075, edge);
        float coverage = smoothstep(0.04, 0.26, plan.r) * weight;
        vec3 roof = vec3(0.90 + tufts, 0.79 + 0.31 * mid, 0.69 - 0.28 * tufts) * plan.r * plan.r;
        vec3 garden = vec3(0.069, 0.15, 0.05) * (0.85 + patches + 0.42 * grain);
        vec3 block = mix(garden, roof, smoothstep(0.35, 0.57, plan.r));
        block = mix(vec3(0.085, 0.091, 0.10), block, smoothstep(0.002, 0.023, abs(plan.r - 82. / 255.)));
        diffuseColor.rgb = mix(diffuseColor.rgb, block, coverage);
        totalEmissiveRadiance += vec3(1., 0.64, 0.29) * (plan.g * plan.g * 0.40 + 0.04 * plan.g) * townLight * weight;
      `);
    };
    return material;
  }
  return { apply, night };
}
