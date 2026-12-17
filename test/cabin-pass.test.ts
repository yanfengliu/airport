import { Matrix4, SRGBColorSpace, type Mesh, type MeshBasicMaterial, type PlaneGeometry } from 'three';
import { expect, it, vi } from 'vitest';
import { CabinPasses } from '../src/render/dynamic/cabin-pass.ts';
import { PASS } from '../src/render/models/register-motion.ts';
import type { Visit } from '../src/sim/airside/flights.ts';

it('moves the screen with the phone and reuses only the current flight and seat', () => {
  const written: string[] = [];
  const context = { fillRect() {}, fillText(text: string) { written.push(text); } };
  vi.stubGlobal('document', { createElement: () => ({ getContext: () => context }) });
  try {
    const holders = new CabinPasses(32);
    const visit = { rotation: { to: 'SEA', depFlight: 'AS 496' }, stand: 'D12' } as Visit;
    const m = new Matrix4().makeRotationX(1.2);
    const { mesh } = holders;
    expect(mesh.count).toBe(0);
    holders.show(m, visit, '11E');
    holders.end();
    const screen = mesh.children[0] as Mesh<PlaneGeometry, MeshBasicMaterial>;
    expect(screen.material.map!.colorSpace).toBe(SRGBColorSpace);
    expect(written).toEqual(['SFO → SEA', 'AS 496', 'SEAT', '11E', 'GATE D12']);
    const { normal, position } = screen.geometry.attributes;
    expect(normal.getY(0)).toBeCloseTo(-1);
    expect(position.getY(0)).toBeLessThan(-PASS.depth / 2 - 0.0006);
    expect(position.getZ(0)).toBeGreaterThan(0);
    written.length = 0;
    mesh.count = 0;
    m.setPosition(10, 1.5, 4);
    holders.show(m, visit, '11E');
    expect(screen.matrix.equals(m)).toBe(true);
    expect(written).toEqual([]);
    holders.show(m, visit, '21B');
    holders.end();
    expect(mesh.children[1].visible).toBe(true);
    expect(written).toContain('21B');

    for (const [key, value] of [['seat', '4C'], ['stand', 'E3'], ['to', 'PDX'], ['depFlight', 'AS 105']]) {
      written.length = 0;
      mesh.count = 0;
      if (key === 'stand') visit.stand = value;
      if (key === 'to' || key === 'depFlight') visit.rotation[key] = value;
      holders.show(m, visit, '4C');
      holders.end();
      expect(written).toContain('4C');
      expect(written.join('/')).toContain(value);
      expect(mesh.children[0]).toBe(screen);
      expect(mesh.children[1].visible).toBe(false);
    }
    mesh.count = 0;
    holders.end();
    expect(mesh.visible).toBe(false);
    expect(screen.visible).toBe(false);
    expect(mesh.children).toHaveLength(2);
  } finally {
    vi.unstubAllGlobals();
  }
});
