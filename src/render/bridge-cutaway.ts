// Remove the roofs and upper walls of the actual bridge meshes in terminal cutaway.
// The cut is made in each part's local frame so its floor follows the same lift, swing and slope.
import * as THREE from 'three';
import { JET_BRIDGE } from '../shared/jet-bridge.ts';

/** Leave the lower sill of the enclosure visible, below the shoulders of a child. */
const CUT_HEIGHT = 0.58;

function floorAt(name: string, x: number): number {
  if (name === 'jet-bridge-tunnels') {
    const [back, front] = JET_BRIDGE.tunnel;
    return THREE.MathUtils.lerp(JET_BRIDGE.linkFloor, JET_BRIDGE.cabFloor, (x - back) / (front - back));
  }
  if (name === 'jet-bridge-cabs') return JET_BRIDGE.cabFloor;
  if (name === 'jet-bridge-links' || name === 'jet-bridge-rotundas') return JET_BRIDGE.linkFloor;
  return 0; // The moving fallback boxes are made in a local frame with their deck at zero.
}

type Edge = [a: number, b: number, t: number];

/** Clip triangles at the low wall height, retaining the library model's floor, paint and underside. */
function section(mesh: THREE.Mesh): THREE.BufferGeometry {
  const geometry = mesh.geometry;
  const position = geometry.getAttribute('position');
  const color = geometry.getAttribute('color');
  // The merged fallback mesh spans many different slopes and carries each vertex's local deck offset.
  const offset = geometry.getAttribute('deckOffset');
  const frame = geometry.getAttribute('bridgeFrame');
  const local: number[] = [];
  // The fixed links overlap at bends, and the tunnel can meet a rotating drum from either side.
  // In the cutaway these joints show their landing with the housing lifted completely free.
  const tunnel = mesh.name === 'jet-bridge-tunnels' || mesh.name === 'jet-bridge-fallback-tunnels';
  const cutHeight = mesh.name === 'jet-bridge-links' || tunnel ? CUT_HEIGHT : 0.035;
  const heights = Float32Array.from({ length: position.count }, (_, i) =>
    (frame ? frame.getY(i) : offset ? offset.getX(i) : position.getY(i) - floorAt(mesh.name, position.getX(i))) - cutHeight);
  const positions: number[] = [];
  const colors: number[] = [];
  const write = ([a, b, t]: Edge): void => {
    for (let k = 0; k < 3; k += 1) {
      positions.push(THREE.MathUtils.lerp(position.getComponent(a, k), position.getComponent(b, k), t));
      if (frame) local.push(THREE.MathUtils.lerp(frame.getComponent(a, k), frame.getComponent(b, k), t));
      colors.push(THREE.MathUtils.lerp(color.getComponent(a, k), color.getComponent(b, k), t));
    }
  };
  const index = geometry.index;
  const count = index?.count ?? position.count;
  for (let start = 0; start < count; start += 3) {
    const polygon: Edge[] = [];
    for (let k = 0; k < 3; k += 1) {
      const i = start + k;
      const j = start + (k + 1) % 3;
      const a = index ? index.getX(i) : i;
      const b = index ? index.getX(j) : j;
      if (heights[a] <= 0) polygon.push([a, a, 0]);
      if (heights[a] * heights[b] < 0) polygon.push([a, b, heights[a] / (heights[a] - heights[b])]);
    }
    for (let k = 2; k < polygon.length; k += 1) {
      write(polygon[0]);
      write(polygon[k - 1]);
      write(polygon[k]);
    }
  }
  const cut = new THREE.BufferGeometry();
  cut.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  cut.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  if (frame) cut.setAttribute('bridgeFrame', new THREE.Float32BufferAttribute(local, 3));
  cut.computeVertexNormals();
  cut.computeBoundingSphere();
  return cut;
}

/** Swap only the enclosed parts. Both views share every original instance and its live transform. */
export function bridgeCutaway(fixed: THREE.Group, moving: THREE.Group): (open: boolean, visible?: boolean) => void {
  const walls = moving.children.filter(child => child.name === 'jet-bridge-joint-walls');
  const enclosed = new Set(['jet-bridge-links', 'jet-bridge-rotundas', 'jet-bridge-tunnels', 'jet-bridge-cabs', 'jet-bridge-fallback-tunnels', 'jet-bridge-fallback-cabs']);
  const parts = [...fixed.children, ...moving.children]
    .filter((object): object is THREE.Mesh => object instanceof THREE.Mesh && (enclosed.has(object.name) || !!object.geometry.getAttribute('deckOffset')))
    .map((mesh) => ({ mesh, closed: mesh.geometry, cut: null as THREE.BufferGeometry | null }));
  return (open, visible = true) => {
    fixed.visible = moving.visible = visible;
    if (!visible) return;
    for (const group of walls) group.visible = !open;
    for (const part of parts) {
      if (open) part.cut ??= section(part.mesh);
      part.mesh.geometry = open ? part.cut! : part.closed;
    }
  };
}
