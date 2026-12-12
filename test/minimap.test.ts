import * as THREE from 'three';
import { expect, it, vi } from 'vitest';
import { PRESETS } from '../src/app/presets.ts';
import { MapCamera } from '../src/render/camera.ts';
import { viewFootprint } from '../src/ui/minimap.ts';

it('projects the minimap footprint back to the actual screen edges, including views above the horizon', () => {
  vi.stubGlobal('window', new EventTarget());
  const lens = new THREE.PerspectiveCamera(42, 16 / 9, 2, 60_000);
  const camera = new MapCamera(lens, new EventTarget() as HTMLElement);
  try {
    for (const aspect of [4 / 3, 16 / 9, 21 / 9]) {
      lens.aspect = aspect;
      lens.updateProjectionMatrix();
      for (const { view } of PRESETS) {
        camera.setView({ h: 0, ...view }, true);
        lens.updateMatrixWorld();
        const footprint = viewFootprint(camera.view(), lens);
        expect(footprint).toHaveLength(4);
        for (const [i, [right, down]] of footprint.entries()) {
          const offset = new THREE.Vector2(right, down).rotateAround(new THREE.Vector2(), camera.bearing);
          const p = new THREE.Vector3(view.x + offset.x, view.h ?? 0, -view.y + offset.y).project(lens);
          expect(p.x).toBeCloseTo(i === 0 || i === 3 ? -1 : 1, 6);
          if (i < 2) expect(p.y).toBeCloseTo(-1, 6);
          else if (view.tilt + lens.fov / 2 < 90) expect(p.y).toBeCloseTo(1, 6);
          else {
            expect(p.z).toBeCloseTo(1, 8);
            expect(p.y).toBeLessThan(1);
          }
        }
      }
    }
  } finally {
    camera.dispose();
    vi.unstubAllGlobals();
  }
});
