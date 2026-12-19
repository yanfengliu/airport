import { readFileSync } from 'node:fs';
import { Color, Matrix4, Vector3, type Group, type Mesh, type MeshStandardMaterial, type Material } from 'three';
import { decode, type ModelInfo } from '../../src/render/models/library.ts';
import { foundryPassengers, foundryStaff } from '../../src/render/models/foundry-wardrobe.ts';
import { writeModel } from './format.ts';
import { wardrobe, WardrobeFit } from './foundry/wardrobe-v1.ts';

export const FOUNDRY_PEOPLE = [...new Set([...foundryPassengers, ...Object.values(foundryStaff)])];
const dir=new URL('../../public/models/',import.meta.url);
const original=JSON.parse(readFileSync(new URL('index.json',dir),'utf8')).models as ModelInfo[];
interface Definition { id: string; name: string; primary: string; accent: string }

export function convertFoundryPerson(root: Group, def: Definition, out: string): ModelInfo {
  const [donor,groups]=wardrobe[def.id];
  const human=original.find(m=>m.id===donor);
  if(!human)throw Error('Missing wardrobe performer '+donor);
  const data=readFileSync(new URL(human.file,dir));
  const base=decode(human,data.buffer.slice(data.byteOffset,data.byteOffset+data.byteLength),true);
  const fit=new WardrobeFit(base),geometry=base.geometry;
  const positions=Array.from(geometry.getAttribute('position').array);
  const bones=Array.from(geometry.getAttribute('bone').array);
  const slots=Array.from(geometry.getAttribute('slot').array);
  const triangles:number[]=[], sourceIndex=geometry.index!;
  const palette=[...human.palette],parts=[...human.parts!];
  for(let i=0;i<sourceIndex.count;i+=3){
    const face=[sourceIndex.getX(i),sourceIndex.getX(i+1),sourceIndex.getX(i+2)];
    if(!fit.hidePart(parts[slots[face[0]]],groups)) triangles.push(...face);
  }
  // Preserve skin, eyes, hair, shoes and hands. Tint the actual human's existing
  // outer garment in the catalog livery, retaining its original shaded panels.
  const coat=parts.includes('coat')?'coat':'top';
  const garment=parts.map((p,i)=>p===coat?i:-1).filter(i=>i>=0);
  const brightest=Math.max(...garment.map(i=>Math.max(...palette.slice(i*3,i*3+3))));
  const colour=new Color(def.primary);
  for(const i of garment){
    const brightness=Math.max(...palette.slice(i*3,i*3+3));
    const shade=.36+.64*brightness/Math.max(.01,brightest);
    palette.splice(i*3,3,colour.r*shade,colour.g*shade,colour.b*shade);
    parts[i]='Catalog cloth';
  }
  if(def.id==='senior-traveller') for(let i=0;i<parts.length;i++) {
    if(parts[i]!=='hair') continue;
    const shade=.38+.46*Math.max(...palette.slice(i*3,i*3+3));
    palette.splice(i*3,3,shade*1.03,shade,shade*.96);
    parts[i]='Silver hair';
  }
  // Hinge the microphone down to the corner of the human mouth. Its original
  // catalog setting points further up to reach across a much taller helmet.
  const boom=root.getObjectByName('GateHeadset');
  if(boom){boom.rotation.x+=.42;boom.rotation.y+=.12;}
  const paint=new Map<Material,number>(),vertices=new Map<string,number>();
  const point=new Vector3(), inverse=new Matrix4();
  root.updateMatrixWorld(true);
  for(const name of groups){
    const group=root.getObjectByName(name);
    if(!group || !group.parent || !('isBone' in group.parent)) throw Error('Missing named wardrobe attachment '+name+' on '+def.id);
    const parent=group.parent;
    inverse.copy(parent.matrixWorld).invert();
    group.traverseVisible(child=>{
      const mesh=child as Mesh;
      if(!mesh.isMesh) return;
      const mat=mesh.material as MeshStandardMaterial;
      if(!mat.color || Array.isArray(mat))throw Error('Unsupported accessory material: '+name);
      let slot=paint.get(mat);
      if(slot===undefined){
        slot=parts.length;paint.set(mat,slot);palette.push(mat.color.r,mat.color.g,mat.color.b);parts.push(mat.name);
      }
      const pos=mesh.geometry.getAttribute('position'),idx=mesh.geometry.index;
      for(let t=0;t<(idx?.count??pos.count);t++){
        const v=idx?idx.getX(t):t;
        point.fromBufferAttribute(pos,v).applyMatrix4(mesh.matrixWorld).applyMatrix4(inverse);
        const bone=fit.point(point,group,parent.name);
        const key=[bone,slot,...point.toArray().map(n=>Math.round(n*1e6))].join(',');
        let index=vertices.get(key);
        if(index===undefined){
          index=slots.length;vertices.set(key,index);slots.push(slot);bones.push(bone);positions.push(point.x,point.y,point.z);
        }
        triangles.push(index);
      }
    });
  }
  const {bytes,...file}=writeModel(out,def.id,{positions,slots,bones,triangles,matrices:Array.from(base.poses!)});
  if(bytes>512*1024)throw Error('Oversize character '+def.id+' '+bytes);
  return {...human,...file,id:def.id,name:def.name,source:'form-foundry',humanBase:donor,
    palette,parts,claimRest:fit.rest,page:human.page,
    credit:human.credit+'; '+def.name+' wardrobe by Yanfeng Liu, Form Foundry (MIT)',
    changed:'Airport wardrobe v1 fits original Form Foundry accessories and uniform colours to the credited animated human.'};
}
