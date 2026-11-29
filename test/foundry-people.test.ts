import { DoubleSide, InstancedMesh, Mesh, MeshBasicMaterial, Raycaster, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { PeopleLayer } from '../src/render/dynamic/people-layer.ts';
import { claimPalm, withClaimMotions } from '../src/render/models/claim-motion.ts';
import { foundryPassengers, foundryStaff } from '../src/render/models/foundry-wardrobe.ts';
import { outfitTable, type Model } from '../src/render/models/library.ts';
import { People, ROLE } from '../src/sim/terminal/people.ts';
import { loadModelsFromDisk } from './helpers/models.ts';

const ids = [...new Set([...foundryPassengers,...Object.values(foundryStaff)])];
const models = loadModelsFromDisk(ids);
const humans = loadModelsFromDisk([...new Set([...models.values()].map(m=>m.info.humanBase!))]);

// Sample the same bone matrix and vertices as Crowd's vertex shader.
function points(model: Model, frame: number, joint: number): Vector3[] {
  const p = model.geometry.getAttribute('position'), b = model.geometry.getAttribute('bone');
  const r = model.poses!, k = (frame*model.info.bones!+joint)*12, vertices: Vector3[] = [];
  for (let i=0; i<p.count; i++) {
    if (b.getX(i)!==joint) continue;
    const x=p.getX(i), y=p.getY(i), z=p.getZ(i);
    vertices.push(new Vector3(r[k]*x+r[k+1]*y+r[k+2]*z+r[k+3],
      r[k+4]*x+r[k+5]*y+r[k+6]*z+r[k+7],r[k+8]*x+r[k+9]*y+r[k+10]*z+r[k+11]));
  }
  return vertices;
}
function centre(m: Model, f: number, b: number) {
  const pts = points(m,f,b);
  return pts.reduce((c,p)=>c.add(p),new Vector3()).divideScalar(pts.length);
}

describe.each(ids)('drawn Foundry character %s', id => {
  it('walks, runs and sits with planted soles, and physically reaches with either palm', () => {
    const raw = models.get(id)!;
    expect(raw.info.source).toBe('form-foundry');
    const m = withClaimMotions(raw), clips = m.info.poses!;
    const human=humans.get(raw.info.humanBase!)!;
    expect(human.info.source ?? 'polyfork').toBe('polyfork');
    expect(raw.info.credit).toContain(human.info.credit);
    expect(raw.info.credit).toMatch(/Form Foundry \(MIT\)/);
    expect(raw.info.page).toBe(human.info.page);
    expect(raw.info.changed).toMatch(/wardrobe v1/i);
    expect(raw.poses).toEqual(human.poses);
    expect(raw.info.poses).toEqual(human.info.poses);
    const donor=human.geometry.getAttribute('position'), dressed=raw.geometry.getAttribute('position');
    const joints=raw.geometry.getAttribute('bone'), originalBones=human.geometry.getAttribute('bone');
    let largestChange=0;
    for(let i=0;i<donor.count;i++) {
      const original=new Vector3().fromBufferAttribute(donor,i);
      largestChange=Math.max(largestChange,original.distanceTo(new Vector3().fromBufferAttribute(dressed,i)));
      if(joints.getX(i)!==originalBones.getX(i)) throw Error('Changed human joint '+i);
    }
    expect(largestChange).toBeLessThan(.00006);
    expect(dressed.count).toBeGreaterThan(donor.count+15);
    // The catalog may contribute headwear, hand equipment and worn items.
    // A replacement leg, visor suit, glove or neck cannot be added as a body.
    const accessoryBones=new Set(Array.from(joints.array).slice(donor.count));
    for(const b of accessoryBones) expect([0,3,5,9,13]).toContain(b);
    const material=new MeshBasicMaterial({side:DoubleSide});
    const sourceMesh=new Mesh(human.geometry,material),dressedMesh=new Mesh(raw.geometry,material);
    function front(mesh:Mesh,x:number,y:number) {
      return new Raycaster(new Vector3(x,y,1),new Vector3(0,0,-1)).intersectObject(mesh)[0]?.point.z;
    }
    // Compare the *first visible surface* through both eyes, nose and cheeks.
    // This catches an opaque visor even if the entire human face remains behind it.
    const eye=points(raw,clips.stand[0],23);
    expect(eye.length).toBeGreaterThan(0);
    const eyeY=Array.from({length:donor.count}, (_,i)=>i).filter(i=>originalBones.getX(i)===23)
      .reduce((sum,i,_,all)=>sum+donor.getY(i)/all.length,0);
    for(const [x,y] of [[-.05,eyeY],[.05,eyeY],[0,eyeY-.038],[-.073,eyeY-.045],[.073,eyeY-.045]]) {
      const before=front(sourceMesh,x,y);
      expect(before).toBeDefined();
      expect(front(dressedMesh,x,y)).toBeCloseTo(before!,3);
    }
    material.dispose();
    for(const name of ['walk','run']){
      const [start,n]=clips[name];
      const left=Array.from({length:n},(_,i)=>centre(m,start+i,16).z);
      const right=Array.from({length:n},(_,i)=>centre(m,start+i,20).z);
      expect(Math.max(...left)-Math.min(...left)).toBeGreaterThan(.36);
      expect(Math.max(...right)-Math.min(...right)).toBeGreaterThan(.36);
      expect(Math.max(...left.map((z,i)=>Math.abs(z-right[i])))).toBeGreaterThan(.34);
    }
    expect(centre(m,clips.stand[0],5).y-centre(m,clips.sit[0],5).y).toBeGreaterThan(.26);
    for (const [hand,clip] of [[0,clips.pickup],[1,clips.pickupRight]] as const) {
      const [first,n]=clip, from=claimPalm(m,first,hand,new Vector3());
      const travel = Array.from({length:n}, (_,i)=>from.distanceTo(claimPalm(m,first+i,hand,new Vector3())));
      expect(Math.max(...travel)).toBeGreaterThan(.45);
    }
    // The human can vary in appearance, while catalog equipment and livery retain their colours.
    const table=outfitTable(m,false,17), width=m.info.palette.length/3*4;
    for(let i=0;i<m.info.parts!.length;i++) if(i>=human.info.parts!.length || m.info.parts![i]==='Catalog cloth') {
      expect(table.slice(width*3+i*4,width*3+i*4+3)).toEqual(table.slice(i*4,i*4+3));
    }
  });
});

it('casts every catalog character in ordinary passenger or staff simulation roles', () => {
  const p=new People(180,[],()=>0);
  const layer=new PeopleLayer(p.capacity,models);
  const roles = Object.keys(foundryStaff) as (keyof typeof foundryStaff)[];
  for (const role of roles) p.add(ROLE[role],0,0,0,1,1,0);
  for (let i=0; i<160; i++) p.add(ROLE.passenger,0,i%12,Math.floor(i/12),1,1,0);
  layer.update(p,1,28,6,6,1);
  for (const id of ids) {
    const crowd=layer.group.getObjectByName('crowd-'+id) as InstancedMesh;
    expect(crowd.count,id).toBeGreaterThan(0);
  }
});
