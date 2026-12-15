// A family keeps a place for the person lifting the next case. At the belt the
// waiting positions spread along its rim, leaving the central handoff point free.
import type { Fittings } from '../../sim/terminal/fittings.ts';
import type { ClaimAisles } from '../../sim/terminal/claim-aisles.ts';

const MEMBER_OFFSET = [0.68, 0.68, 1.39, 1.39];
// Registered running poses extend up to 0.806 m below the height of the belt.
// The tallest passenger scales this to 0.854 m. Leave a little room for a stride.
export const CLAIM_BODY_CLEARANCE = 0.88;
const side = (member:number) => member % 2 ? 1 : -1;
const clamp = (x:number,min:number,max:number) => Math.max(min,Math.min(max,x));
const turn = (to:number,from:number) => Math.atan2(Math.sin(to-from),Math.cos(to-from));

interface Hull { ring:number[]; radius:number; west:number; east:number; north:number; south:number }
interface State { serial:number; x:number; y:number; angle:number }
export interface ClaimRow { cos:number; sin:number; spread:number; entrance:number; offsetX:number; offsetY:number }

export function placeInClaimRow(row:ClaimRow, member:number, size:number, x:number, y:number, fromWide=false):[number,number] {
  if (size===1) return [x+row.offsetX,y+row.offsetY];
  let left=side(member)*((member<2 ? .31 : .275)*(1-row.spread)+MEMBER_OFFSET[member]*row.spread);
  let back=member<2 ? 0 : .75*(1-row.spread);
  if (fromWide && row.entrance<1) {
    // A distant four-abreast group makes its two rows first. Only then move
    // sideways: its inner adult and child have opposite lateral ordering.
    const lateral=(member-(size-1)/2)*.55, depth=(member%2)*.35;
    left=lateral+(left-lateral)*Math.max(0,2*row.entrance-1);
    back=depth+(back-depth)*Math.min(1,2*row.entrance);
  }
  return [x + row.offsetX + left*row.cos - back*row.sin, y + row.offsetY + left*row.sin + back*row.cos];
}

function beltHulls(fittings:Fittings):Hull[] {
  return fittings.carousels.map(c => {
    // A round-ended unit is the set of points within one radius of a line.
    // Following that line gives a smooth normal around both semicircles.
    const half=(c.length-c.width)/2, dx=half*Math.cos(c.heading), dy=half*Math.sin(c.heading);
    const ring=c.track?.outline ?? [c.x-dx,c.y-dy,c.x+dx,c.y+dy], radius=c.track ? 0 : c.width/2;
    const xs=ring.filter((_,i)=>i%2===0), ys=ring.filter((_,i)=>i%2===1);
    return {ring,radius,west:Math.min(...xs)-radius,east:Math.max(...xs)+radius,south:Math.min(...ys)-radius,north:Math.max(...ys)+radius};
  });
}

/** Continuously turn a row to lie in the clear half-plane beside a measured belt.
 * Positions depend on the party's actual path, shared by both levels of detail.
 * Limiting the turn before reaching the rim avoids a sudden pivot at a corner. */
export class ClaimRows {
  private fittings?:Fittings;
  private hulls:Hull[]=[];
  private parties = new Map<number,State>();

  at(fittings:Fittings|null, aisles:ClaimAisles|undefined, id:number, serial:number, size:number,
    x:number,y:number,heading:number):ClaimRow|undefined {
    if (!fittings || !aisles || size<1 || size>4) return;
    if (this.fittings!==fittings) { this.fittings=fittings; this.hulls=beltHulls(fittings); this.parties.clear(); }
    let d=Infinity, nx=0, ny=0;
    const reach=size===1 ? CLAIM_BODY_CLEARANCE : 12;
    for (const h of this.hulls) {
      if (x<h.west-reach || x>h.east+reach || y<h.south-reach || y>h.north+reach) continue;
      const r=h.ring;
      for (let i=0,j=r.length-2;i<r.length;j=i,i+=2) {
        const dx=r[i]-r[j], dy=r[i+1]-r[j+1];
        const along=clamp(((x-r[j])*dx+(y-r[j+1])*dy)/(dx*dx+dy*dy),0,1);
        const vx=x-r[j]-along*dx, vy=y-r[j+1]-along*dy, gap=Math.hypot(vx,vy);
        if (gap>0 && gap-h.radius<d) { d=gap-h.radius; nx=vx/gap; ny=vy/gap; }
        if (h.radius) break; // One centreline segment.
      }
    }
    if (d>=reach) { this.parties.delete(id); return; }
    const shift=Math.max(0, CLAIM_BODY_CLEARANCE-d), offsetX=shift*nx, offsetY=shift*ny;
    if (size===1) return {cos:1,sin:0,spread:0,entrance:1,offsetX,offsetY};
    const old=this.parties.get(id);
    const following=old?.serial===serial && Math.hypot(x-old.x,y-old.y)<6;
    let angle=following ? old.angle : heading+Math.PI/2;
    const spread=clamp((10-d)/4,0,1);
    if (following) {
      const travel=Math.hypot(x-old.x,y-old.y);
      if (d>=10) angle=heading+Math.PI/2;
      else angle+=clamp(turn(heading+Math.PI/2,angle),-travel*.65,travel*.65)*(1-spread);
    }
    const radius=MEMBER_OFFSET[size-1];
    if (d<CLAIM_BODY_CLEARANCE+2*radius) {
      let tangent=Math.atan2(nx,-ny);
      if (Math.cos(tangent-angle)<0) tangent+=Math.PI;
      const allowed=clamp((d-CLAIM_BODY_CLEARANCE)/(2*radius),0,1)*Math.PI/2;
      angle=tangent+clamp(turn(angle,tangent),-allowed,allowed);
      // A gently indented surveyed polygon can have a second face close to a
      // supporting tangent. Check the whole row against all nearby islands.
      const clear=(a:number) => {
        const u=Math.cos(a)*radius, v=Math.sin(a)*radius;
        return aisles.clear(x+offsetX-u,y+offsetY-v,x+offsetX+u,y+offsetY+v);
      };
      if (!clear(angle)) {
        for (let i=1;i<=90;i++) {
          const a=i*Math.PI/180;
          if (clear(angle+a)) { angle+=a; break; }
          if (clear(angle-a)) { angle-=a; break; }
        }
      }
    }
    this.parties.set(id,{serial,x,y,angle});
    return {cos:Math.cos(angle),sin:Math.sin(angle),spread,entrance:clamp((12-d)/2,0,1),offsetX,offsetY};
  }
}
