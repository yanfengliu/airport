// Keep the pitch and the breaks already cut into each registered twin.
// A curtain of opaque plugs following the seat rows creates false gaps
// whenever the seat pitch differs from the spacing of the fuselage frames.
import { BufferGeometry, Color, Float32BufferAttribute, Uint8BufferAttribute, Vector3 } from 'three';
import type { AircraftType } from '../../sim/fleet.ts';

const circle = Array.from({length:12},(_,i)=>{
  const t=Math.PI*i/6, x=Math.cos(t), y=Math.sin(t);
  const r=(Math.abs(x)**2.65+Math.abs(y)**2.65)**(-1/2.65);
  return [x*r,y*r] as const;
});

export function fitPanes(g: BufferGeometry, type: AircraftType, glass: number) {
  const p=g.getAttribute('position'), s=g.getAttribute('slot'), c=g.getAttribute('color');
  const index=g.index!, pane=type.body==='wide'?9:4;
  const positions=Array.from(p.array), colours=Array.from(c.array), slots=Array.from(s.array);
  const indices: number[]=[];
  const tint=new Color(), slope=new Vector3(), normal=new Vector3();
  const point=(i:number)=>new Vector3().fromBufferAttribute(p,i);
  const vertex=(v:Vector3,paint:number,isGlass=false)=>{
    positions.push(v.x,v.y,v.z);
    tint.setHex(paint);
    if (isGlass) tint.multiplyScalar(1+.64*(v.y-middle.y));
    colours.push(tint.r,tint.g,tint.b);
    return slots.push(isGlass?glass:0)-1;
  };
  const middle=new Vector3();
  const cutouts = new Map<string,Set<number>>();
  const key=(i:number)=>p.getX(i)+'/'+p.getY(i)+'/'+p.getZ(i);
  const apertures:Set<number>[]=[];
  for(let i=0;i<index.count;i+=3) {
    const a=index.getX(i), b=index.getX(i+1), d=index.getX(i+2);
    if (s.getX(a)!==pane || p.getX(a)>.386*type.length) {
      if (s.getX(a)===pane) for (const j of [a,b,d]) slots[j]=glass;
      continue;
    }
    // Identify each pane by its registered four-corner back face.
    const corners=[...new Set([a,b,d,index.getX(i+3),index.getX(i+4),index.getX(i+5)])];
    if (corners.length!==4 || corners.some(j=>s.getX(j)!==pane)) throw Error('Unexpected window aperture on '+type.id);
    const outer=new Set<number>();
    for(const j of corners) cutouts.set(key(j),outer);
    apertures.push(outer);
    i+=3;
  }
  // The source has a sill and two side reveals but leaves the head
  // open. Replace all three, closing to the real four sidewall edges.
  for(let i=0;i<index.count;i+=3) {
    const a=index.getX(i), b=index.getX(i+1), d=index.getX(i+2);
    const rim=cutouts.get(key(a)) ?? cutouts.get(key(b)) ?? cutouts.get(key(d));
    if (rim) {
      for(const j of [a,b,d]) if (!cutouts.has(key(j))) rim.add(j);
    } else indices.push(a,b,d);
  }
  for(const rim of apertures) {
    if (rim.size!==4) throw Error('Unexpected window reveal on '+type.id);
    const corners=[...rim].sort((l,r)=>p.getY(l)-p.getY(r));
    const [bl,br]=corners.slice(0,2).sort((l,r)=>p.getX(l)-p.getX(r));
    const [tl,tr]=corners.slice(2).sort((l,r)=>p.getX(l)-p.getX(r));
    const sign=Math.sign(p.getZ(bl));
    const tri=(a:number,b:number,c:number)=>sign>0?indices.push(a,b,c):indices.push(a,c,b);
    const right=point(br).sub(point(bl)).multiplyScalar(.5);
    slope.copy(point(tl)).sub(point(bl)).multiplyScalar(.5);
    middle.copy(point(bl)).add(right).add(slope);
    normal.copy(right).cross(slope).normalize().multiplyScalar(sign);
    const ring=(size:number,lift:number,paint:number,pane=false)=>circle.map(([u,v])=>{
      const at=middle.clone().addScaledVector(right,u*size).addScaledVector(slope,v*size);
      return vertex(at.addScaledVector(normal,lift),paint,pane);
    });
    // The first ring sits just inside the reveal. A shallow bevel gives
    // the dark elastomer seal a narrow edge light at grazing angles.
    const outside=ring(.983,-.002,new Color().fromBufferAttribute(c,bl).getHex());
    const square=[tr,tl,bl,br];
    for (let k=0;k<4;k++) {
      const corner=square[k];
      for (let i=3*k;i<3*k+3;i++) tri(corner,outside[(i+1)%12],outside[i]);
      tri(corner,square[(k+1)%4],outside[(k*3+3)%12]);
    }
    const seal=ring(.91,-.021,0x262e33);
    for(const [i,start] of outside.entries()) {
      const next=(i+1)%outside.length;
      tri(start,outside[next],seal[next]);
      tri(start,seal[next],seal[i]);
    }
    const inside=ring(.91,-.021,0x334d66,true);
    for(let j=2;j<inside.length;j++) tri(inside[0],inside[j-1],inside[j]);
  }
  g.setAttribute('position',new Float32BufferAttribute(positions,3));
  g.setAttribute('color',new Float32BufferAttribute(colours,3));
  g.setAttribute('slot',new Uint8BufferAttribute(slots,1));
  g.setIndex(indices);
  g.computeBoundingSphere();
}
