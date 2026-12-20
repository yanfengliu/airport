import { PerspectiveCamera } from 'three';
import { expect, it, vi } from 'vitest';
import { MapCamera } from '../src/render/camera.ts';

it('lets C open an approach beyond the map even when the key spans the first frame', () => {
  const keys = new EventTarget();
  vi.stubGlobal('window', keys);
  const camera = new MapCamera(new PerspectiveCamera(), new EventTarget() as HTMLElement);
  try {
    keys.dispatchEvent(Object.assign(new Event('keydown'), { code: 'KeyC' }));
    const view = { x: 12_420, y: -6610, h: 670, distance: 5 };
    camera.setView(view, true);
    camera.update(1 / 60);
    expect(camera.view()).toMatchObject(view);
    keys.dispatchEvent(Object.assign(new Event('keydown'), { code: 'KeyQ' }));
    camera.setCabinView({ ...view, bearing: 90, tilt: 85 });
    camera.update(1 / 60);
    expect(camera.view()).toMatchObject(view);
    expect(camera.view().bearing).toBeLessThan(90);
  } finally {
    camera.dispose();
    vi.unstubAllGlobals();
  }
});

it('limits the clipping plane for a close preset until another view or a manual move', () => {
  const keys = new EventTarget();
  vi.stubGlobal('window', keys);
  const lens = new PerspectiveCamera(64, 16 / 9, 2, 60_000);
  const camera = new MapCamera(lens, new EventTarget() as HTMLElement);
  try {
    for (const manual of [false, true]) {
      camera.setView({ distance: 3, nearLimit: 0.035 }, true);
      camera.update(1 / 30);
      expect(lens.near).toBeCloseTo(0.035, 4);
      if (manual) keys.dispatchEvent(Object.assign(new Event('keydown'), { code: 'KeyQ' }));
      else camera.setView({ bearing: 45 });
      camera.update(1 / 30);
      expect(lens.near).toBeCloseTo(0.12);
    }
  } finally {
    camera.dispose();
    vi.unstubAllGlobals();
  }
});

it('keeps a close subject under the mouse through a burst of wheel events on any floor', () => {
  vi.stubGlobal('window', new EventTarget());
  const lens = new PerspectiveCamera(42, 16 / 9, 2, 60_000);
  const dom = Object.assign(new EventTarget(), { getBoundingClientRect: () => ({ left: 12, top: 5, width: 1920, height: 1080 }) });
  const camera = new MapCamera(lens, dom as HTMLElement);
  try {
    for (const [h, tilt, clientX, clientY] of [[0, 40, 450, 415], [8.2, 76, 972, 545], [8.2, 73, 1120, 690], [3.85, 45, 1023, 509]]) {
      camera.setView({ x: -588.3, y: -156.4, h, distance: 18, bearing: 121, tilt }, true);
      lens.updateMatrixWorld();
      const grabbed = camera.groundAt(clientX, clientY)!;
      expect(grabbed.y).toBeCloseTo(h, 6);
      for (const deltaY of [-240, -200, -240, -210, -240, -240, 180, -220]) {
        dom.dispatchEvent(Object.assign(new Event('wheel'), { deltaY, clientX, clientY }));
        for (let i = 0; i < 3; i++) {
          camera.update(1 / 60);
          lens.updateMatrixWorld();
          expect(camera.groundAt(clientX, clientY)!.distanceTo(grabbed)).toBeLessThan(0.0001);
        }
      }
      camera.snap();
      lens.updateMatrixWorld();
      expect(camera.distance).toBeCloseTo(3);
      expect(camera.groundAt(clientX, clientY)!.distanceTo(grabbed)).toBeLessThan(0.0001);
      if (tilt > 70) expect(camera.groundAt(clientX, 5)).toBeNull();
    }
  } finally {
    camera.dispose();
    vi.unstubAllGlobals();
  }
});
