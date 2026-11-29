// The baggage cart holds nine loose cases per layer. The supporting case's actual shell or wheel
// bears the upper case, whether the transfer runs toward the cart or back into the hold.
import { BufferGeometry, Matrix4 } from 'three';
import { distinctCorners, SupportSurface } from './support-surface.ts';

const separations = new WeakMap<BufferGeometry,WeakMap<BufferGeometry,number>>();
const tops = new WeakMap<BufferGeometry,SupportSurface>(), bottoms = new WeakMap<BufferGeometry,SupportSurface>();
const faceUp = new Matrix4().makeRotationX(-Math.PI/2), faceDown = new Matrix4().makeRotationX(Math.PI/2);
function surface(shape:BufferGeometry,cache:WeakMap<BufferGeometry,SupportSurface>,turn:Matrix4):SupportSurface {
  let value=cache.get(shape);
  if (!value) { value=new SupportSurface(shape,turn); cache.set(shape,value); }
  return value;
}

/** Vertical separation between origins of two flat cases. Test the vertices of both shells. */
export function stackSeparation(lower:BufferGeometry, upper:BufferGeometry):number {
  let above=separations.get(lower);
  if(!above) { above=new WeakMap(); separations.set(lower,above); }
  const previous=above.get(upper);
  if(previous!==undefined) return previous;
  const top=surface(lower,tops,faceUp), underside=surface(upper,bottoms,faceDown);
  let h=-Infinity;
  for(const b of distinctCorners(upper)) h=Math.max(h,top.at(b.x,-b.y)-b.z);
  for(const a of distinctCorners(lower)) h=Math.max(h,a.z+underside.at(a.x,a.y));
  if(!Number.isFinite(h)) h=lower.boundingBox!.max.z-upper.boundingBox!.min.z;
  above.set(upper,h);
  return h;
}
