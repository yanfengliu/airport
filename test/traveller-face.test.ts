import { Box3, ShaderLib, Vector3, type Material, type WebGLRenderer } from 'three';
import { expect, it } from 'vitest';
import { CHILD, TRAVELLERS } from '../src/render/dynamic/people-layer.ts';
import { withClaimMotions } from '../src/render/models/claim-motion.ts';
import { Crowd, outfitTable } from '../src/render/models/library.ts';
import { travellerFace } from '../src/render/models/traveller-face.ts';
import { cabinPassenger } from '../src/render/models/cabin-pose.ts';
import { loadModelsFromDisk } from './helpers/models.ts';

const passengers = [...TRAVELLERS.map(([id])=>id), CHILD];
const models = loadModelsFromDisk(passengers);

it('fits two moving eyes, a crown and a continuous neck to every registered traveller', () => {
  const p = new Vector3();
  for (const id of passengers) {
    const base = models.get(id)!, child = id === CHILD;
    const walker = withClaimMotions(base,child ? 'child' : 'adult');
    const dressed = travellerFace(walker);
    expect(travellerFace(walker)).toBe(dressed);
    expect(travellerFace(dressed)).toBe(dressed);
    expect(dressed.geometry).not.toBe(walker.geometry);
    expect(walker.geometry.hasAttribute('portrait')).toBe(false);
    expect(dressed.info, id).toBe(walker.info);
    expect(dressed.poses, id).toBe(walker.poses);
    const { position, normal, slot, bone, tint, portrait } = dressed.geometry.attributes;
    for (const a of [normal,slot,bone,tint,portrait,dressed.lining!]) expect(a.count, id).toBe(position.count);
    const eyes = [new Box3(),new Box3()];
    const head = new Box3();
    const neck = new Set<number>();
    let lids = 0, min = 1, valid = true;
    for (let i=0; i<position.count; i++) {
      valid &&= slot.getX(i) < dressed.info.palette.length/3 && bone.getX(i) < dressed.info.bones!;
      p.fromBufferAttribute(position,i);
      valid &&= Number.isFinite(p.lengthSq());
      if (bone.getX(i) === 5) head.expandByPoint(p);
      if (portrait.getZ(i)) eyes[Number(p.x>0)].expandByPoint(p);
      if (portrait.getX(i)) lids++;
      if (portrait.getY(i) > .99) min = Math.min(min,p.fromBufferAttribute(normal,i).length());
    }
    const triangles = dressed.geometry.index!;
    const skin = dressed.info.parts!.indexOf('body');
    for (let i=0; i<triangles.count; i+=3) {
      const a = triangles.array[i], b = triangles.array[i+1], c = triangles.array[i+2];
      valid &&= Math.max(a,b,c) < position.count;
      if (slot.getX(a)!==skin || slot.getX(b)!==skin || slot.getX(c)!==skin) continue;
      const lo = Math.min(bone.getX(a),bone.getX(b),bone.getX(c));
      if (lo === 3 || lo === 4) {
        const hi = Math.max(bone.getX(a),bone.getX(b),bone.getX(c));
        if (hi === lo+1) neck.add(lo);
      }
    }
    const gap = eyes[1].getCenter(new Vector3()).x - eyes[0].getCenter(p).x;
    expect(valid,id).toBe(true);
    expect(neck,id).toEqual(new Set([3,4]));
    expect(lids,id).toBeGreaterThan(100);
    expect(gap,id).toBeGreaterThan(child?.047:.052);
    expect(gap,id).toBeLessThan(.069);
    expect(min,id).toBeGreaterThan(.99);
    expect(head.max.y,id).toBeLessThan(child ? 1.25 : 1.83);
    expect(head.max.y,id).toBeGreaterThan(child ? 1.14 : id.startsWith('spectator') ? 1.5 : 1.69);
    const seated = cabinPassenger(dressed,child);
    expect(seated.geometry.attributes.position.count).toBe(position.count);
    expect(portrait.array.every((value,i)=>seated.geometry.attributes.portrait.array[i]===value)).toBe(true);
  }
});

it('reads the pose table before applying the normal transform and takes blinks from the crowd clock', () => {
  const base = travellerFace(models.get(passengers[0])!);
  const c = new Crowd(base,1,outfitTable(base,false,1));
  const m = c.mesh.material as Material;
  const shader = { ...ShaderLib.lambert, uniforms: {} } as Parameters<Material['onBeforeCompile']>[0];
  m.onBeforeCompile(shader,{} as WebGLRenderer);
  const source = shader.vertexShader;
  expect(source).toContain('p = vec4(expression(position), 1.0)');
  expect(source).toContain('sampler2D uPoses;');
  expect(source.indexOf('sampler2D uPoses;')).toBeLessThan(source.indexOf('vec3 posedNormal('));
  expect(shader.uniforms.uFaceTime).toBe(c.clock);
  c.mesh.dispose();
  m.dispose();
});
