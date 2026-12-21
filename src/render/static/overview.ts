// At the initial several metres per pixel, a roof, its walls and the width of
// the road read well. Draw them as two batches while the street scene loads.
import * as THREE from 'three';
import type { Layout } from '../../shared/layout.ts';
import { roadWidth } from '../../shared/road-spec.ts';
import { MeshBuilder, box, extrudePolygon, rgb, ribbon } from '../builder.ts';
import { ORDER, PALETTE, decalMaterial, decalMesh, solidMesh } from './common.ts';

export function buildOverview(layout: Layout) {
  const roads = new MeshBuilder();
  for (const edge of layout.roads.edges) {
    if (!edge.tunnel) ribbon(roads, edge.pts, 3, roadWidth(edge), PALETTE.asphalt);
  }
  for (const line of layout.rail.lines) ribbon(roads, line.pts, 3, 4, PALETTE.concrete);
  const streets = decalMesh(roads, ORDER.road, decalMaterial(), 'overview-roads');

  const lawns = [0x54753d, 0x658e45, 0x587d40, 0x78974f].map(rgb);
  const buildings = new MeshBuilder();
  const glass = rgb(0x426585);
  const roof = rgb(0xc3c9cb);
  const roofs = [0x90827a, 0xb3aca4, 0x84776f, 0x827e7c, 0xc2bdb3, 0x946953].map(rgb);
  const boxes = layout.buildings.boxes;
  for (let i = 0; i < boxes.length; i += 6) {
    const colour = roofs[Math.floor(Math.abs(boxes[i])) % roofs.length];
    const [x, y, l, w, angle] = boxes.slice(i, i + 5);
    if (l < 15 && w < 12) {
      const lawn = lawns[Math.floor(Math.abs(y)) % lawns.length];
      box(buildings, x, y, 0, 0.25, l + 4, w + 1.6, angle, lawn, lawn);
    }
    box(buildings, x, y, 0, boxes[i + 5], l, w, angle, PALETTE.concrete, colour);
  }
  const garage = rgb(0x59585c);
  for (const b of layout.buildings.buildings) {
    extrudePolygon(buildings, b.poly, b.minHeight ?? 0, b.height, PALETTE.industrial, b.kind === 'garage' ? garage : PALETTE.concrete);
  }
  for (const b of layout.terminals.buildings) extrudePolygon(buildings, b.poly, 0, b.height, glass, roof);
  const blocks = solidMesh(buildings, new THREE.MeshLambertMaterial({ vertexColors: true }), 'overview-buildings', false);
  const group = new THREE.Group();
  group.add(streets, blocks);
  return {
    group,
    stats: { meshes: 2, triangles: buildings.triangleCount + roads.triangleCount },
    dispose() {
      group.removeFromParent();
      for (const mesh of [streets, blocks]) {
        mesh.geometry.dispose();
        for (const material of [mesh.material].flat()) material.dispose();
      }
    },
  };
}
