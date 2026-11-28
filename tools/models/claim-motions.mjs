// Rebuild this append-only companion to the original character meshes from the
// Form Foundry CC0 motion snapshot and this airport's original Polyfork GLBs.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';

const [motions, glbs, output] = process.argv.slice(2);
if (!output) throw Error('Usage: node tools/models/claim-motions.mjs <character-motions> <polyfork GLB directory> <versioned output.json>');
const data = { credit: 'Quaternius, Universal Animation Library (CC0), retargeted by PolyFork, distributed by Form Foundry', sources: {}, parents: [], joints: [], rigs: [], actors: {}, clips: {} };
const index = JSON.parse(readFileSync(new URL('../../public/models/index.json', import.meta.url))).models;
for (const model of index.filter(m => m.role === 'character')) {
  const bytes = readFileSync(join(glbs,model.id+'.glb'));
  const g = JSON.parse(bytes.subarray(20,20+bytes.readUInt32LE(12)));
  const joints = g.skins[0].joints, parent = new Map();
  g.nodes.forEach((n,i) => (n.children ?? []).forEach(c => parent.set(c,i)));
  const names = joints.map(j => g.nodes[j].name), parents = joints.map(j => joints.indexOf(parent.get(j)));
  if (!data.joints.length) { data.joints = names; data.parents = parents; }
  if (String(data.joints) !== String(names) || String(data.parents) !== String(parents)) throw Error('Unsupported skeleton: '+model.id);
  const rig = joints.flatMap(j => {
    const n = g.nodes[j], m = n.matrix;
    if (m && m.slice(0,12).some((v,i) => Math.abs(v - (i%5===0?1:0)) > 0.00001) ||
      n.rotation && n.rotation.some((v,i) => Math.abs(v-(i===3?1:0))>0.00001) ||
      n.scale && n.scale.some(v => Math.abs(v-1)>0.00001)) throw Error('Unsupported rest orientation '+model.id);
    return (m ? m.slice(12,15) : n.translation ?? [0,0,0]).map(v => Math.round(v*100000)/100000);
  });
  let id = data.rigs.findIndex(v => String(v)===String(rig));
  if (id<0) { id=data.rigs.length; data.rigs.push(rig); }
  data.actors[model.id]=id;
}
for (const [name, source] of [['pickup','anim-pick-up.json'],['carry','anim-walk-carrying.json']]) {
  const bytes = readFileSync(join(motions,source)), clip = JSON.parse(bytes);
  if (!clip.cc0) throw Error('Expected CC0 source');
  data.sources[source] = createHash('sha256').update(bytes).digest('hex');
  const frames = clip.times.map((_,i) => i).filter(i => name==='pickup' || !(i%2));
  data.clips[name] = { hips: frames.flatMap(i => clip.hips.slice(i*3,i*3+3)), bones: {} };
  for (const [bone, values] of Object.entries(clip.tracks))
    data.clips[name].bones[bone]=frames.flatMap(i => values.slice(i*4,i*4+4));
}
const result = JSON.stringify(data)+'\n';
try {
  if (readFileSync(output,'utf8')!==result) throw Error('Existing motion version differs: select a new versioned output');
} catch (error) {
  if (error.code!=='ENOENT') throw error;
  writeFileSync(output,result,{flag:'wx'});
}
