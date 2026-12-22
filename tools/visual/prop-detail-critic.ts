// Independently sample projected outline loss at each change of mesh, using
// other directions than the selection code, including the six axial views.
import { BufferGeometry, Group, InstancedMesh, Vector3 } from 'three';
import { flatMaterial } from '../../src/render/models/library.ts';
import { buildFoundryBlocks, HOUSE_FOUNDRY_IDS, planBlocks, TREE_FOUNDRY_IDS, YARD_PROP_FOUNDRY_IDS } from '../../src/render/static/foundry-blocks.ts';
import { preparePropDetail, propDetail } from '../../src/render/static/prop-detail.ts';
import { loadModelsFromDisk } from '../../test/helpers/models.ts';
import { results, type Finding } from './critic-result.ts';

const directions = Array.from({ length: 52 }, (_, i) =>
  new Vector3().setFromSphericalCoords(1, Math.acos(i / 26 - 1), i * 2.3999632));
for (const sign of [-1,1]) {
  directions.push(new Vector3(sign,0,0), new Vector3(0,sign,0), new Vector3(0,0,sign));
}

function outline(g: BufferGeometry) {
  const set = new Set(g.index!.array), p = g.getAttribute('position');
  return directions.map(({ x, y, z }) => {
    let far = -Infinity;
    for (const v of set) far = Math.max(far, p.getX(v)*x + p.getY(v)*y + p.getZ(v)*z);
    return far;
  });
}

export function examinePropMesh(g: BufferGeometry) {
  const p = g.getAttribute('position'), slot = g.getAttribute('slot');
  const a = new Vector3(), b = new Vector3(), c = new Vector3();
  const index = g.index!;
  let bad = 0;
  for (let i=0; i<index.count; i+=3) {
    const u = index.getX(i), v = index.getX(i+1), w = index.getX(i+2);
    a.fromBufferAttribute(p,u);
    b.fromBufferAttribute(p,v).sub(a);
    c.fromBufferAttribute(p,w).sub(a);
    if (!(b.cross(c).lengthSq() > 1e-19)
      || (slot && (slot.getX(u)!==slot.getX(v) || slot.getX(u)!==slot.getX(w)))) bad++;
  }
  return bad;
}

export async function critiquePropDetail() {
  await preparePropDetail();
  const ids = [...TREE_FOUNDRY_IDS,...YARD_PROP_FOUNDRY_IDS,...HOUSE_FOUNDRY_IDS];
  const models = loadModelsFromDisk(ids), root = new Group(), paint = flatMaterial();
  const blocks = planBlocks([{ x:0, y:0, facing:0 }],400);
  const measurements = ids.map(id => {
    const model = models.get(id)!;
    const group = buildFoundryBlocks(id, model, paint, blocks);
    root.add(group);
    return { id, mesh: group.children[0] as InstancedMesh, original: model.geometry, far: outline(model.geometry),
      seen: new Set<BufferGeometry>(), bad: 0, worst: 0, distance: 0 };
  });
  const select = propDetail(root), eye = new Vector3();
  const focal = 720 / Math.tan(21 * Math.PI / 180);
  for (let d=119; d<5000; d*=1.025) {
    select(eye.set(0,0,d),1440,42);
    for (const check of measurements) {
      const g = check.mesh.geometry;
      if (g === check.original || check.seen.has(g)) continue;
      check.seen.add(g);
      check.bad += examinePropMesh(g);
      const error = outline(g).reduce((max,v,k) => Math.max(max, check.far[k]-v), 0) * focal / d;
      if (error>check.worst) { check.worst=error; check.distance=d; }
    }
  }
  const findings: Finding[] = measurements.map(m => ({
    location:m.id, check:'Silhouette at first switch to each mesh',
    value:[+m.worst.toFixed(3),Math.round(m.distance),m.bad],
    severity:m.bad || m.worst>1.25 ? 'fail' : m.worst>1 ? 'warn' : 'pass',
    tolerance:'Peak sampled shift ≤1 px (fail above 1.25), range in metres and zero broken or mixed-paint triangles. Zero range if unchanged.',
    suggestion:'Retain the original surface at closer views and protect tips, rims and thin pieces.',
  }));
  const full=measurements.reduce((sum,m)=>sum+m.original.index!.count/3,0);
  const distant=measurements.reduce((sum,m)=>sum+m.mesh.geometry.index!.count/3,0);
  select(eye.set(0,0,10),1440,42);
  const restored=measurements.every(m=>m.mesh.geometry===m.original);
  findings.push({ check:'Detail restored on return', location:'10 m → 5 km → 10 m', value:[full,distant,Number(restored)],
    severity:restored && distant < full*.35 ? 'pass':'fail', tolerance:'Original triangles, far triangles below 35%, all original buffers restored (1)',
    suggestion:'Check the optional WASM module, object scale and camera coordinates.' });
  return results(findings,[ids.length+' models · '+directions.length+' directions · 2560 × 1440 · vertical 42°'],[
    'One copy of each at normal scale. The silhouette checks outer extents in a pinhole approximation, not interior gaps or pixel colours.',
    'Triangle counts are for this sample. Production frame times are measured separately.',
  ]);
}
