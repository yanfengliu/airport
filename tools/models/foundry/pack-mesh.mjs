// Bake the authored transforms and the studio's linear vertex colours into the airport format.
import { Vector3, Color } from 'three';
import { writeModel } from '../format.ts';

export function compactProp(root, def, out, gripSpec) {
  const gripNode = typeof gripSpec === 'string' ? gripSpec : undefined, gripAxis = gripSpec?.axis;
  const positions=[], triangles=[], slots=[], colours=[], opacity=[], palette=new Map(), vertices=new Map();
  const v=new Vector3(), c=new Color(), surface=new Color();
  root.updateMatrixWorld(true);
  const handleIndices=new Set();
  let handle=null;
  const grip=gripNode && root.getObjectByName(gripNode);
  if(gripNode && !grip)throw Error(def.id+' has no '+gripNode);
  const outerAxis=gripAxis ?? (gripNode==='EndPullHandle' ? 'x':'y');
  let extreme=-Infinity;
  root.traverseVisible(obj=>{
    if(!obj.isMesh)return;
    const geo=obj.geometry, pos=geo.getAttribute('position'), rgb=geo.getAttribute('color');
    const mats=Array.isArray(obj.material)?obj.material:[obj.material];
    const groups=geo.groups.length?geo.groups:[{start:0,count:geo.index?.count??pos.count,materialIndex:0}];
    let onGrip=false;
    for(let n=obj;n;n=n.parent)if(n===grip)onGrip=true;
    for(const group of groups){
      const mat=mats[group.materialIndex]??mats[0];
      for(let i=group.start;i<group.start+group.count;i++){
        const j=geo.index?geo.index.getX(i):i;
        v.fromBufferAttribute(pos,j).applyMatrix4(obj.matrixWorld);
        // A crossbar runs across its handle. Use the point nearest its centre at the extreme.
        if((onGrip || gripAxis) && (v[outerAxis]>extreme+.0005 || (Math.abs(v[outerAxis]-extreme)<=.0005 &&
          (outerAxis==='y'?Math.abs(v.x):Math.abs(v.z))<(outerAxis==='y'?Math.abs(handle?.[0]??Infinity):Math.abs(handle?.[2]??Infinity))))){
          extreme=v[outerAxis];handle=v.toArray();
        }
        c.copy(mat.color);
        if(rgb && mat.vertexColors)c.multiply(surface.fromBufferAttribute(rgb,j));
        // Quantizing tiny baked tone differences preserves the material palette in eight bits.
        const alpha=mat.transparent?mat.opacity:1;
        const key=c.getHexString()+'-'+alpha;
        let slot=palette.get(key);
        if(slot===undefined){
          if(colours.length/3<256){slot=colours.length/3;colours.push(c.r,c.g,c.b);opacity.push(alpha);}
          else {let nearest=Infinity;for(let k=0;k<colours.length;k+=3){const d=(opacity[k/3]-alpha)**2*16+(colours[k]-c.r)**2+(colours[k+1]-c.g)**2+(colours[k+2]-c.b)**2;if(d<nearest){nearest=d;slot=k/3;}}}
          palette.set(key,slot);
        }
        const coord=[v.x,v.y,v.z].map(n=>Math.round(n*1e5));
        const vertexKey=coord.join(',')+','+slot+','+Number(onGrip);
        let index=vertices.get(vertexKey);
        if(index===undefined){index=slots.length;vertices.set(vertexKey,index);positions.push(...coord.map(n=>n/1e5));slots.push(slot);}
        if(onGrip)handleIndices.add(index);
        triangles.push(index);
      }
    }
  });
  const data=writeModel(out,def.id,{positions,slots,triangles});
  if(data.bytes>512*1024)throw Error(def.id+' exceeds the compact asset size gate: '+data.bytes);
  const ranges=[];
  for(const index of [...handleIndices].sort((a,b)=>a-b)){
    if(ranges.length && ranges.at(-2)+ranges.at(-1)===index)ranges[ranges.length-1]++;
    else ranges.push(index,1);
  }
  const joint=def.riggedParts.find(r=>r.name===gripNode);
  const pull=joint?.type==='slide'?{axis:outerAxis,travel:joint.range[1],ranges}:undefined;
  return {id:def.id,...(pull?{pull}:{}),name:def.name,...(opacity.some(a=>a<1)?{opacity}:{}),role:'prop',category:'prop',source:'form-foundry',credit:def.name+' by Yanfeng Liu, Form Foundry (MIT)',
    page:'',changed:'Baked authored geometry and material colors into the airport instance format',size:data.box.slice(3),
    ...data,palette:colours.map(v=>+v.toFixed(5)),...(handle?{grip:handle.map(n=>+n.toFixed(5))}:{})};
}
