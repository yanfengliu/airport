// Build the traveller's belongings in the same frame as the jacket.
// Patterns here are in mm. The long dimension of a strap follows the
// line between its attachments, with a rounded edge on either side.
import { Vector3 } from 'three';
import { TAU, type Surface, type Tint } from './tailor.ts';
import type { Cut } from './traveller-wardrobe.ts';

export type Point = [x: number, y: number, z: number];
type Dye = Tint | number;
const binding: Tint = [.019,.024,.029];
const tape: Tint = [.059,.066,.076];
const alloy: Tint = [.38,.39,.376];
const tab: Tint = [.76,.232,.032];
const cotton: Tint = [.77,.73,.66];
const cross = new Vector3(1,0,0);
const round = (v:number, k:number) => Math.sign(v)*Math.abs(v)**k;

export function sew(s: Surface, joint: number) {
  function point(p: Vector3, dye: Dye, value: number) {
    const v = typeof dye === 'number';
    return s.vertex(.001*p.x, .001*p.y, .001*p.z, joint, v?dye:-1, value, v?undefined:dye);
  }

  // Swept sections. Transport the short axis around a turn, so piping
  // continues around the corners and straps keep a consistent face.
  function cord(knots: Point[], w:number, d:number, dye:Dye, n=8, axis=cross, k=.63) {
    const path=knots.map(p=>new Vector3(...p)), a=axis.clone();
    const b=new Vector3(), p=new Vector3(), v=new Vector3();
    let last=-1;
    for (let i=0;i<path.length;i++) {
      const m=path[i], first=s.slots.length;
      v.subVectors(path[Math.min(i+1,path.length-1)],path[Math.max(i-1,0)]).normalize();
      if (Math.abs(a.dot(v))>.998) a.set(0,0,1);
      a.addScaledVector(v,-a.dot(v)).normalize();
      b.crossVectors(v,a);
      for (let j=0;j<n;j++) {
        const t=TAU*j/n;
        p.copy(m).addScaledVector(a,w*round(Math.cos(t),k)).addScaledVector(b,d*round(Math.sin(t),k));
        point(p,dye,.94+.10*Math.sin(t));
      }
      if (last>=0) s.stitch(last,first,n,true);
      else s.cap(point(m,dye,.59),first,n,true);
      last=first;
    }
    s.cap(point(path.at(-1)!,dye,.78),last,n);
  }

  // Padded volumes with a perimeter seam. Flat fronts and rounded
  // fabric corners retain enough thickness in a side or rear view.
  function padded([x,y,z]:Point,w:number,h:number,d:number,dye:Dye,k=.59,n=16) {
    let last=-1;
    const p=new Vector3();
    for (const [a,r,value] of [[1,.77,.87],[.95,.9,1],[.79,.987,1],[.15,1,.93],[-.68,.99,.91],
      [-.88,.975,.8],[-.92,.98,.68],[-.936,.989,.9],[-.99,.907,.65],[-1,.79,.5]]) {
      const first=s.slots.length;
      for (let j=0;j<n;j++) {
        const t=TAU*j/n;
        const face=round(Math.cos(t),k);
        p.set(x+w*r*round(Math.sin(t),k),y+h*a,z+d*r*face);
        point(p,dye,value*(.99+.031*Math.cos(5*t+a*1.03)));
      }
      if (last>=0) s.stitch(last,first,n);
      else s.cap(point(p.set(x,y+h,z),dye,.91),first,n);
      last=first;
    }
    s.cap(point(p.set(x,y-h,z),dye,.52),last,n,true);
  }
  return { cord, padded };
}

export type Pattern = { front: number[]; n: number };
type Pin = [course:number, centre:number, halfWidth:number];

export function coatSurface(s: Surface, { front, n }: Pattern) {
  return (k:number,x:number) => {
    const side = x<0 ? -1 : 1;
    let a=front[k];
    for (let j=1;j<n/2;j++) {
      const b=front[k]+(n+j*side)%n;
      const l=1000*s.xyz[3*a], r=1000*s.xyz[3*b];
      if (side*(r-x)>=0 || side*(r-l)<0) {
        const t=r===l ? 0 : Math.min(1,Math.max(0,(x-l)/(r-l)));
        return new Vector3(x,1000*((1-t)*s.xyz[3*a+1]+t*s.xyz[3*b+1]),
          1000*((1-t)*s.xyz[3*a+2]+t*s.xyz[3*b+2]));
      }
      a=b;
    }
    throw Error('Missing jacket profile');
  };
}

// Project the panel onto the actual jacket. The old constant-depth
// ribbons cut a sawtooth across every quilted chest. Use the same
// lower joint at each change of course as the material underneath.
export function tapeOnCoat(s: Surface, jacket: Pattern, pins: Pin[], dye: Dye, thick: number) {
  const { front }=jacket;
  const shell = coatSurface(s,jacket);
  const strip = [[-1,.31,.54],[-.97,.86,.87],[-.88,1,1.12],[-.73,.93,.76],[-.64,1,.94],
    [-.22,1,.95],[.22,1,.96],[.64,1,.95],[.73,.93,.77],[.88,1,1.11],[.97,.86,.83],[1,.31,.55],
    [.98,-.34,.42],[.42,-.34,.39],[-.42,-.34,.39],[-.98,-.34,.42]];
  let last=-1;
  const anchors:Point[]=[];
  for (const [k,c,w] of pins) {
    const first=s.slots.length;
    const bone=s.bones[front[k]];
    const knot = shell(k,c);
    anchors.push([c,knot.y,knot.z+thick*.63+3]);
    for (const [dx,h,value] of strip) {
      const p=shell(k,c+dx*w);
      s.vertex(p.x*.001,p.y*.001,(p.z+4+h*thick)*.001,bone,typeof dye==='number'?dye:-1,
        value,typeof dye==='number'?undefined:dye);
    }
    if (last>=0) s.stitch(last,first,strip.length);
    if (last<0 || k===pins.at(-1)![0]) {
      const cap=s.vertex(knot.x*.001,knot.y*.001,(knot.z+.5*thick+3)*.001,bone,-1,.7,binding);
      s.cap(cap,first,strip.length,last>=0);
    }
    last=first;
  }
  return { top:anchors[0],end:anchors.at(-1)! };
}

function rucksack(s: Surface, cut: Cut, back: number[], jacket: Pattern) {
  const { padded, cord }=sew(s,3);
  const large=/backpacker|athlete/.test(cut.id);
  const school=/student/.test(cut.id);
  const h=large?236:school?203:180, w=large?157:school?143:150;
  const top=large?1425:1387, mid=top-h, depth=large?78:67;
  const [shell, panel, base, flap] = back;
  const zip=-102-2*depth;
  const accent=large?tab:school?cotton:back.at(-2)!;
  // Back pad, gusset, outer pocket and a reinforced base.
  padded([0,mid,-109],w-18,h-14,19,binding);
  padded([0,mid,-101-depth],w,h,depth,shell);
  padded([0,mid-h+39,-101-depth],w+2,41,depth+1,base);
  padded([0,mid-.31*h,zip+3],w*.82,.428*h,16,flap);
  // The tape runs up the sides and over the crown. Bring both pulls to
  // the right, at different heights, and turn the exposed tabs outward.
  const tapeZ=-101-1.58*depth;
  const edge:Point[]=[
    [-w*.92,mid-h*.47,tapeZ],[-w*.94,mid,tapeZ],[-w*.92,top-59,tapeZ],
    [-w*.84,top-21,tapeZ],[-w*.69,top-5,tapeZ],[-w*.45,top+2,tapeZ],
    [0,top+3,tapeZ],[w*.45,top+2,tapeZ],[w*.69,top-5,tapeZ],[w*.84,top-21,tapeZ],
    [w*.92,top-59,tapeZ],[w*.94,mid,tapeZ],[w*.92,mid-h*.47,tapeZ]];
  cord(edge,4.8,3.1,binding,8,new Vector3(0,0,1));
  const pocket=mid+.036*h;
  cord([[-w*.75,pocket-9,zip-7],[-w*.56,pocket,zip-11],[0,pocket+2,zip-13],
    [w*.56,pocket,zip-11],[w*.75,pocket-9,zip-7]],3,3,binding,8,new Vector3(0,1,0));
  for (const [x,y,z] of [[w*.62,top,tapeZ],[w*.44,pocket,zip-13]]) {
    padded([x,y,z],7,4,6,alloy,.6,8);
    cord([[x,y,z],[x+4,y-6,z-4],[x+7,y-26,z-6]],3.5,2,accent);
  }
  cord([[-47,top-13,-125],[-41,top+18,-131],[-29,top+28,-133],[27,top+28,-133],
    [39,top+18,-131],[43,top-13,-125]],8,5,base,8,new Vector3(0,0,1));
  // Lie over the fitted yoke and come back under the arms. The straps
  // stay on the pack's joint as the body ducks under a locker.
  const factor=cut.weight*(cut.quilt?1.06:cut.short?.96:1);
  for (const sign of [-1,1]) {
    const primary=back.at(-1)!;
    const width=large?25:21;
    const pins: Pin[]=[[6,sign*102*factor,width],[7,sign*107*factor,width+2],[8,sign*112*factor,width+2],
      [9,sign*115*factor,width+1],[10,sign*121*factor,width],[11,sign*128*factor,width-2],[12,sign*132*factor,width-4]];
    const { top:pin,end }=tapeOnCoat(s,jacket,pins,primary,10);
    const x=pin[0];
    const turn:Point[]=[[x,1336,-133],[x,1384,-90],[x,1412,-56],[x,1428,-29],[x,1439,0],
      [x,1430,33],[x,1417,56],[x,1407,Math.max(65,pin[2]-10)],pin];
    cord(turn,width,7,primary,12);
    const buckle=sew(s,2);
    buckle.padded([end[0],end[1],end[2]+4],width-1,16,9,binding,.45,12);
    buckle.padded([end[0],end[1]-4,end[2]+13],width-5,4,2,tape,.48,8);
    buckle.cord([end,[sign*154*factor,1115,90*factor],[sign*177*factor,1085,40],
      [sign*181*factor,1073,6],[sign*174*factor,1053,-50],[sign*149*factor,1041,-99],
      [sign*(w-23),mid-h+59,-150]],13,3,binding,8,new Vector3(0,1,0));
    if (large) {
      padded([sign*(w-9),mid-54,-173],24,85,54,panel);
      padded([sign*(w-11),mid+25,-173],24,9,56,base,.65,12);
    }
  }
  padded([-w*.36,mid-.38*h,zip-13],21,12,2,binding,.4,12);
  padded([-w*.36-11,mid-.38*h,zip-15],3,7,1,accent,.7,8);
  padded([-w*.36+4,mid-.38*h,zip-15],7,2,1,cotton,.58,8);
}

function satchel(s: Surface, cut: Cut, back: number[], jacket: Pattern) {
  const { padded,cord }=sew(s,3);
  const [leather,flap,clasp,strap]=back;
  const sign=cut.formal?-1:1;
  const {top,end}=tapeOnCoat(s,jacket,[[6,sign*98,14],[7,sign*96,14],[8,sign*73,18],
    [9,sign*27,20],[10,-sign*45,24],[11,-sign*119,18]],strap,6);
  cord([top,[sign*109,1418,68],[sign*116,1435,10],[sign*111,1418,-58],[sign*101,1385,-106],
    [sign*83,1295,-123],[sign*80,1185,-134],[sign*91,1052,-164]],14,3.4,strap);
  sew(s,2).cord([end,[-sign*151,1178,95],[-sign*178,1168,46],[-sign*181,1156,-20],
    [-sign*161,1115,-95],[-sign*91,1031,-158]],13.5,3.4,strap,10,new Vector3(0,1,0));
  padded([0,1008,-160],124,88,49,leather,.44);
  padded([0,1033,-206],122,57,10,flap,.37);
  padded([0,983,-214],18,22,6,clasp,.37);
  padded([0,986,-220],14,5,3,alloy,.32);
}

// A camera hangs low on its two eyes. The grip, finder and nested
// barrels have separate profiles so the lens reads from either side.
function camera(s: Surface, jacket: Pattern) {
  const { cord } = sew(s,3);
  const { cord:eye,padded } = sew(s,2);
  const cyan:Tint=[.05,.145,.16], rubber:Tint=[.013,.012,.011];
  const behind:Point[]=[[-98,1394,-33],[-62,1413,-77],[0,1417,-87],[62,1413,-77],[98,1394,-33]];
  cord(behind,12,4,tape,10,new Vector3(0,1,0));
  for (const dir of [-1,1]) {
    const { top,end }=tapeOnCoat(s,jacket,[[6,dir*92,9],[7,dir*88,9],[8,dir*83,9],
      [9,dir*79,9],[10,dir*76,9],[11,dir*73,9]],binding,5);
    cord([[dir*98,1394,-33],[dir*96,1427,9],[dir*94,1417,55],top],9,4,binding);
    eye([end,[dir*69,1160,157]],9,4,binding);
    padded([dir*66,1156,155],8,8,5,alloy,.66,8);
  }
  padded([0,1133,151],65,41,23,binding,.29);
  padded([-50,1133,175],17,40,18,rubber,.56,12);
  padded([0,1176,147],21,11,19,tape,.44);
  padded([-44,1175,149],11,7,12,tape,.92,12);
  padded([-46,1175,175],7,3,7,alloy,.95,10);
  padded([40,1175,154],17,6,16,tape,.92,12);
  padded([41,1165,175],12,3,2,cotton,.38,8);
  let last=-1;
  for (const [z,r,dye] of [
    [168,32,alloy],[180,35,alloy],[184,35,binding],[186,34,rubber],[194,34,rubber],[197,33,tape],
    [199,34,binding],[204,35,binding],[207,35,alloy],[208,35,alloy],[209,35,binding],[218,34,binding],
    [219,32,tape],[218,28,tape],[212,27,binding],[207,24,rubber],[205,22,cyan],[207,12,[.012,.031,.051]],
  ] as [number,number,Tint][]) {
    const first=s.slots.length;
    for (let i=0;i<24;i++) {
      const a=TAU*i/24;
      const ridge=z===194 && i%2 ? .66 : 1;
      const glint=r<=24 && i===8 ? 3.2 : 1;
      s.vertex(.001*(7+r*Math.cos(a)),.001*(1132+r*Math.sin(a)),z*.001,2,-1,ridge*glint,dye);
    }
    if (last>=0) s.stitch(last,first,24,true);
    last=first;
  }
  s.cap(s.vertex(.007,1.132,.208,2,-1,1,rubber),last,24);
}

export function lanyard(s: Surface, cut: Cut, jacket: Pattern, accent?: Tint) {
  const { cord }=sew(s,3);
  const { padded }=sew(s,2);
  const ribbon:Tint = accent ?? (cut.formal ? [.013,.084,.12] : [.16,.017,.024]);
  const shell = coatSurface(s,jacket);
  const pin=shell(11,0), hem=shell(13,0);
  const x=1.5, y=pin.y-10, z=pin.z+12;
  const k=cut.height, w=cut.width;
  for (const side of [-1,1]) {
    const pins:Pin[]=[[6,side*82*w,8],[7,side*76*w,8],[8,side*68*w,8],[9,side*57*w,9],
      [10,side*37*w,9],[11,side*6,7]];
    const {top,end}=tapeOnCoat(s,jacket,pins,ribbon,3.4);
    cord([[side*88*w,1393*k,-41],[side*87*w,1433*k,7],[side*90*w,1417*k,53],top],8,3,ribbon);
    sew(s,2).cord([end,[side*4,y,z]],6,2,tape);
  }
  // Fit the pass to the slope of the chest. The swivel sits just
  // below the join of the two tapes, with an opaque pocket behind it.
  const first=s.slots.length;
  padded([x,y-45,z],31,47,3,tape,.31);
  padded([x,y-45,z+3],28.5,44.5,1.5,cotton,.25);
  padded([x,y,z+3],9,10,4,alloy,.5,8);
  padded([x,y-13,z+5],28,5,.8,ribbon,.2,8);
  padded([x-12,y-38,z+5],10,13,.8,[.186,.254,.274],.21,8);
  for (let i=0;i<4;i++) padded([x+11,y-32-i*5,z+5],i===3?5:9,.8,.8,tape,.42,8);
  padded([x,y-74,z+5],17,4,.8,binding,.34,8);
  const slope=(pin.z-hem.z)/(pin.y-hem.y);
  for (let i=first;i<s.slots.length;i++) s.xyz[3*i+2]+=(s.xyz[3*i+1]-.001*y)*slope;
}

// A shallow travel pouch clips across the chest, above the belt.
// Curve the leather back to the ribs. Keep the zip pulls separate
// from the pocket seam so that both survive a side view.
function travelPouch(s: Surface, cut: Cut, back: number[], jacket: Pattern) {
  const shell = coatSurface(s,jacket);
  const [leather, flap, tag, strap] = back;
  const sign = cut.formal ? -1 : 1, w = cut.width;
  const {top,end} = tapeOnCoat(s,jacket,[[6,sign*98*w,15],[7,sign*96*w,15],
    [8,sign*75*w,18],[9,sign*41*w,20],[10,sign*4*w,20],[11,-sign*37*w,20]],strap,6);
  const {cord} = sew(s,3);
  const sling = sew(s,2);
  const x = -sign*18, y = shell(11,0).y-12, z = shell(11,0).z+27;
  cord([top,[sign*110*w,1416,65],[sign*109*w,1436,16],[sign*105*w,1427,-31],
    [sign*96*w,1404,-79],[sign*73*w,1368,-99],[sign*39*w,1322,-113],
    [0,1271,-119],[-sign*51*w,1229,-111],[-sign*110*w,1190,-93],
    [-sign*158*w,1150,-59]],15,3.6,strap);
  sling.cord([[-sign*158*w,1150,-59],[-sign*176*w,1137,0],[-sign*168*w,1123,58],
    [-sign*137*w,1112,94],[x-sign*92,y-42,z-23]],14,3.8,strap,10,new Vector3(0,1,0));
  sling.cord([end,[x,y-10,z-19]],16,4,strap);
  const first = s.slots.length;
  sling.padded([x,y,z],102,57,28,leather,.52,20);
  sling.padded([x,y-13,z+24],92,37,11,flap,.57,20);
  const zip:Point[] = [[-94,21,18],[-80,30,24],[-55,36,26],[0,39,27],[55,36,26],[80,30,24],[94,21,18]];
  sling.cord(zip.map(([u,v,d])=>[x+u,y+v,z+d]),3,2.5,binding,8,new Vector3(0,1,0));
  sling.padded([x+55,y+34,z+29],9,5,4,alloy,.55,8);
  sling.cord([[x+56,y+35,z+29],[x+49,y+24,z+37],[x+45,y+9,z+38]],4,2,tab);
  sling.padded([x-47,y-18,z+35],17,10,1.8,tag,.41,10);
  sling.padded([x-47,y-18,z+37],11,2,1.2,alloy,.3,8);
  for(let i=first;i<s.slots.length;i++){
    const dx=s.xyz[i*3]-.001*x, dy=s.xyz[i*3+1]-.001*y;
    const a=sign*.31;
    s.xyz[i*3]=x*.001+Math.cos(a)*dx-Math.sin(a)*dy;
    s.xyz[i*3+1]=y*.001+Math.sin(a)*dx+Math.cos(a)*dy;
    s.xyz[i*3+2]+=dy*.135-1.93*s.xyz[i*3]**2;
  }
}

// A foam core in a sewn cover. The front rolls close in rounded
// cheeks. The back rises along the neck. Follow a real course with
// the piping, including the two end turns.
function cushion(s: Surface, dye: number) {
  const n=20, sections=36, seam:Point[]=[];
  let previous=-1;
  for (let i=-sections/2-4;i<=sections/2+4;i++) {
    const index=Math.max(-sections/2,Math.min(sections/2,i));
    const a=index*2.19/(sections/2), u=Math.sin(a), v=-Math.cos(a);
    const front=Math.max(0,v), centre=1-u*u;
    const angle=(i-index)*(Math.PI/10);
    const depth=38*Math.sin(angle);
    const x=111*u-v*depth, z=91*v+20+81*front+u*depth;
    const h=1443-48*front+centre*8-12*Math.abs(Math.sin(angle));
    const r=Math.cos(angle);
    const first=s.slots.length;
    for (let j=0;j<n;j++) {
      const t=TAU*j/n, height=Math.sin(t);
      const seamLine=j===0 || j===n/2;
      const band=seamLine ? .954 : 1;
      const fill=round(Math.cos(t),.86)*r*band;
      const lateral=(53-10*centre)*fill;
      const xx=x+u*lateral, zz=z+v*lateral;
      const y=h+round(height,.86)*(47-8*front)*r*band - 6*fill;
      const value=(seamLine ? .68 : 1)+.105*height-.09*centre+.018*Math.sin(a*18+t*3);
      s.vertex(xx*.001,y*.001,zz*.001,3,dye,value);
      if (!j) seam.push([xx+2*u,y,zz+2*v]);
    }
    if (previous>=0) s.stitch(previous,first,n,true);
    else s.cap(s.vertex((x+v*2)*.001,(h-1)*.001,(z-u*2)*.001,3,dye,.81),first,n,true);
    if (i===sections/2+4) s.cap(s.vertex((x-v*2)*.001,(h-1)*.001,(z+u*2)*.001,3,dye,.81),first,n);
    previous=first;
  }
  const {cord}=sew(s,3);
  cord(seam,1.95,2.1,binding,6,new Vector3(0,1,0));
}

function scarf(s:Surface, cut:Cut, dye:number, jacket:Pattern) {
  const { cord }=sew(s,3);
  const k=cut.height;
  const drape:Point[]=[];
  for (let i=0;i<=22;i++) {
    const a=TAU*i/22;
    drape.push([96*Math.sin(a)*k,(1400+24*Math.sin(2*a)-30*Math.cos(a))*k,105*Math.cos(a)*k]);
  }
  cord(drape,47*k,27*k,dye,12,new Vector3(0,1,0));
  const {top,end}=tapeOnCoat(s,jacket,[[6,8,36],[7,18,37],[8,27,39],[9,37,43],[10,39,41],
    [11,31,39],[12,26,40],[13,18,40],[14,11,42]],dye,13);
  cord([[4,1369*k,98],top],35,8,dye);
  for (let i=0;i<7;i++) {
    const x=end[0]+(i-3)*11;
    sew(s,1).cord([[x,end[1],end[2]],[x-8,end[1]-27+4*(i%3),end[2]+7]],2,2,dye,5);
  }
}

export function belongings(s: Surface, cut: Cut, parts: string[], jacket: Pattern) {
  const back=parts.flatMap((p,i)=>p==='back'?[i]:[]);
  const neck=parts.indexOf('neck');
  if (/business-|visitor-/.test(cut.id)) lanyard(s,cut,jacket);
  else if (neck>=0 && !cut.id.startsWith('photographer')) scarf(s,cut,neck,jacket);
  // Neck cushions, cameras and travel wallets stay on when seated,
  // including while standing up to let another passenger through.
  const compact = cut.id.startsWith('family-parent-');
  const worn: { kind:string; first:number; count:number }[] = [];
  const keep = (kind:string, draw:()=>void) => {
    const first = s.slots.length;
    draw();
    worn.push({ kind,first,count:s.slots.length-first });
  };
  if (/photographer|vacation-/.test(cut.id)) keep('camera',()=>camera(s,jacket));
  if (/senior-|family-parent-/.test(cut.id)) keep('cushion',()=>cushion(s,parts.indexOf('Trim paint')));
  if (compact && back.length>=4) keep('wallet',()=>travelPouch(s,cut,back,jacket));
  const first=s.slots.length;
  if (!compact && back.length>=6) rucksack(s,cut,back,jacket);
  else if (!compact && back.length>=4) satchel(s,cut,back,jacket);
  return { first,count:s.slots.length-first,worn };
}
