// Tile a bridge link along the fixed walk. Adjoining lengths share a mitre and the same
// landing elevation, so a sidewall can turn a corner without running across either walkway.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { slice, splitLink } from '../bridge-geometry.ts';
import { MeshBuilder, box, rgb } from '../builder.ts';
import { JET_BRIDGE, type BridgeLine } from '../../shared/jet-bridge.ts';
import type { Layout } from '../../shared/layout.ts';

/** The two outward directions along the wall as seen from the middle of the
 * doorway. A gate on a vertex has a different wall on either side. */
function jambAxes(line: BridgeLine, buildings: Layout['terminals']['buildings']) {
  const { x, y, edge, building } = line.threshold;
  const ring = buildings.find(b => b.id === building)!.poly.outer;
  const axis = (step: number) => {
    let i = step < 0 ? edge : (edge + 2) % ring.length;
    if (Math.hypot(ring[i] - x, ring[i + 1] - y) < 0.001) i = (i + step + ring.length) % ring.length;
    const dx = ring[i] - x, dy = ring[i + 1] - y, length = Math.hypot(dx, dy);
    return { x: dx / length, y: dy / length };
  };
  const a = axis(2), b = axis(-2), { heading } = line.fixed[0];
  return a.x * Math.sin(heading) > a.y * Math.cos(heading) ? [a, b] : [b, a];
}

/** On the model's right side the opening runs the full length of the tile,
 * but the four panes only span x = -14.86 to -10.25. Fit the two missing
 * returns before tapering and mitring them with the rest of the link. */
function closeReturns(link: THREE.BufferGeometry): THREE.BufferGeometry {
  const b = new MeshBuilder(), paint = rgb(0xeeeded);
  link.computeBoundingBox();
  const { min, max } = link.boundingBox!;
  const floor = JET_BRIDGE.linkFloor;
  for (const [start, end] of [[min.x, -14.86], [-10.25, max.x]]) {
    box(b, (start + end) / 2, -1.235, floor + 0.75, floor + 2.2, (end - start) / 2, 0.065, 0, paint, paint);
  }
  return mergeGeometries([link, slice(b.build(), [])]);
}

export function galleryMesh(lines: readonly BridgeLine[], buildings: Layout['terminals']['buildings'], source: THREE.BufferGeometry, sourceFloor: number) {
  source = splitLink(source);
  if (sourceFloor === JET_BRIDGE.linkFloor) source = closeReturns(source);
  const vertex = source.getAttribute('position');
  const color = source.getAttribute('color');
  source.computeBoundingBox();
  const { min, max } = source.boundingBox!;
  const tileLength = max.x - min.x;
  const positions: number[] = [], colours: number[] = [], frame: number[] = [], indices: number[] = [];
  for (const line of lines) {
    if (!line.fixed.length) continue;
    const [rightJamb, leftJamb] = jambAxes(line, buildings);
    line.fixed.forEach((length, index) => {
      const last = index === line.fixed.length - 1;
      const end = last ? length.run : length.length;
      if (end < 0.01) return;
      const previous = line.fixed[index - 1]?.heading ?? length.heading;
      const next = line.fixed[index + 1]?.heading ?? length.heading;
      const startMitre = -Math.tan((length.heading - previous) / 2);
      const endMitre = Math.tan((next - length.heading) / 2);
      const count = Math.max(1, Math.round(end / tileLength));
      const ux = Math.cos(length.heading), uy = Math.sin(length.heading);
      // On very short links a long mitre can invert the inside wall; bring its corner
      // closer to the centreline on both sides of that joint.
      const taper = (m: number, otherLength: number) => Math.max(0.75, Math.min(1, 0.48 * Math.min(end, otherLength) / (Math.abs(m) * JET_BRIDGE.linkHalf || 0.001)));
      const t0 = taper(startMitre, line.fixed[index - 1]?.run ?? end);
      const t1 = taper(endMitre, line.fixed[index + 1]?.run ?? end);
      for (let t = 0; t < count; t++) {
        const first = positions.length / 3;
        for (let v = 0; v < vertex.count; v++) {
          const f = (vertex.getX(v) - min.x) / tileLength;
          const along = (t + f) * end / count;
          const left = t === 0 ? 1 - f : 0, right = t === count - 1 ? f : 0;
          const across = vertex.getZ(v) * (1 + (t0 - 1) * left + (t1 - 1) * right);
          const x = along + vertex.getZ(v) * (startMitre * t0 * left + endMitre * t1 * right);
          const offset = vertex.getY(v) - sourceFloor;
          const h = THREE.MathUtils.lerp(length.startHeight, length.endHeight, Math.min(1, along / Math.max(0.001, length.run)));
          // A link can leave at 68 degrees to the normal. A square end then
          // puts one sidewall in the queue and leaves a gap over the apron on
          // the other side. Fit the first cross-section to the jambs, leaving
          // the centreline, slope and the joint at the far end unchanged.
          const axis = across < 0 ? leftJamb : rightJamb;
          const mouth = index === 0 ? left : 0;
          const east = uy * across * (1 - mouth) + axis.x * Math.abs(across) * mouth;
          const north = -ux * across * (1 - mouth) + axis.y * Math.abs(across) * mouth;
          positions.push(length.x0 + ux * x + east, h + offset, -(length.y0 + uy * x + north));
          colours.push(color.getX(v), color.getY(v), color.getZ(v));
          frame.push(along, offset, across);
        }
        const n = source.index?.count ?? vertex.count;
        for (let v = 0; v < n; v++) indices.push(first + (source.index?.getX(v) ?? v));
      }
    });
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colours, 3));
  geometry.setAttribute('bridgeFrame', new THREE.Float32BufferAttribute(frame, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
  const sphere = geometry.boundingSphere!;
  return {
    position: geometry.getAttribute('position').array, color: geometry.getAttribute('color').array,
    bridgeFrame: geometry.getAttribute('bridgeFrame').array, normal: geometry.getAttribute('normal').array,
    index: geometry.index!.array, sphere: [...sphere.center.toArray(), sphere.radius],
  };
}

export function fixedGallery(data: ReturnType<typeof galleryMesh>, material: THREE.Material): THREE.Mesh {
  const geometry = new THREE.BufferGeometry();
  for (const name of ['position', 'color', 'bridgeFrame', 'normal'] as const) {
    geometry.setAttribute(name, new THREE.BufferAttribute(data[name], 3));
  }
  geometry.setIndex(new THREE.BufferAttribute(data.index, 1));
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3().fromArray(data.sphere), data.sphere[3]);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'jet-bridge-links';
  mesh.castShadow = mesh.receiveShadow = true;
  return mesh;
}
