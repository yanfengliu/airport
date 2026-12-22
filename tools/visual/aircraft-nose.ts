// Independent measurements of the assembled double decker. Section offsets
// deliberately fall between construction stations. Rather than judge a
// lighting normal, intersect the indexed triangles with vertical planes.
import { Box3, Mesh, MeshBasicMaterial, Raycaster, Vector3, type BufferGeometry } from 'three';

// Airbus A380 Aircraft Characteristics, Dec 2026, §2-2-0 sheets 2 and 3.
// https://mediaassets.airbus.com/pm_38_947_947448-2ahmdopq8d.pdf?fileName=airbus-commercial-aircraft-ac-a380-dec-2026.pdf#page=34
// Distances in m. Read the orthographic paths relative to the 72.73 m
// dimension and centre the barrel at 6.50 m above the drawing datum.
// A line is about 90 mm across. These are checks against a general
// arrangement, without claiming the precision of a manufacturing loft.
const reference = [
  // aft of tip, bottom, top, half-width
  [.10,4.32,5.21,.43], [.25,4.10,5.49,.68], [.50,3.87,5.84,.96],
  [.80,3.65,6.17,1.21], [1,3.54,6.35,1.35], [1.50,3.31,6.70,1.63],
  [1.85,3.19,6.96,1.79], [2,3.14,7.09,1.85], [2.50,3.01,7.54,2.04],
  [3,2.91,7.99,2.21], [3.50,2.82,8.38,2.35], [4,2.73,8.71,2.49],
];
// Continue across the blend to the retained door ring. Keep these
// deviations separate from the radome and windscreen measurements.
const shoulder = [
  [4.5,2.66,9.00,2.61], [5,2.59,9.25,2.72], [5.5,2.55,9.47,2.82],
  [6,2.51,9.66,2.91], [7,2.44,9.94,3.07], [8,2.38,10.16,3.21], [9,2.33,10.34,3.32],
];
const length = 72.70, tip=length/2;

// A constant section between doors must stay straight along its length.
// Cut the indexed triangles above and below both window belts, rather
// than testing the outer rim vertices alone. Long chords can dip inwards.
export function barrelRipple(geometry: BufferGeometry) {
  const p=geometry.getAttribute('position'), t=geometry.index!;
  const cuts=[6.33,8.86,9.35,10.82,11.15].flatMap(y=>[-1,1].map(side=>({
    y,side,min:Infinity,max:-Infinity,lo:Infinity,hi:-Infinity,
  })));
  for(let i=0;i<t.count;i+=3) {
    let a=t.getX(i+2);
    for(let j=i;j<i+3;j++) {
      const b=t.getX(j), x0=p.getX(a), x1=p.getX(b);
      if (Math.min(x0,x1)<=12 && Math.max(x0,x1)>=8) for(const cut of cuts) {
        const y0=p.getY(a), y1=p.getY(b);
        if ((y0>cut.y)===(y1>cut.y)) continue;
        const f=(cut.y-y0)/(y1-y0), x=x0+f*(x1-x0);
        const z=cut.side*(p.getZ(a)+f*(p.getZ(b)-p.getZ(a)));
        if (x<8 || x>12 || z<1 || z>3.7) continue;
        cut.lo=Math.min(cut.lo,x); cut.hi=Math.max(cut.hi,x);
        cut.min=Math.min(cut.min,z); cut.max=Math.max(cut.max,z);
      }
      a=b;
    }
  }
  return Math.max(...cuts.map(c=>c.hi-c.lo>3.5?c.max-c.min:Infinity));
}

export function measureA380Nose(geometry:BufferGeometry) {
  const p=geometry.getAttribute('position'), col=geometry.getAttribute('color'), t=geometry.index!;
  const drawing=[...reference,...shoulder];
  const cuts=[...drawing.map(r=>r[0]),18].map(d=>({x:tip-d,bottom:Infinity,top:-Infinity,left:Infinity,right:-Infinity}));
  // Match duplicated vertices at enamel and seal boundaries within 0.01 mm.
  // An edge shared by two outward faces is used once in each direction.
  const keys=new Map<string,number>(), edges=new Map<number,{degree:number,net:number}>();
  const ids=new Int32Array(p.count);
  const point=(v:number)=>{
    if (!ids[v]) {
      const key=[p.getX(v),p.getY(v),p.getZ(v)].map(q=>Math.round(q*1e5)).join('/');
      if (!keys.has(key)) keys.set(key,keys.size+1);
      ids[v]=keys.get(key)!;
    }
    return ids[v];
  };
  const root=Int32Array.from({length:p.count},(_,i)=>i);
  const head=(i:number)=>{
    while (root[i]!==i) i=root[i]=root[root[i]];
    return i;
  };
  const panes=new Set<number>();
  const tinted=(i:number)=> col.getX(i)<.09 && col.getZ(i)>.028 && col.getZ(i)>1.4*col.getX(i);
  for (let j=0;j<t.count;j+=3) {
    const i0=t.getX(j),i1=t.getX(j+1),i2=t.getX(j+2);
    if (Math.max(p.getX(i0),p.getX(i1),p.getX(i2))<tip-18) continue;
    if (p.getX(i0)>tip-5 && tinted(i0) && tinted(i1) && tinted(i2)) {
      root[head(i1)]=root[head(i0)]; root[head(i2)]=root[head(i0)];
      panes.add(i0); panes.add(i1); panes.add(i2);
    }
    let a=i2;
    for (const b of [i0,i1,i2]) {
      const x0=p.getX(a), x1=p.getX(b);
      if (Math.max(x0,x1)>tip-7.41) {
        const u=point(a),v=point(b),key=Math.min(u,v)*(p.count+1)+Math.max(u,v);
        const e=edges.get(key)??{degree:0,net:0};
        e.degree++;
        e.net+=Math.sign(u-v);
        edges.set(key,e);
      }
      for (const cut of cuts) if ((x0>cut.x)!==(x1>cut.x)) {
        const u=(cut.x-x0)/(x1-x0);
        const y=p.getY(a)+u*(p.getY(b)-p.getY(a));
        const z=p.getZ(a)+u*(p.getZ(b)-p.getZ(a));
        if (Math.abs(z)>4) continue;
        cut.top=Math.max(cut.top,y); cut.bottom=Math.min(cut.bottom,y);
        cut.left=Math.min(cut.left,z); cut.right=Math.max(cut.right,z);
      }
      a=b;
    }
  }
  const barrel=cuts.pop()!;
  const datum=.5*(barrel.top+barrel.bottom)-6.5;
  const residual=cuts.map(({bottom,top,left,right},i)=>{
    const [,low,high,width]=drawing[i];
    return Math.max(Math.abs(bottom-datum-low),Math.abs(top-datum-high),
      Math.abs(-left-width),Math.abs(right-width));
  });
  // A cone can meet both endpoint dimensions. Check local curvature in
  // two projections over the first metre using the change in tangent.
  const metrics=[(c:typeof barrel)=>(c.top-c.bottom)/2,(c:typeof barrel)=>(c.right-c.left)/2].map(radius=>{
    const slope=(a:number,b:number)=>Math.atan((radius(cuts[b])-radius(cuts[a]))/(reference[b][0]-reference[a][0]));
    return { ratio:radius(cuts[1])/radius(cuts[4]), angle:(slope(0,1)-slope(3,4))*180/Math.PI };
  });
  const boxes=new Map<number,Box3>();
  for(const i of panes) {
    const key=head(i);
    const box=boxes.get(key)??new Box3();
    box.expandByPoint(new Vector3().fromBufferAttribute(p,i));
    boxes.set(key,box);
  }
  // Exclude metallic wiper pivots. A windscreen must be more than
  // 0.20 m high and at least 0.25 m across the plan projection.
  const lights=[...boxes.values()].filter(({min,max})=>max.y-min.y>.2 && Math.hypot(max.x-min.x,max.z-min.z)>.25);
  const shell=new Mesh(geometry,new MeshBasicMaterial());
  const ray=new Raycaster();
  let visible=0,error=0;
  for(const side of [-1,1]) {
    const sorted=lights.filter(b=>side*(b.min.z+b.max.z)>0).sort((a,b)=>b.max.x-a.max.x);
    // Clear glass extents of the three lights in the top and side views.
    const limits=[[1.86,2.68,.05,.89,6.84,7.35],[2.44,3.12,.88,1.59,6.72,7.41],[3.22,3.75,1.26,1.91,6.69,7.41]];
    for (const [i,box] of sorted.entries()) {
      const {min,max}=box;
      const measured=[tip-max.x,tip-min.x,...(side===1?[min.z,max.z]:[-max.z,-min.z]),min.y-datum,max.y-datum];
      if (limits[i]) error=Math.max(error,...measured.map((x,j)=>Math.abs(x-limits[i][j])));
      const target=box.getCenter(new Vector3());
      ray.ray.direction.set(i===0?-1:-.35,-.35,i===0?-.33*side:-side).normalize();
      ray.ray.origin.copy(target).addScaledVector(ray.ray.direction,-5);
      const face=ray.intersectObject(shell,false)[0]?.face;
      if (face && panes.has(face.a) && panes.has(face.b) && panes.has(face.c)) visible++;
    }
  }
  shell.material.dispose();
  return {
    error:Math.max(...residual.slice(0,reference.length)), sections:reference.length, metrics,
    shoulder:Math.max(...residual.slice(reference.length)), datum, ripple:barrelRipple(geometry),
    open:[...edges.values()].filter(e=>e.net!==0||e.degree!==2).length,
    panels:lights.length, visible, windscreen:error,
  };
}
