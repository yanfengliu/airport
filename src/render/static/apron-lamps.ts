// The Polyfork apron mast carries two rows of four lamps. Its red obstruction
// light is above the array. Only the glass emits, not the railings or the ladder.
import { flatMaterial } from '../models/library.ts';

export function floodMaterial() {
  const material = flatMaterial();
  material.emissive.setRGB(1, 1, 1);
  material.emissiveIntensity = 0;
  material.onBeforeCompile = shader => {
    shader.vertexShader = 'attribute float slot; varying vec3 source;\n' + shader.vertexShader
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        source = slot == 6.0 ? vec3(1.0, 0.96, 0.85) : slot == 7.0 ? vec3(1.0, 0.025, 0.01) : vec3(0.0);`);
    shader.fragmentShader = 'varying vec3 source;\n' + shader.fragmentShader
      .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance *= source;');
  };
  material.customProgramCacheKey = () => 'apron-glass';
  return material;
}

export interface Floodlight {
  x: number;
  y: number;
  h: number;
  wall: boolean;
  facing: number;
}

// Centre and inclination of the actual glass measured on slot 6. The halo
// sits 1 cm out from the lens so the depth test keeps the housing opaque.
export const FLOOD_TILT = -Math.atan2(0.11, 0.3);

export function mastLenses(mast: Floodlight): Floodlight[] {
  const lenses = [];
  const c = Math.cos(mast.facing), s = Math.sin(mast.facing);
  for (const [height, z] of [[15.498, 0.776], [14.9075, 0.786]]) {
    const forward = z + 0.01 * Math.cos(FLOOD_TILT);
    for (const left of [-0.93, -0.31, 0.31, 0.93]) {
      lenses.push({
        ...mast,
        x: mast.x + c * forward - s * left,
        y: mast.y + s * forward + c * left,
        h: height + 0.01 * Math.sin(FLOOD_TILT),
      });
    }
  }
  return lenses;
}
