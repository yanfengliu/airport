// Independent orthographic projection around the eyes. Sub-pixel
// triangle depth, including the rims of the lids. No extra app state.
import { pathToFileURL } from 'node:url';
import type { Model } from '../../src/render/models/library.ts';
import { withClaimMotions } from '../../src/render/models/claim-motion.ts';
import { travellerFace } from '../../src/render/models/traveller-face.ts';
import anatomy from '../../src/render/models/traveller-anatomy.json' with { type:'json' };
import { TRAVELLERS, CHILD } from '../../src/render/dynamic/people-layer.ts';
import { loadModelsFromDisk } from '../../test/helpers/models.ts';

import { border } from '../../src/render/models/tailor.ts';
import { SeatedHead } from '../../src/render/models/cabin-gaze.ts';
import { cabinPassenger,cabinSit } from '../../src/render/models/cabin-pose.ts';

const rim = border(anatomy.head.faces);

// Measure the kink below the scanned jaw in the actual folded mesh.
// A uniform slope, including a tilted neck, gives zero. The two rings
// immediately below the jaw predict where the shared edge should be.
export function neckSurface(model:Model) {
  const child=model.info.poses!.sit[1]===1;
  const seated=cabinPassenger(model,child);
  const { first,count }=model.neck!, { position:p,bone,tint }=seated.geometry.attributes;
  const head=new SeatedHead(seated), stride=12*model.info.bones!;
  const k=stride*cabinSit(seated,1);
  let kink=0, tintEdge=0;
  const point=(i:number, row:Float32Array) => {
    const b=bone.getX(i)*12, x=p.getX(i),y=p.getY(i),z=p.getZ(i);
    const component=(j:number) => x*row[b+j]+y*row[b+j+1]+z*row[b+j+2]+row[b+j+3];
    return [component(0),component(4),component(8)];
  };
  const directions=[[0,0],[-.489,.14],[.489,.14],[.065,.34],[0,-.07]];
  for (const [yaw,pitch] of directions) {
    const row=seated.poses!.slice(k,k+stride);
    head.turn(row,1,.455,{yaw,pitch});
    for (let i=0;i<count;i++) {
      const last=first-anatomy.head.light.length+rim[i];
      const a=point(last,row), b=point(first+i,row), c=point(first+i+count,row);
      kink=Math.max(kink,1000*Math.hypot(...a.map((x,j)=>x-2*b[j]+c[j])));
      const contrast=Math.abs(tint.getX(first+i)-tint.getX(last));
      tintEdge=Math.max(tintEdge,contrast);
    }
  }
  return { kink,tintEdge,poses:directions.length };
}

const width = 208, height = 48;
type Finding = { check: string; location:string; severity:'pass'|'warn'|'fail'; value:number|string;
  tolerance:string; suggestion:string };

export function exposure(model:Model, blink:number) {
  const { index,attributes:{position,portrait,bone} }=model.geometry;
  const depth=new Float32Array(width*height).fill(-Infinity);
  const surface=new Uint8Array(depth.length);
  const x=new Float32Array(position.count), y=x.slice(), z=x.slice();
  const mask=new Uint8Array(position.count);
  let line=0, eyes=0;
  const first=model.neck!.first-anatomy.head.light.length;
  for (let i=first;i<position.count;i++) {
    const code=-portrait.getW(i);
    if (bone.getX(i)!==5 || code<1) continue;
    const kind=code>>21;
    const iris=kind===4;
    mask[i]=iris?2:1;
    x[i]=position.getX(i)*2000+width/2;
    y[i]=(position.getY(i)+blink*portrait.getX(i))*2000;
    z[i]=position.getZ(i)*2000;
    if (kind===1) {
      x[i]+=blink*((code&127)-64)*.4;
      z[i]+=blink*(((code>>14)&127)-64)*.4;
    }
    if (iris) {
      line+=position.getY(i)*2000;
      eyes++;
      z[i]-=portrait.getZ(i)*4*blink;
    }
  }
  if (!eyes) return [0,0];
  const shift = height/2-line/eyes;
  for (let i=first;i<position.count;i++) y[i]+=shift;
  for (let i=0;i<index!.count;i+=3) {
    const a=index!.getX(i),b=index!.getX(i+1),c=index!.getX(i+2);
    if (!mask[a]||!mask[b]||!mask[c]) continue;
    const l=Math.max(0,Math.ceil(Math.min(x[a],x[b],x[c])));
    const r=Math.min(width-1,Math.floor(Math.max(x[a],x[b],x[c])));
    const u=Math.max(0,Math.ceil(Math.min(y[a],y[b],y[c])));
    const d=Math.min(height-1,Math.floor(Math.max(y[a],y[b],y[c])));
    if (r<l||d<u) continue;
    const ax=x[b]-x[a], ay=y[b]-y[a], bx=x[c]-x[a], by=y[c]-y[a];
    const det=ax*by-bx*ay;
    if (det<1e-7) continue;
    for (let py=u;py<=d;py++) for (let px=l;px<=r;px++) {
      const i=((px-x[a])*by-(py-y[a])*bx)/det;
      const j=((py-y[a])*ax-(px-x[a])*ay)/det;
      if (i<0 || j<0 || i+j>1) continue;
      const k=py*width+px;
      const at=z[a]*(1-i-j)+z[b]*i+z[c]*j;
      if (at>depth[k]) {
        depth[k]=at;
        surface[k]=mask[a];
      }
    }
  }
  const area=[0,0];
  for (let k=0;k<surface.length;k++) if (surface[k]===2) area[Number(k%width>width/2)]+=.25;
  return area;
}

// Compare central facial shape only. Normalize for the wardrobe's head
// size along each axis. Ignore differences due to hats, tint and glasses.
function profile(model:Model) {
  const start=model.neck!.first-anatomy.head.light.length;
  const p=model.geometry.attributes.position;
  const points=anatomy.head.points;
  const out:number[]=[];
  let l=Infinity,r=-Infinity,t=-Infinity,b=Infinity,z=-Infinity;
  for (let i=0;3*i<points.length;i++) {
    const j=start+i;
    l=Math.min(l,p.getX(j)); r=Math.max(r,p.getX(j)); z=Math.max(z,p.getZ(j));
    t=Math.max(t,p.getY(j)); b=Math.min(b,p.getY(j));
  }
  for (let i=0;3*i<points.length;i++) {
    const j=start+i;
    if (points[3*i+2]<7100 || Math.abs(points[3*i])>6000 || points[3*i+1]>2800) continue;
    out.push(164*p.getX(j)/(r-l),255*(p.getY(j)-t)/(t-b),121*p.getZ(j)/z);
  }
  return out;
}

export function critiquePortraits() {
  const ids=[...TRAVELLERS.map(([id])=>id),CHILD];
  const models=loadModelsFromDisk(ids), shapes=new Map<string,number[]>();
  const limits=[
    'Resting heads, unscaled front projection at 0.5 mm per pixel, no spectacles, hair or camera occlusion.',
    'Profile distance tests geometry repeatability. It does not rate expression, appearance or identity.',
  ];
  const findings:Finding[]=[];
  let kink=0, edge=0, poses=0, bend='', seam='';
  let closest=Infinity, pair='', separation=Infinity;
  let least=Infinity, most=0, remaining=0, flare=0, worst='', small='', wide='', rise='';
  for (const id of ids) {
    const model=travellerFace(withClaimMotions(models.get(id)!,id===CHILD?'child':'adult'));
    const neck=neckSurface(model);
    if (neck.kink>kink) { kink=neck.kink; bend=id; }
    if (neck.tintEdge>edge) { edge=neck.tintEdge; seam=id; }
    poses+=neck.poses;
    const frames=[0,.25,.5,.75,1].map(blink=>exposure(model,blink));
    for (let k=0;k<2;k++) {
      const open=frames[0][k], closed=frames[4][k];
      if (open<least) {least=open;small=id;}
      if (open>most) {most=open;wide=id;}
      if (closed/Math.max(.1,open)>remaining) { remaining=closed/Math.max(.1,open);worst=id; }
      for (let t=1;t<frames.length;t++) {
        const extra=frames[t][k]-frames[t-1][k];
        if (extra>flare) {flare=extra;rise=id;}
      }
    }
    const shape=profile(model);
    for (const [other,b] of shapes) {
      let sum=0;
      for (let i=0;i<b.length;i++) sum+=(b[i]-shape[i])**2;
      const rms=Math.sqrt(3*sum/b.length);
      if (!Number.isFinite(rms)) throw Error('Non-finite profile on '+id);
      if (rms<closest) {closest=rms;pair=other+' / '+id;}
    }
    shapes.set(id,shape);
    const { first, count }=model.neck!;
    const p=model.geometry.attributes.position;
    // A concave fold or a triangle pointing back up into the jaw
    // reverses the vertical order of two successive loops.
    for (let i=first;i<first+10*count;i++) separation=Math.min(separation,(p.getY(i)-p.getY(i+count))*1000);
  }
  const check=(name:string,location:string,value:number,limit:string,ok:boolean,fix:string) =>
    findings.push({check:name,location:location || 'All travellers',value:+value.toFixed(3),
      tolerance:limit,severity:ok?'pass':'fail',suggestion:ok?'':fix});
  check('Smallest open eye',small,least,'≥40 mm² visible',least>=40,'Uncover the iris and align the socket.');
  check('Widest open eye',wide,most,'≤280 mm² visible',most<=280,'Seat the eyeball under the lid.');
  check('Visible eye after closing',worst,100*remaining,'≤3% of open area',remaining<=.03,'Inspect both lid margins at full blink.');
  check('Lid reversal',rise,flare,'No increase >2 mm² during a close',flare<=2,'Check the closing path against the eyeball.');
  check('Closest normalized profiles',pair,closest,'≥0.5 mm RMS displacement',closest>=.5,'Vary the underlying cheek, nose or chin.');
  check('Neck ring separation','Jaw to collar',separation,'Strictly descending in bind pose',separation>0,'Untangle the rings under the jaw.');
  check('Fold at the jaw',bend,kink,'≤3 mm second difference in five seated poses',kink<=3,'Spread the nod over the neck and collar.');
  check('Pigment at the jaw',seam,edge,'≤0.04 linear tint change',edge<=.04,'Blend the throat shadow across the seam.');
  const fail=findings.filter(f=>f.severity==='fail').length;
  return { summary:{pass:findings.length-fail,warn:0,fail,unavailable:0},findings,limits,
    coverage:[ids.length+' head variants',ids.length*2*5+' eye projections',ids.length*(ids.length-1)/2+' profile pairs',poses+' seated neck poses'] };
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href===import.meta.url) {
  const result=critiquePortraits();
  console.log(JSON.stringify(result,null,2));
  if (result.summary.fail) process.exitCode=1;
}
