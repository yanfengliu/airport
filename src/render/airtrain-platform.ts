// The mapped stop marks the leading end of the train. Fit the platform to the doors along the
// served track. At Garage A the station label is 59 m from the first car on the Blue Line.
import type * as THREE from 'three';
import { pointOn, type Stop, type TransitRoute } from '../sim/transit/trains.ts';

export const SHUTTLE_FLOOR = 0.58;
export const PLATFORM_EDGE = 1.52;
export const PLATFORM_BACK = 6.4;

export function platformPose(route: TransitRoute, stop: Stop, car: number) {
  const pose = { x: 0, y: 0, z: 0, heading: 0 };
  pointOn(route, stop.s - (car + 0.5) * route.carLength, pose);
  return pose;
}

/** Constant local fill from the cabin and platform strips. Use the actual outfit/vertex colour
 * so riders stay distinct in the dark. Camera exposure handles the transition through dusk. */
export function underRailLights(material: THREE.MeshLambertMaterial | THREE.MeshStandardMaterial, intensity: number): void {
  const original = material.onBeforeCompile.bind(material);
  const key = material.customProgramCacheKey();
  material.emissive.setHex(0xfff3e3);
  material.emissiveIntensity = intensity;
  material.onBeforeCompile = (shader, renderer) => {
    original(shader, renderer);
    shader.fragmentShader = shader.fragmentShader.replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance *= diffuseColor.rgb;');
  };
  material.customProgramCacheKey = () => 'rail-light-' + key;
}
