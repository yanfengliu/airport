// A sheet that fights: two level planes laid in one place, one grey and one magenta, cut into
// triangles two different ways, so that which of them shows at a pixel is left to the rounding of
// depth (z-fighting). The app never draws it. The visual sweep lays it down once in front of the
// camera to see that its jump check (tools/visual/jumps.mjs) finds what it is there to find: a check
// that has never been seen to fail may be blind.

import * as THREE from 'three';

/** One level square, `size` metres a side, its middle at the origin, cut `cuts` by `cuts`, turned `turn` radians. */
function square(size: number, cuts: number, turn: number): THREE.BufferGeometry {
  const c = Math.cos(turn), s = Math.sin(turn), half = size / 2, step = size / cuts;
  const point = (u: number, v: number): number[] => [u * c - v * s, 0, u * s + v * c];
  const positions: number[] = [];
  for (let i = 0; i < cuts; i += 1) {
    for (let j = 0; j < cuts; j += 1) {
      const u0 = -half + i * step, u1 = u0 + step, v0 = -half + j * step, v1 = v0 + step;
      positions.push(...point(u0, v0), ...point(u0, v1), ...point(u1, v0), ...point(u1, v0), ...point(u0, v1), ...point(u1, v1));
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  return geometry;
}

/** The sheet, `size` metres a side, level at the height of `at` and centred on it. */
export function fightingSheet(at: THREE.Vector3, size: number): THREE.Group {
  const group = new THREE.Group();
  group.name = 'fighting-sheet';
  for (const [cuts, turn, colour] of [[1, 0, 0x707070], [7, 0.5, 0xff00ff]] as const) {
    const mesh = new THREE.Mesh(square(size, cuts, turn), new THREE.MeshBasicMaterial({ color: colour, side: THREE.DoubleSide, fog: false }));
    mesh.position.copy(at);
    mesh.frustumCulled = false;
    group.add(mesh);
  }
  return group;
}

/** Take the sheet down and free what it holds on the GPU. */
export function disposeSheet(sheet: THREE.Group): void {
  sheet.removeFromParent();
  sheet.traverse((o) => {
    if (o instanceof THREE.Mesh) {
      o.geometry.dispose();
      (o.material as THREE.Material).dispose();
    }
  });
}
