import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

export interface Vertex { x: number; y: number; z: number; r: number; g: number; b: number }
type Plane = (v: Vertex) => number;

export function slice(geometry: THREE.BufferGeometry, planes: Plane[], outside = false): THREE.BufferGeometry {
  const position = geometry.getAttribute('position'), color = geometry.getAttribute('color');
  const vertices = Array.from({ length: position.count }, (_, i) => ({
    x: position.getX(i), y: position.getY(i), z: position.getZ(i), r: color.getX(i), g: color.getY(i), b: color.getZ(i),
  }));
  const pos: number[] = [], paint: number[] = [];
  const emit = (polygon: Vertex[]) => {
    for (let i = 2; i < polygon.length; i++) for (const v of [polygon[0], polygon[i - 1], polygon[i]]) {
      pos.push(v.x, v.y, v.z); paint.push(v.r, v.g, v.b);
    }
  };
  const n = geometry.index?.count ?? position.count;
  for (let i = 0; i < n; i += 3) {
    let polygon = [0, 1, 2].map(k => vertices[geometry.index?.getX(i + k) ?? i + k]);
    for (const plane of planes) {
      const kept: Vertex[] = [], rejected: Vertex[] = [];
      for (let j = 0; j < polygon.length; j++) {
        const a = polygon[j], b = polygon[(j + 1) % polygon.length];
        const da = plane(a), db = plane(b);
        (da >= 0 ? kept : rejected).push(a);
        if ((da < 0) === (db < 0)) continue;
        const t = da / (da - db), f = 1 - t;
        const edge = { x: f*a.x+t*b.x, y: f*a.y+t*b.y, z: f*a.z+t*b.z, r: f*a.r+t*b.r, g: f*a.g+t*b.g, b: f*a.b+t*b.b };
        kept.push(edge); rejected.push(edge);
      }
      if (outside) emit(rejected);
      polygon = kept;
      if (polygon.length < 3) break;
    }
    if (!outside) emit(polygon);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(paint, 3));
  g.computeVertexNormals(); g.computeBoundingSphere();
  return g;
}

/** Split floor triangles before warping a link into its mitres, so its centreline is an edge
 * at the exact prescribed height on the slope, including through the corner. */
export function splitLink(source: THREE.BufferGeometry): THREE.BufferGeometry {
  return mergeGeometries([slice(source, [v => v.z]), slice(source, [v => -v.z])]);
}
