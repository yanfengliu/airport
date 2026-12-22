// A 6.35 m catalogue run contains four posts and three webs. A short
// return round the end of the queue must not flatten the feet into
// blades. Reuse one original upright and resize only the middle web.
// Polyfork Queue Barrier Stanchion Run, CC BY 4.0, see model credits.
import * as T from 'three';
import { FLOOR } from '../../sim/terminal/plan.ts';
import type { Terminals } from '../../sim/terminal/terminals.ts';
import type { Fittings } from '../../sim/terminal/fittings.ts';
import { placement } from '../models/library.ts';
import { MeshBuilder, rgb } from '../builder.ts';

type Rope = Fittings['ropes'][number];
export interface Post { x:number; y:number; h:number }
export interface Tape { a:Post; b:Post; span:number }

const key = (x:number,y:number) => Math.round(x*1000)+':'+Math.round(y*1000);
const segment = (floor:number,pts:number[]) => floor+':'+pts.join(',');

/** Insert a junction post wherever a perpendicular belt lands on another,
 * then divide the length between fixed endpoints into nearly 2 m spans. */
export function fitQueue(ropes: readonly Rope[], heightAt:(floor:number,x:number,y:number)=>number) {
  const feet = new Map<string,Post>(), links: Tape[] = [];
  const at = (f:number,x:number,y:number) => {
    const id = f+':'+key(x,y);
    let p = feet.get(id);
    if (!p) {
      p={x,y,h:heightAt(f,x,y)};
      feet.set(id,p);
    }
    return p;
  };
  const corners = ropes.flatMap(({floor,pts}) => {
    const p=[];
    for (let i=0; i<pts.length; i+=2) p.push({floor,x:pts[i],y:pts[i+1]});
    return p;
  });
  const used = new Set<string>();
  for (const { floor, pts } of ropes) for (let i=2; i<pts.length; i+=2) {
    const x=pts[i-2], y=pts[i-1], dx=pts[i]-x, dy=pts[i+1]-y;
    const length=Math.hypot(dx,dy);
    if (length<.5) continue;
    const c=dx/length, s=dy/length;
    const joins=[length];
    for (const corner of corners) {
      if (corner.floor!==floor) continue;
      const u=corner.x-x, v=corner.y-y, d=c*u+s*v;
      if (d>.002 && d<length-.002 && Math.abs(s*u-c*v)<.002) joins.push(d);
    }
    joins.sort((a,b)=>a-b);
    let start=0, a=at(floor,x,y);
    for (const end of joins) {
      if (end-start<.002) continue;
      const n=Math.ceil((end-start)/2.25);
      for (let j=1;j<=n;j++) {
        const d=start+(end-start)*j/n;
        const b=at(floor,x+c*d,y+s*d);
        const id=key(a.x,a.y)+'/'+key(b.x,b.y);
        if (!used.has(id)) {
          links.push({ a,b,span:Math.hypot(a.x-b.x,a.y-b.y) });
          used.add(id);
          used.add(key(b.x,b.y)+'/'+key(a.x,a.y));
        }
        a=b;
      }
      start=end;
    }
  }
  return { posts:[...feet.values()], links };
}

const trim = [0x263345,0x465568,0x434f5e,0x425260,0x101922,0x142e56].map(rgb);
const receptor = rgb(0x15202d);

export function queueMesh(source:T.BufferGeometry, posts:Post[], links:Tape[], arrivals:boolean) {
  const {position:p, slot} = source.attributes, index = source.getIndex()!;
  const foot = new MeshBuilder(), tape = new MeshBuilder();
  const web: number[] = [];
  for (let i=0; i<index.count; i+=3) {
    const a=index.getX(i), b=index.getX(i+1), c=index.getX(i+2);
    if (p.getX(a) < -2.5 && slot.getX(a)<4) {
      const vertex = (k:number) => {
        const finish = slot.getX(k);
        return foot.vertex(p.getX(k)+3,-p.getZ(k),p.getY(k),0,0,0,
          finish===3 && p.getY(k)>.85 ? receptor : trim[finish]);
      };
      foot.tri(vertex(a),vertex(b),vertex(c));
    }
    if (slot.getX(a)>=4 && Math.abs(p.getX(a))<1) web.push(a,b,c);
  }
  for (const { a,b,span } of links) {
    const c=(b.x-a.x)/span, s=(b.y-a.y)/span;
    const vertex = (i:number) => {
      const x=p.getX(i), z=p.getZ(i);
      const clip=slot.getX(i)===4;
      // Leave the 69 mm between the post axis and the end of the
      // web unchanged. The 18 mm clip overlaps both parts.
      const t=x/.931, length=span/2-.069;
      const u=clip ? span/2+Math.sign(x)*(span/2-1+Math.abs(x)) : span/2+t*length;
      const sag = clip ? 0 : .03*(1-t*t)*(1-(length/.931)**2);
      const h=a.h+(b.h-a.h)*u/span+p.getY(i)+sag;
      return tape.vertex(a.x+c*u+s*z,a.y+s*u-c*z,h,0,0,0,trim[slot.getX(i)]);
    };
    for (let k=0; k<web.length; k+=3) tape.tri(vertex(web[k]),vertex(web[k+1]),vertex(web[k+2]));
  }
  const mast=foot.build(), nylon=tape.build();
  mast.computeVertexNormals();
  nylon.computeVertexNormals();
  const group=new T.Group();
  group.name = 'interior-' + (arrivals ? 'down' : 'up') + '-counter-queues';
  const stands=new T.InstancedMesh(mast,new T.MeshStandardMaterial({vertexColors:true,roughness:.4,metalness:.35}),posts.length);
  const transform=new T.Matrix4();
  posts.forEach((at,i)=>stands.setMatrixAt(i,placement(transform,at.x,at.y,at.h,0)));
  stands.computeBoundingSphere();
  stands.receiveShadow=true;
  const belts=new T.Mesh(nylon,new T.MeshLambertMaterial({vertexColors:true}));
  belts.receiveShadow=true;
  stands.name='counter-posts';
  belts.name='counter-webbing';
  group.add(stands,belts);
  return group;
}

/** Only replace the exact spans belonging to check-in rows. Security,
 * customs, shops and baggage service keep their existing assemblies. */
export function checkinQueues(t:Terminals, arrivals:boolean, model:T.BufferGeometry) {
  const fitted = new Map<string,Rope>();
  for (const r of t.fittings.ropes) if ((r.floor === FLOOR.arrivals)===arrivals)
    fitted.set(segment(r.floor,r.pts),r);
  const served = new Set<Rope>();
  const posts:Post[] = [], links:Tape[] = [];
  for (const [id,q] of t.queues) {
    const p=t.plan.places[id];
    if (p.kind!=='checkin' || (p.floor===FLOOR.arrivals)!==arrivals) continue;
    const spans:Rope[]=[];
    for (const pts of q.ropes()) {
      const rope=fitted.get(segment(p.floor,pts));
      if (rope) { spans.push(rope); served.add(rope); }
    }
    const result=fitQueue(spans,t.plan.heightAt);
    posts.push(...result.posts);
    links.push(...result.links);
  }
  if (!posts.length) return null;
  return { mesh:queueMesh(model,posts,links,arrivals),served };
}
