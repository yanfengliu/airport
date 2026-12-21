// Pools of light on the ground at night: under the apron floodlights and along the lit roads.
// They are soft patches added to whatever is beneath them; the lamps themselves are in lights.ts.

import * as THREE from 'three';
import type { Airfield } from '../../shared/layout.ts';
import { MeshBuilder, type RGB } from '../builder.ts';
import type { CutAway } from './cut-away.ts';
import type { RoadLamp } from './road-lamps.ts';
import { roadPools } from './road-pools.ts';

const FLOOD: RGB = [1, 0.95, 0.84];

/** The same radial falloff on an apron or on the footprint of a single lamp. */
function poolTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, size, size);
  const gradient = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  gradient.addColorStop(0, 'rgba(255,255,255,1)');
  gradient.addColorStop(0.3, 'rgba(255,255,255,0.62)');
  gradient.addColorStop(0.65, 'rgba(255,255,255,0.18)');
  gradient.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, size, size);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

export interface GroundGlow {
  mesh: THREE.Mesh;
  /** `night` is 0 by day and 1 in full dark. */
  set(night: number): void;
}

/** `cut` gives the glow a twin without what lies on a deck over an arrivals curb, which the Arrivals view draws instead (cut-away.ts). */
export function buildGroundGlow(airfield: Airfield, streets: THREE.Group, lamps: readonly RoadLamp[], cut?: CutAway): GroundGlow {
  return drawGroundGlow(glowMeshes(airfield, streets, lamps, cut), cut);
}

export function glowMeshes(airfield: Airfield, streets: THREE.Group, lamps: readonly RoadLamp[], cut?: CutAway) {
  const b = new MeshBuilder();

  // One pool per stand, centred where the aircraft sits behind its stop point.
  for (const s of airfield.stands) {
    const reach = Math.max(42, s.span * 0.95);
    const back = reach * 0.42;
    const cx = s.x - Math.cos(s.heading) * back;
    const cy = s.y - Math.sin(s.heading) * back;
    const k = s.contact ? 0.2 : 0.12;
    const c: RGB = [FLOOD[0] * k, FLOOD[1] * k, FLOOD[2] * k];
    const p = b.vertex(cx - reach, cy - reach, 0.05, 0, 0, 1, c, 0, 0);
    const q = b.vertex(cx + reach, cy - reach, 0.05, 0, 0, 1, c, 1, 0);
    const r = b.vertex(cx + reach, cy + reach, 0.05, 0, 0, 1, c, 1, 1);
    const t = b.vertex(cx - reach, cy + reach, 0.05, 0, 0, 1, c, 0, 1);
    b.quad(p, q, r, t);
  }

  const apron = b.vertexCount;
  const levels = roadPools(b, streets, lamps, cut);
  const delta = new Float32Array(b.vertexCount);
  delta.set(levels, apron);
  return { b, delta };
}

export function drawGroundGlow({ b, delta }: ReturnType<typeof glowMeshes>, cut?: CutAway): GroundGlow {
  const geometry = b.build();
  geometry.setAttribute('levelDelta', new THREE.BufferAttribute(delta, 1));
  const material = new THREE.MeshBasicMaterial({
    map: poolTexture(),
    vertexColors: true,
    blending: THREE.AdditiveBlending,
    transparent: true,
    opacity: 0,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -4,
    polygonOffsetUnits: -16,
    fog: false,
  });
  // The triangle can continue onto the next level of a ramp. Fade the pool
  // smoothly on that slope and leave a separate roadway above or below dark.
  material.onBeforeCompile = shader => {
    shader.vertexShader = 'attribute float levelDelta; varying float drop;\n' + shader.vertexShader
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n drop = levelDelta;');
    shader.fragmentShader = 'varying float drop;\n' + shader.fragmentShader
      .replace('#include <color_fragment>', '#include <color_fragment>\n diffuseColor.a *= 1.0 - smoothstep(1.6, 4.0, abs(drop));');
  };
  material.customProgramCacheKey = () => 'ground-glow';
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'ground-glow';
  mesh.renderOrder = 12;
  mesh.matrixAutoUpdate = false;
  // By day nothing of it is drawn, its twin's either: whether the mesh or its twin is, is the cut's.
  material.visible = false;
  cut?.twin(mesh, b);
  return {
    mesh,
    set(night: number): void {
      material.opacity = night;
      material.visible = night > 0.02;
    },
  };
}
