// At the airport-wide scale, retain the authored shell silhouette, colour and pull handle.
// A single convex shell and the handle take fewer than 90 triangles per traveller.
import { Box3, BoxGeometry, BufferGeometry, Float32BufferAttribute, Triangle, Vector3 } from 'three';
import { ConvexGeometry } from 'three/addons/geometries/ConvexGeometry.js';
import type { Model } from './library.ts';

const shapes = new WeakMap<Model,BufferGeometry>();

export function distantLuggage(model:Model):BufferGeometry {
  const saved = shapes.get(model);
  if (saved) return saved;
  const shape=model.geometry, p=shape.getAttribute('position'), slots=shape.getAttribute('slot'), indices=shape.getIndex()!;
  const areas=new Float64Array(model.info.palette.length/3), triangle=new Triangle();
  for(let i=0;i<indices.count;i+=3) {
    triangle.a.fromBufferAttribute(p,indices.getX(i));
    triangle.b.fromBufferAttribute(p,indices.getX(i+1));
    triangle.c.fromBufferAttribute(p,indices.getX(i+2));
    areas[slots.getX(indices.getX(i))]+=triangle.getArea();
  }
  // The material covering the largest surface is the shell or fabric, excluding rails and wheels.
  const shellSlot=areas.indexOf(Math.max(...areas)), box=new Box3(), shell:Vector3[]=[];
  for(let i=0;i<p.count;i++) if(slots.getX(i)===shellSlot) {
    const v=new Vector3().fromBufferAttribute(p,i); shell.push(v); box.expandByPoint(v);
  }
  const extremes=new Set<Vector3>();
  for(const x of [-1,0,1]) for(const y of [-1,0,1]) for(const z of [-1,0,1]) {
    if (!x && !y && !z) continue;
    const direction=new Vector3(x,y,z);
    let best=shell[0], projection=-Infinity;
    for(const v of shell) {const dot=v.dot(direction); if(dot>projection){projection=dot;best=v;}}
    extremes.add(best);
  }
  const vertices:number[]=[], colours:number[]=[];
  function append(part:BufferGeometry, colour:readonly number[]) {
    const xyz=part.getAttribute('position'), index=part.getIndex(), n=index?.count??xyz.count;
    for(let i=0;i<n;i++){
      const at=index?index.getX(i):i;
      vertices.push(xyz.getX(at),xyz.getY(at),xyz.getZ(at));
      colours.push(colour[0],colour[1],colour[2]);
    }
    part.dispose();
  }
  const colour=model.info.palette.slice(shellSlot*3,shellSlot*3+3);
  append(new ConvexGeometry([...extremes]),colour);
  const sideways=model.info.pull?.axis==='x', rod=[.085,.09,.1];
  const grip=new Vector3(...(model.info.grip??[0,.915,-.098] as const));
  if (model.info.pull) grip[model.info.pull.axis]+=model.info.pull.travel;
  const shoulder=sideways?box.max.x:box.max.y, top=sideways?grip.x:grip.y;
  const width=Math.min(.14,box.max.x-box.min.x), span=Math.max(.015,top-shoulder);
  function bar(x:number,y:number,z:number,w:number,h:number,d:number) {
    append(new BoxGeometry(w,h,d).translate(x,y,z),rod);
  }
  if(sideways) {
    for(const sign of [-1,1]) bar(shoulder+span/2,grip.y,grip.z+sign*width/2,span,.014,.014);
    bar(grip.x,grip.y,grip.z,.023,.023,width+.014);
  } else {
    for(const sign of [-1,1]) bar(grip.x+sign*width/2,shoulder+span/2,grip.z,.014,span,.014);
    bar(grip.x,grip.y,grip.z,width+.014,.023,.023);
  }
  const out=new BufferGeometry();
  out.setAttribute('position',new Float32BufferAttribute(vertices,3));
  out.setAttribute('color',new Float32BufferAttribute(colours,3));
  // Keep the distant shell on the deck. A long duffel travels on its wheeled end.
  if(sideways) out.rotateZ(Math.PI/2);
  out.computeBoundingBox();
  out.translate(0,-out.boundingBox!.min.y,0);
  out.computeVertexNormals(); out.computeBoundingSphere();
  shapes.set(model,out);
  return out;
}
