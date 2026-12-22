// Ground truth for visible tyre contact. Index the actual rendered apron,
// stand, taxiway and runway triangles, keeping shoulders distinguishable.
import type { Airfield } from '../../src/shared/layout.ts';
import { airfieldMeshes } from '../../src/render/static/airfield.ts';

interface Triangle {
  x: number; z: number;
  ax: number; az: number;
  bx: number; bz: number;
  det: number;
  surface: 'pavement' | 'shoulder';
}

export function pavement(field: Airfield) {
  const { runway, taxi, apron, runwayShoulder, shoulder } = airfieldMeshes(field);
  const cells = new Map<number, Triangle[]>();
  const cell = (x: number) => Math.floor(x / 50);
  const key = (x: number, z: number) => x + z * 1024;
  for (const part of [runway, taxi, apron, runwayShoulder, shoulder]) {
    const geometry = part.build();
    const p = geometry.getAttribute('position');
    const index = geometry.index!;
    for (let i = 0; i < index.count; i += 3) {
      const a = index.getX(i), b = index.getX(i + 1), c = index.getX(i + 2);
      const x = p.getX(a), z = p.getZ(a);
      const ax = p.getX(b) - x, az = p.getZ(b) - z;
      const bx = p.getX(c) - x, bz = p.getZ(c) - z;
      const det = ax * bz - az * bx;
      if (Math.abs(det) < 1e-8) continue;
      const tri: Triangle = { x, z, ax, az, bx, bz, det,
        surface: part === shoulder || part === runwayShoulder ? 'shoulder' : 'pavement' };
      for (let u = cell(x + Math.min(0,ax,bx)); u <= cell(x + Math.max(0,ax,bx)); u++) {
        for (let v = cell(z + Math.min(0,az,bz)); v <= cell(z + Math.max(0,az,bz)); v++) {
          const k = key(u,v);
          const list = cells.get(k);
          if (list) list.push(tri);
          else cells.set(k,[tri]);
        }
      }
    }
    geometry.dispose();
  }
  return (x: number, z: number) => {
    const list = cells.get(key(cell(x),cell(z)));
    if (list) for (const t of list) {
      const dx = x - t.x, dz = z - t.z;
      const a = (dx*t.bz - dz*t.bx) / t.det;
      if (a < -1e-8 || a > 1 + 1e-8) continue;
      const b = (dz*t.ax - dx*t.az) / t.det;
      if (b >= -1e-8 && a + b <= 1 + 1e-8) return t.surface;
    }
    return 'uncovered' as const;
  };
}
