// Height of the uppermost rendered triangle beneath a point. Equipment meshes are rigid,
// so each small horizontal bin can keep its triangle list for every transfer and replay.
import { BufferGeometry, Matrix4, Vector3 } from 'three';

interface Face { x:number; y:number; z:number; ux:number; uy:number; uz:number; vx:number; vy:number; vz:number; inv:number }
const binsPerMetre = 32;
const corners = new WeakMap<BufferGeometry,readonly Vector3[]>();

/** Flat-shaded triangles repeat shared positions for their separate normals and colours. */
export function distinctCorners(shape:BufferGeometry):readonly Vector3[] {
  const previous = corners.get(shape);
  if (previous) return previous;
  const vertices = new Map<string, Vector3>(), point = new Vector3(), p = shape.getAttribute('position');
  for (let i=0; i<p.count; i++) {
    point.fromBufferAttribute(p,i);
    const key = point.x+','+point.y+','+point.z;
    if (!vertices.has(key)) vertices.set(key,point.clone());
  }
  const list = [...vertices.values()];
  corners.set(shape,list);
  return list;
}


export class SupportSurface {
  private readonly cells: Face[][];
  private readonly width: number;
  private readonly depth: number;
  private readonly x0: number;
  private readonly z0: number;

  constructor(shape: BufferGeometry, transform = new Matrix4()) {
    if (!shape.boundingBox) shape.computeBoundingBox();
    const box = shape.boundingBox!.clone().applyMatrix4(transform);
    this.x0 = box.min.x;
    this.z0 = box.min.z;
    this.width = Math.ceil((box.max.x-box.min.x)*binsPerMetre)+1;
    this.depth = Math.ceil((box.max.z-box.min.z)*binsPerMetre)+1;
    this.cells = Array.from({length:this.width*this.depth}, () => []);
    const positions = shape.getAttribute('position'), indices = shape.getIndex()!;
    const a = new Vector3(), u = new Vector3(), v = new Vector3();
    for (let i=0; i<indices.count; i+=3) {
      a.fromBufferAttribute(positions,indices.getX(i)).applyMatrix4(transform);
      u.fromBufferAttribute(positions,indices.getX(i+1)).applyMatrix4(transform).sub(a);
      v.fromBufferAttribute(positions,indices.getX(i+2)).applyMatrix4(transform).sub(a);
      const det = u.x*v.z-u.z*v.x;
      if (det >= -1e-10) continue;
      const face = {x:a.x,y:a.y,z:a.z,ux:u.x,uy:u.y,uz:u.z,vx:v.x,vy:v.y,vz:v.z,inv:1/det};
      const x0 = Math.max(0,this.column(a.x+Math.min(0,u.x,v.x)));
      const x1 = Math.min(this.width-1,this.column(a.x+Math.max(0,u.x,v.x)));
      const z0 = Math.max(0,this.row(a.z+Math.min(0,u.z,v.z)));
      const z1 = Math.min(this.depth-1,this.row(a.z+Math.max(0,u.z,v.z)));
      for(let z=z0; z<=z1; z++) for(let x=x0; x<=x1; x++) this.cells[z*this.width+x].push(face);
    }
  }
  private column(x:number):number { return Math.floor((x-this.x0)*binsPerMetre); }
  private row(z:number):number { return Math.floor((z-this.z0)*binsPerMetre); }

  at(x:number,z:number):number {
    const col = this.column(x), row = this.row(z);
    if (col<0 || col>=this.width || row<0 || row>=this.depth) return -Infinity;
    let top = -Infinity;
    for (const f of this.cells[row*this.width+col]) {
      const dx=x-f.x, dz=z-f.z;
      const u=(dx*f.vz-dz*f.vx)*f.inv, v=(f.ux*dz-f.uz*dx)*f.inv;
      if(u>=-1e-8 && v>=-1e-8 && u+v<=1.00000001) top=Math.max(top,f.y+u*f.uy+v*f.vy);
    }
    return top;
  }
}
