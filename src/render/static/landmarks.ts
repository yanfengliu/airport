// The tower's map point is under the cab. In its own frame +z is toward the domestic
// garage, parallel to the T1/T2 connector normal (27.7 m west, 14.1 m north on the map).

import * as THREE from 'three';
import { glowingMaterial, type Models } from '../models/library.ts';

const CAB_GLOW = 0x9fd0c8;
const SHAFT_Z = 5.7;
const WALL = Math.atan2(-27.7, -14.1);

/** One draw for the whole tower. The world fades this material's emissiveIntensity
 * with the other exterior lights. The translucent glass, dark control room and aircraft
 * obstruction lights each need their own colour and relative luminance. */
function towerMaterial(parts: readonly string[]): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({
    vertexColors: true, flatShading: true, roughness: 0.57, metalness: 0.11,
    envMapIntensity: 1.35, emissive: 0xffffff, emissiveIntensity: 0,
  });
  const is = (name: string): string => `abs(vTowerSlot - ${parts.indexOf(name)}.) < 0.5`;
  const varyings = `
    varying float vTowerSlot;
    varying vec3 vTowerPoint;
    varying vec3 vTowerNormal;
    varying vec3 vTowerEye;
  `;
  material.onBeforeCompile = shader => {
    shader.vertexShader = 'attribute float slot;\n' + varyings + shader.vertexShader.replace('#include <begin_vertex>', `
      #include <begin_vertex>
      vTowerSlot = slot;
      vTowerPoint = position;
      // Smooth the spun shell only. Leave the inclined cab windows and folded edges flat.
      vec2 radial = position.xz - vec2(0., ${SHAFT_Z});
      vTowerNormal = normalMatrix * vec3(radial.x, -length(radial) * 0.01152 * (position.y - 26.3), radial.y);
      // Rigid model-to-view, so a transposed rotation puts the eye in tower coordinates.
      vTowerEye = -modelViewMatrix[3].xyz * mat3(modelViewMatrix);
    `);
    shader.fragmentShader = varyings + `
      // Signed distance in panels. Thin joints soften with distance, then disappear
      // before the repeating pattern can alias into large bands across the facade.
      float towerJoint(float panel, float halfWidth) {
        float px = max(0.0001, fwidth(panel));
        float d = abs(fract(panel + 0.5) - 0.5);
        float line = 1. - smoothstep(max(0., halfWidth - 0.5 * px), halfWidth + 0.5 * px, d);
        return line * min(1., 2. * halfWidth / px) * (1. - smoothstep(0.44, 0.95, px));
      }
      // A bank of consoles is set back inside the inclined glazing. Intersect the
      // viewing ray with its radius to give the screens parallax through the glass.
      vec3 cabLight(vec3 p) {
        vec3 ray = normalize(p - vTowerEye);
        float a = max(0.0001, dot(ray.xz, ray.xz));
        float b = dot(p.xz, ray.xz);
        float disc = b * b - a * (dot(p.xz, p.xz) - 4.26 * 4.26);
        float t = (-b - sqrt(max(0., disc))) / a;
        vec3 consolePoint = p + t * ray;
        float bay = atan(consolePoint.x, consolePoint.z) * 3.8197186;
        float beam = 1. - smoothstep(0.16, 0.23, abs(consolePoint.y - 62.22));
        float display = beam * (1. - towerJoint(bay, 0.12)) * smoothstep(0., 0.2, disc);
        return vec3(0.014, 0.042, 0.056) + display * vec3(0.15, 0.45, 0.53);
      }
    ` + shader.fragmentShader.replace('#include <normal_fragment_maps>', `
      #include <normal_fragment_maps>
      vec3 towerGlow = vec3(0.);
      vec3 p = vTowerPoint;
      float rise = p.y - 26.3;
      float course = (p.y - 14.45) * 17. / 44.8056;
      if (${is('silver')} || ${is('louvers')}) {
        // Same 72 spiralling joints and 17 full courses as the model. Place the
        // angular discontinuity inside the slot to keep the rear elevation seamless.
        float theta = atan(-p.x, ${SHAFT_Z} - p.z) + PI;
        float panel = (theta - 0.024 * (p.y - 37.)) * 72. / (2. * PI);
        float joint = max(towerJoint(panel, 0.013), towerJoint(course, 0.005));
        float satin = 0.985 + 0.015 * sin(2.41 * floor(panel) + 3.7 * floor(course));
        diffuseColor.rgb *= satin * (1. - 0.71 * joint);
        if (${is('louvers')}) {
          diffuseColor.rgb *= 0.74 + 1.2 * towerJoint(course * 23., 0.24);
          roughnessFactor = 0.62;
        } else {
          normal = normalize(mix(normal, normalize(vTowerNormal), 0.88));
          roughnessFactor = 0.39 + 0.12 * joint;
          metalnessFactor = 0.27;
        }
      } else if (${is('returns')}) {
        float depth = p.z - ${SHAFT_Z} - 3.72 - 0.0015 * rise * rise;
        diffuseColor.rgb *= 1. - 0.49 * max(towerJoint(course * 2., 0.009), towerJoint(depth * 0.72, 0.007));
        towerGlow = vec3(0.008, 0.065, 0.14) * exp(-1.45 * max(depth, 0.));
      } else if (${is('rim')}) {
        float panel = atan(p.x, p.z) * 48. / (2. * PI);
        diffuseColor.rgb *= 1. - 0.56 * towerJoint(panel, 0.009);
        roughnessFactor = 0.38;
        metalnessFactor = 0.24;
      } else if (${is('waterfall')}) {
        float edge = abs(p.x) / (0.3 * (4.92 + 0.00576 * rise * rise));
        float centre = 1. - smoothstep(0.03, 0.97, edge);
        float wash = 0.95 + 0.05 * cos(course * 1.61);
        diffuseColor.rgb *= (0.77 + 0.23 * centre) * wash;
        roughnessFactor = 0.2;
        towerGlow = mix(vec3(0.019, 0.28, 1.22), vec3(0.18, 1.09, 1.84), centre) * wash;
      } else if (${is('glass')}) {
        roughnessFactor = 0.105;
        metalnessFactor = 0.26;
        diffuseColor.rgb *= 1. - 0.63 * smoothstep(62.75, 64.48, p.y);
        towerGlow = cabLight(p);
      } else if (${is('skylight')}) {
        roughnessFactor = 0.22;
        towerGlow = vec3(0.19, 0.24, 0.23);
      } else if (${is('beacon')}) {
        towerGlow = vec3(3.7, 0.076, 0.018);
      }
    `).replace('#include <emissivemap_fragment>', `
      #include <emissivemap_fragment>
      totalEmissiveRadiance *= towerGlow;
    `);
  };
  material.customProgramCacheKey = () => 'tower-' + parts.join(',');
  return material;
}

/** Keep the offset silhouette and the illuminated slot when meshes are unavailable. */
function fallback(group: THREE.Group): THREE.MeshStandardMaterial {
  const metal = new THREE.MeshStandardMaterial({ color: 0xe3e5e7, roughness: 0.42, metalness: 0.19, side: THREE.DoubleSide });
  const glass = new THREE.MeshStandardMaterial({
    color: 0x235465, roughness: 0.16, metalness: 0.28, emissive: CAB_GLOW, emissiveIntensity: 0, side: THREE.DoubleSide,
  });
  const lathe = (profile: [number, number][], gap = 0): THREE.LatheGeometry =>
    new THREE.LatheGeometry(profile.map(([r, y]) => new THREE.Vector2(r, y)), 48, gap, 2 * Math.PI - 2 * gap);
  const profile: [number, number][] = [[5.72, 14.45], [5.15, 20], [4.92, 26.3], [5.1, 32], [5.7, 38], [6.73, 44], [8.16, 50], [10, 56], [11.2, 59.2556]];
  const shell = lathe([[0, 14.45], ...profile, [0, 59.2556]], 0.48);
  shell.translate(0, 0, SHAFT_Z);
  const ribbon = new THREE.BufferGeometry();
  const points = profile.flatMap(([r, h]) => {
    const z = SHAFT_Z + r * Math.cos(0.48), w = r * Math.sin(0.48);
    return [-w, h, z, w, h, z];
  });
  ribbon.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
  const indices: number[] = [];
  for (let i = 0; i + 2 < points.length / 3; i += 2) indices.push(i, i + 1, i + 3, i, i + 3, i + 2);
  ribbon.setIndex(indices);
  ribbon.computeVertexNormals();
  const base = lathe([[0, 0], [4.7, 0], [4.7, 14.44], [0, 14.44]]);
  base.translate(0, 0, SHAFT_Z);
  group.add(
    new THREE.Mesh(base, metal), new THREE.Mesh(shell, metal), new THREE.Mesh(ribbon, glass),
    new THREE.Mesh(lathe([[4.5, 59.24], [4.5, 61.2], [4.91, 61.45]]), metal),
    new THREE.Mesh(lathe([[4.91, 61.45], [6.34, 64.49]]), glass),
    new THREE.Mesh(lathe([[6.34, 64.49], [6.55, 64.59], [7.42, 66.66], [0.12, 67.36], [0.08, 70.7], [0, 70.7]]), metal),
  );
  return glass;
}

/** The material returned as glass is driven by the world's night lighting. */
export function buildTower(x: number, y: number, models: Models = new Map()): { group: THREE.Group; glass: THREE.MeshStandardMaterial | THREE.MeshLambertMaterial } {
  const group = new THREE.Group();
  group.name = 'control-tower';
  group.position.set(x, 0, -y);
  group.rotation.y = WALL;
  const model = models.get('sfo-control-tower');
  const parts = model?.info.parts ?? [];
  const slot = parts.indexOf('glass');
  let glass: THREE.MeshStandardMaterial | THREE.MeshLambertMaterial;
  if (model && slot >= 0) {
    glass = parts.includes('waterfall') ? towerMaterial(parts) : glowingMaterial([slot], CAB_GLOW);
    group.add(new THREE.Mesh(model.geometry, glass));
  } else glass = fallback(group);
  for (const mesh of group.children) {
    mesh.castShadow = true;
    mesh.receiveShadow = true;
  }
  return { group, glass };
}
