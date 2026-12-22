// The radome, cheek and three windscreens on each side replace the old
// tapered triangles. All six apertures belong to the pressure shell. The
// last ring uses the actual vertices of the neighbouring 16-sided section.
import { Color, Vector3 } from 'three';
import type { Airframe } from '../../shared/airframe.ts';

type Ring = [number, number, number, number];

export function noseJoint(f: Airframe): Ring {
  return f.stations.find(([x]) => x > f.doors.front.x+1)!;
}

// Interpolate in square root of distance from the tip, where a round
// section has a vertical tangent. Same stations as the ground outline.
function section(f: Airframe) {
  const shape = f.stations.slice().reverse().map(([x, centre, w, h]) => ({
    distance: Math.sqrt(f.half-x), point: new Vector3(centre,w,h),
  }));
  return (d: number) => {
    const t = Math.sqrt(d);
    let k = 1;
    while (shape[k].distance<t) k++;
    const a = shape[k-1], b = shape[k];
    const prev = shape[Math.max(0,k-2)], next = shape[k+1];
    const step = b.distance-a.distance, u = (t-a.distance)/step;
    const scale = u*(1-u)*step;
    const p = a.point.clone().lerp(b.point,u*u*(3-2*u));
    p.addScaledVector(b.point.clone().sub(prev.point),scale*(1-u)/(b.distance-prev.distance));
    p.addScaledVector(next.point.clone().sub(a.point),-scale*u/(next.distance-a.distance));
    // Stay inside the straight plan edge used by stand clearance.
    p.y = Math.min(p.y, a.point.y+(b.point.y-a.point.y)*(d-a.distance**2)/(b.distance**2-a.distance**2));
    return p;
  };
}

interface Shell {
  positions: number[];
  colours: number[];
  indices: number[];
  slots: number[];
}

/**
 * Windscreen mullions in metres aft of the tip, height on the Airbus
 * drawing and distance from the centre line. Derived from the top, front
 * and side elevations, A380 Aircraft Characteristics 2-2-0. The large
 * forward panels rake aft. Aft side panels are nearly vertical.
 */
const sill = [[1.83,6.95,0], [2.32,6.88,.94], [3.16,6.64,1.66], [3.83,6.70,1.97]];
const header = [[2.31,7.36,0], [2.73,7.47,.77], [3.16,7.47,1.22], [3.83,7.30,1.76]];
const pearl = 0xf1f3f5;
const half = 32;
const angle = Math.PI/half;
const perPane = 4;
const edge = 3*perPane;

export function fitNose(f: Airframe, {positions,colours,slots,indices}: Shell, glass: number) {
  const [joint, centre, width, height] = noseJoint(f);
  const aft = f.half-joint;
  const at = section(f);
  const byJoint: number[] = [];
  for (let i=0;i<slots.length;i++) if (Math.abs(positions[i*3]-joint)<.002) byJoint.push(i);
  const colour = new Color();
  function vertex(v: Vector3, paint: number, pane = false) {
    colour.setHex(paint);
    if (pane) colour.multiplyScalar(1+.45*(v.y-f.zc-.53));
    positions.push(v.x,v.y,v.z);
    colours.push(colour.r,colour.g,colour.b);
    return slots.push(pane ? glass : 0)-1;
  }
  const world = (i: number) => new Vector3().fromArray(positions,3*i);
  for (const sign of [-1,1]) {
    const tri = (a:number,b:number,c:number) => sign>0 ? indices.push(a,b,c) : indices.push(a,c,b);
    const quad = (a:number,b:number,c:number,d:number) => { tri(a,b,c); tri(c,d,a); };
    const point = (d:number, t:number) => {
      const {x:yc,y:w,z:h} = at(d);
      // Narrow the flight deck shoulders without flattening the radome
      // or lowering the crown. Leave the lower cargo hull elliptical.
      const pinch = t>Math.PI/2 ? 0 : .154*Math.exp(-(((d-3.32)/1.95)**2))*Math.sin(2*t)**2*(.38+.74*t);
      return new Vector3(f.half-d, yc+h*Math.cos(t)*(1-pinch), sign*w*Math.sin(t)*(1-pinch));
    };
    const skin = (p:Vector3, paint=pearl) => vertex(p,paint);
    const circular = (d:number,paint=pearl) =>
      Array.from({length:half+1},(_,j)=>skin(point(d,j*angle),paint));
    const connect = (a:number[],b:number[],start=0) => {
      for (let j=start;j<half;j++) quad(a[j],b[j],b[j+1],a[j+1]);
      return b;
    };
    const radome = 0xf4f3ef;
    const tip = circular(0,radome);
    const pole = vertex(new Vector3(f.half,f.zc-1.735,0),radome);
    for (let j=0;j<half;j++) tri(pole,tip[j],tip[j+1]);
    let row = tip;
    for (const d of [.016,.065,.16,.24,.32,.43,.55,.70,.85,1,1.15,1.278]) row = connect(row,circular(d,radome));
    // The circumferential joint sits inside the skin: no coplanar decal.
    for (const d of [1.286,1.297]) row = connect(row,circular(d,0x7e878a));
    row=connect(row,circular(1.305));

    // The lower and upper windshield edges are curved rows of the loft.
    // Each meeting point is shared by the adjacent cheek or eyebrow.
    const edgeRow = (corners:number[][], d:number) => {
      const verts = corners.map(([x,y,z])=>new Vector3(f.half-x,y+f.zc-6.5,sign*z));
      const cheek = point(d,Math.PI/2);
      return Array.from({length:half+1},(_,j) => {
        if (j>=half/2) return point(d,j*angle);
        if (j>edge) {
          const u=(j-edge)/perPane;
          const a=verts[3];
          return a.clone().lerp(cheek,u).add(new Vector3(0,.02,sign*.32).multiplyScalar(u*(1-u)));
        }
        const k=Math.min(2,Math.floor(j/perPane));
        return verts[k].clone().lerp(verts[k+1],j/perPane-k);
      });
    };
    const lower = edgeRow(sill,4.16), upper = edgeRow(header,4.66);
    // Use elliptic coordinates away from the six planar panes, blending
    // into the measured window boundaries over the last few centimetres.
    const loft = (panel:Vector3[],back:number,t:number) => panel.map((p,j)=>{
      const d=f.half-p.x;
      const {x:yc,y:w,z:h} = at(d);
      const a=Math.atan2(sign*p.z/w,(p.y-yc)/h);
      const base=point(d,a);
      const q=point(d+(back-d)*t,a+(j*angle-a)*t);
      return skin(q.addScaledVector(p.clone().sub(base),(1-t)**3));
    });
    for (let k=12;k>0;k--) row=connect(row,loft(lower,1.305,k/13));
    const below = connect(row,lower.map(p=>skin(p)));
    const above = upper.map(p=>skin(p));
    const cross = [below];
    for (let i=1;i<perPane;i++) {
      const strip=lower.map((p,j)=> j<edge ? -1 : skin(p.clone().lerp(upper[j],i/perPane)));
      cross.push(strip);
    }
    cross.push(above);
    for (let k=0;k<perPane;k++) connect(cross[k],cross[k+1],edge);
    for (let panel=0;panel<3;panel++) {
      const start=panel*perPane, end=start+perPane;
      const corner=lower[start], u=lower[end].clone().sub(corner), v=upper[start].clone().sub(corner);
      const normal=v.clone().cross(u).normalize().multiplyScalar(sign);
      const place = (s:number,t:number,offset:number) => corner.clone().lerp(lower[end],s)
        .lerp(upper[start].clone().lerp(upper[end],s),t).addScaledVector(normal,offset);
      // Walk round the pane from the inboard lower corner. Keep the blade
      // and gasket separate from the enamel to retain a crisp highlight.
      const outside:number[]=[];
      for (let k=0;k<perPane;k++) outside.push(below[start+k]);
      for (let k=0;k<perPane;k++) outside.push(panel===2 ? cross[k][end] : vertex(place(1,k/perPane,0),pearl));
      for (let k=0;k<perPane;k++) outside.push(above[end-k]);
      for (let k=0;k<perPane;k++) outside.push(vertex(place(0,1-k/perPane,0),pearl));
      const trim = (inset:number, rise:number, paint:number, glazing=false) => {
        const w=.5-inset/u.length(), h=.5-inset/v.length();
        return outside.map((_,k)=>{
          const a=(k-2)*Math.PI/8, x=Math.sin(a), y=-Math.cos(a);
          const r=(x**10+y**10)**-.1;
          return vertex(place(.5+w*r*x,.5+h*r*y,rise),paint,glazing);
        });
      };
      let band=outside;
      for (const inner of [trim(.025,.004,pearl),trim(.034,.009,0x87949b),
        trim(.048,.003,0x172327),trim(.057,-.009,0x121a1f)]) {
        for (const [i,a] of band.entries()) {
          const next=(i+1)%band.length;
          quad(a,inner[i],inner[next],band[next]);
        }
        band=inner;
      }
      const pane=trim(.057,-.009,0x36536c,true);
      const middle=vertex(place(.5,.5,-.006),0x314c64,true);
      for (const [i,a] of pane.entries()) tri(middle,pane[(i+1)%pane.length],a);

      if (panel===0) {
        // Park the two wipers along the lower edge of the forward lights.
        // Mount, arm and rubber blade are separate closed extrusions.
        function bar(a:number,b:number,h0:number,h1:number,r:number,lo:number,hi:number,paint:number) {
          const line=(lift:number)=>[place(a,h0-r,lift),place(a,h0+r,lift),place(b,h1+r,lift),place(b,h1-r,lift)]
            .map(p=>vertex(p,paint));
          const base=line(lo),top=line(hi);
          quad(base[3],base[2],base[1],base[0]);quad(top[0],top[1],top[2],top[3]);
          for (let i=0;i<4;i++) {
            const j=(i+1)%4;
            quad(base[i],base[j],top[j],top[i]);
          }
        }
        bar(.87,.915,.044,.044,.031,0,.051,0x535d67);
        bar(.445,.892,.104,.044,.014,.035,.054,0x4b5358);
        bar(.093,.79,.094,.095,.016,.013,.036,0x25282a);
      }
    }
    row=above;
    for (let k=1;k<=14;k++) row=connect(row,loft(upper,aft-.65,k/14));

    // Stitch four fine edges into each facet of the quantized source ring.
    // Reusing the original vertices makes the joint watertight on both sides.
    const seam=Array.from({length:9},(_,i)=>{
      const t=i*Math.PI/8;
      const q=new Vector3(joint,centre+height*Math.cos(t),sign*width*Math.sin(t));
      const at=byJoint.find(v=>q.distanceToSquared(world(v))<.002**2);
      if (at===undefined) throw new Error('Missing double-deck fuselage joint');
      return at;
    });
    for (let i=0;i<8;i++) {
      const j=i*4, a=seam[i],b=seam[i+1];
      tri(row[j],a,row[j+1]); tri(row[j+1],a,row[j+2]);
      tri(row[j+2],a,b);
      tri(row[j+2],b,row[j+3]); tri(row[j+3],b,row[j+4]);
    }
  }
}
