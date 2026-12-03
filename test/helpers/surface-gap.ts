// Independent contact check against the drawn faces. Cull triangles outside each ray's
// horizontal column before Three's ray/triangle intersection, including the mesh's draw range.
import { BufferGeometry, Matrix4, Mesh, Ray, Vector3 } from 'three';

interface Face {a:Vector3; b:Vector3; c:Vector3; minX:number; maxX:number; minZ:number; maxZ:number}
const cache = new WeakMap<Mesh,{world:Matrix4; bins:Map<number,Face[]>}>();
const key = (x:number,z:number) => x*100000+z;
const bin = (v:number) => Math.floor(v*4);

function columns(mesh:Mesh) {
  const known = cache.get(mesh);
  if (known?.world.equals(mesh.matrixWorld)) return known.bins;
  const shape = mesh.geometry, attr = shape.getAttribute('position'), indices = shape.getIndex()!;
  const bins = new Map<number,Face[]>();
  const start = shape.drawRange.start, end = Math.min(indices.count,start+shape.drawRange.count);
  const at = (i:number) => new Vector3().fromBufferAttribute(attr,indices.getX(i)).applyMatrix4(mesh.matrixWorld);
  for (let i=start;i<end;i+=3) {
    const a=at(i), b=at(i+1), c=at(i+2);
    const minX=Math.min(a.x,b.x,c.x), maxX=Math.max(a.x,b.x,c.x), minZ=Math.min(a.z,b.z,c.z), maxZ=Math.max(a.z,b.z,c.z);
    const triangle = {a,b,c,minX,maxX,minZ,maxZ};
    for(let x=bin(minX);x<=bin(maxX);x++) for(let z=bin(minZ);z<=bin(maxZ);z++) {
      const cell=key(x,z), faces=bins.get(cell);
      if (faces) faces.push(triangle); else bins.set(cell,[triangle]);
    }
  }
  cache.set(mesh,{world:mesh.matrixWorld.clone(),bins});
  return bins;
}

/**
 * How far above the drawn faces below it the lowest point of the underside of a shape is, sampled
 * across every face of it that looks up or down (not only at its corners, which may all lie over
 * the grooves between a belt's slats): negative where it sinks into them. Faces more than `reach`
 * above a point are not under it.
 */
export function undersideGap(shape:BufferGeometry, transform:Matrix4, ground:Mesh, reach=0.05, steps=6):number {
  const bins=columns(ground), attr=shape.getAttribute('position'), indices=shape.getIndex()!;
  const a=new Vector3(), b=new Vector3(), c=new Vector3(), ab=new Vector3(), ac=new Vector3(), p=new Vector3(), hit=new Vector3();
  const ray=new Ray(new Vector3(),new Vector3(0,-1,0));
  let lowest=Infinity;
  for (let i=0;i<indices.count;i+=3) {
    a.fromBufferAttribute(attr,indices.getX(i)).applyMatrix4(transform);
    b.fromBufferAttribute(attr,indices.getX(i+1)).applyMatrix4(transform);
    c.fromBufferAttribute(attr,indices.getX(i+2)).applyMatrix4(transform);
    ab.subVectors(b,a); ac.subVectors(c,a);
    // Faces that look up or down: the top ones lie above the underside, so do not lower the result.
    const normal=new Vector3().crossVectors(ab,ac);
    if (Math.abs(normal.y) < 0.3*normal.length()) continue;
    for (let s=0;s<=steps;s++) for (let t=0;s+t<=steps;t++) {
      p.copy(a).addScaledVector(ab,s/steps).addScaledVector(ac,t/steps);
      const faces=bins.get(key(bin(p.x),bin(p.z)));
      if (!faces) continue;
      ray.origin.set(p.x,p.y+reach,p.z);
      for (const f of faces) {
        if(p.x<f.minX || p.x>f.maxX || p.z<f.minZ || p.z>f.maxZ) continue;
        if(ray.intersectTriangle(f.a,f.b,f.c,false,hit)) lowest=Math.min(lowest,p.y-hit.y);
      }
    }
  }
  return lowest;
}

/**
 * Points of the underside of a shape, in its own space, each with how far above the drawn faces
 * below it it is: sampled on every face of it that looks down, no further apart than `spacing`, so
 * that a long thing resting on one small part of it is seen to; faces more than `reach` above a
 * point are not under it. Points over nothing drawn are left out.
 */
export function undersideSamples(shape:BufferGeometry, transform:Matrix4, ground:Mesh, spacing=0.03, reach=0.05):{at:Vector3; gap:number}[] {
  const bins=columns(ground), attr=shape.getAttribute('position'), indices=shape.getIndex()!;
  const a=new Vector3(), b=new Vector3(), c=new Vector3(), la=new Vector3(), lb=new Vector3(), lc=new Vector3(), p=new Vector3(), hit=new Vector3();
  const ray=new Ray(new Vector3(),new Vector3(0,-1,0)), out:{at:Vector3; gap:number}[]=[];
  for (let i=0;i<indices.count;i+=3) {
    la.fromBufferAttribute(attr,indices.getX(i)); lb.fromBufferAttribute(attr,indices.getX(i+1)); lc.fromBufferAttribute(attr,indices.getX(i+2));
    a.copy(la).applyMatrix4(transform); b.copy(lb).applyMatrix4(transform).sub(a); c.copy(lc).applyMatrix4(transform).sub(a);
    const normal=new Vector3().crossVectors(b,c);
    if (normal.y > -0.3*normal.length()) continue;
    const steps=Math.max(1,Math.ceil(Math.max(b.length(),c.length(),b.distanceTo(c))/spacing));
    for (let s=0;s<=steps;s++) for (let t=0;s+t<=steps;t++) {
      p.copy(a).addScaledVector(b,s/steps).addScaledVector(c,t/steps);
      const faces=bins.get(key(bin(p.x),bin(p.z)));
      if (!faces) continue;
      ray.origin.set(p.x,p.y+reach,p.z);
      let gap=Infinity;
      for (const f of faces) {
        if(p.x<f.minX || p.x>f.maxX || p.z<f.minZ || p.z>f.maxZ) continue;
        if(ray.intersectTriangle(f.a,f.b,f.c,false,hit)) gap=Math.min(gap,p.y-hit.y);
      }
      if (gap<Infinity) out.push({at:new Vector3().copy(la).addScaledVector(lb.clone().sub(la),s/steps).addScaledVector(lc.clone().sub(la),t/steps),gap});
    }
  }
  return out;
}

export function surfaceGap(shape:BufferGeometry, transform:Matrix4, ground:Mesh, ceiling=1.55):number {
  const bins=columns(ground), attr=shape.getAttribute('position'), p=new Vector3(), hit=new Vector3();
  const ray=new Ray(new Vector3(),new Vector3(0,-1,0));
  let lowest=Infinity;
  for(let i=0;i<attr.count;i++) {
    p.fromBufferAttribute(attr,i).applyMatrix4(transform);
    const faces=bins.get(key(bin(p.x),bin(p.z)));
    if(!faces) continue;
    ray.origin.set(p.x,ceiling,p.z);
    for (const f of faces) {
      if(p.x<f.minX || p.x>f.maxX || p.z<f.minZ || p.z>f.maxZ) continue;
      if(ray.intersectTriangle(f.a,f.b,f.c,true,hit)) lowest=Math.min(lowest,p.y-hit.y);
    }
  }
  return lowest;
}
