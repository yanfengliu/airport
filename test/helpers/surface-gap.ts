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
