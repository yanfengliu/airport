// Work clothes in the same millimetre patterns as passenger luggage.
// Fasten the details to the cut of the garment, including the relative
// heights and girths of the two adult body patterns.
import { Vector3 } from 'three';
import { TAU, type Surface, type Tint } from './tailor.ts';
import type { Cut } from './traveller-wardrobe.ts';
import { coatSurface, lanyard, sew, tapeOnCoat, type Pattern, type Point } from './travel-accessories.ts';

const indigo:Tint = [.012,.024,.049];
const azure:Tint = [.015,.208,.398];
const duck:Tint = [.055,.39,.39];
const wine:Tint = [.37,.023,.044];
const yellow:Tint = [.75,.923,.045];
const gold:Tint = [.817,.510,.155];
const foil:Tint = [.624,.676,.682];
const rubber:Tint = [.013,.017,.022];
const up = new Vector3(0,1,0);

// A horizontal band cut on the body's actual pattern. Preserve the
// seam through the centre panel. The turned edges tuck underneath.
function band(s: Surface, { front,n }: Pattern, a:number, b:number, colour:Tint, depth:number) {
  let previous=-1;
  for (const [t,lift,light] of [[0,-.5,.39],[.012,.77,1.08],[.046,1,1.01],[.954,1,.95],[.987,.77,.68],[1,-.5,.48]]) {
    const at=s.slots.length;
    for (let j=0;j<n;j++) {
      const i=front[a]+j, k=front[b]+j;
      const lerp=(q:number)=>s.xyz[3*i+q]*(1-t)+s.xyz[3*k+q]*t;
      const x=lerp(0),y=lerp(1),z=lerp(2);
      const rise=1+lift*depth*.001/Math.hypot(x,z);
      s.vertex(x*rise,y,z*rise,s.bones[t<.5 ? i : k],-1,light,colour);
    }
    if (previous>=0) s.stitch(previous,at,n);
    previous=at;
  }
}

// A brushed brass or silver pin. Tilt it along the local tangent of
// the chest. A flat pin on the centreline would vanish into one lapel.
function nameplate(s:Surface,cut:Cut,shirt:Pattern,officer:boolean) {
  const place=coatSurface(s,shirt);
  const x=83*cut.width, y=place(9,x).y+9;
  const depth=(col:number)=>.2*place(8,col).z+.8*place(9,col).z;
  const z=depth(x)+7, slope=(depth(x+25)-depth(x-25))/50;
  const { padded }=sew(s,3), start=s.slots.length;
  const metal=officer ? foil : gold;
  padded([x,y,z],29,8,2,indigo,.28,10);
  padded([x,y,z+1.9],28,6.9,1,metal,.27,10);
  padded([x-16,y,z+3],4.2,4.2,.4,indigo,.68,10);
  for (let i=0;i<2;i++) padded([x+5,y+1.6-i*3,z+3],i?11:13,.69,.45,rubber,.44,8);
  for (let i=start;i<s.slots.length;i++) s.xyz[3*i+2]+=(s.xyz[3*i]-.001*x)*slope;
}

// Follow the rise of the shoulder. Each rank stripe and its button
// sit on the epaulette, below the seam in the sleeve.
function shoulders(s:Surface, cut:Cut, pilot:boolean) {
  const { cord,padded }=sew(s,3);
  const { width:w,height:h }=cut;
  const ink=pilot ? gold : foil;
  for (const side of [-1,1]) {
    const p=(u:number,z:number,d:number):Point=>[side*w*(94+u*80),h*(1419-6*u-28*u*u)+d,z];
    cord([p(0,0,0),p(.35,0,1),p(.65,0,0),p(1,0,0)],18,4,indigo,12,new Vector3(0,0,1));
    padded(p(.1,0,5),5.5,2.4,5.5,ink,.9,10);
    for (const u of pilot ? [.41,.56,.71,.86] : [.8]) {
      cord([p(u,-18,3),p(u,0,6),p(u,18,3)],pilot?3.9:2.2,1.3,ink);
    }
  }
}

function silk(s:Surface,cut:Cut,shirt:Pattern,colour:Tint) {
  const {cord,padded}=sew(s,3);
  const loop:Point[]=[];
  const { height:h,width:w }=cut;
  for (let i=0;i<=32;i++) {
    const a=TAU*i/32, c=Math.cos(a);
    loop.push([82*w*Math.sin(a),h*(1434-31*c+4*Math.sin(a)),88*w*c+10]);
  }
  cord(loop,14,10,colour,12,up);
  const trim:Tint=colour===azure ? duck : gold;
  for (const sign of [-1,1]) {
    cord(loop.map(([x,y,z])=>[x*1.075,y+sign*8,z*1.085]),1.4,1.3,trim,6,up);
  }
  const {top}=tapeOnCoat(s,shirt,[[7,-43,18],[8,-47,27],[9,-34,23],[10,-28,18],[11,-9,3]],colour,6);
  const end:Point=[-63*w,1404*h,86*w];
  cord([top,end],15,7,colour);
  const fold=tapeOnCoat(s,shirt,[[7,-51,13],[8,-71,20],[9,-77,14],[10,-91,2]],trim,4);
  cord([fold.top,end],12,6,trim);
  padded(end,22,19,19,colour,.73);
  cord([[-69*w,1417*h,90*w],[-67*w,1404*h,106*w],[-60*w,1390*h,93*w]],3,2,trim);
}

function workVest(s:Surface,cut:Cut,shirt:Pattern) {
  const { height:h,width:w }=cut;
  // Broad fluorescent web, reflective strips on the chest, and a
  // second trace around the waist for visibility from behind.
  for (const sign of [-1,1]) {
    const pins=(r:number):[number,number,number][]=>[6,7,8,9,10,11,12].map((k,i)=>
      [k,sign*w*(97+Math.sin(i*.48)*9),r]);
    const { top }=tapeOnCoat(s,shirt,pins(33),yellow,5);
    tapeOnCoat(s,shirt,pins(19),foil,8);
    const {cord}=sew(s,3);
    const seam:Point[]=[[top[0],top[1]-5,top[2]-1],[top[0],top[1]+7,top[2]],[sign*98*w,1409*h,69],
      [sign*100*w,1423*h,31],[sign*103*w,1420*h,-35],[sign*102*w,1390*h,-81]];
    cord(seam,33,4.6,yellow,10);
    cord(seam.map(([x,y,z])=>[x,y+3.9,z*1.052]),19,4.6,foil,10);
  }
  band(s,shirt,11,12,foil,4);
  band(s,shirt,13,14,yellow,4);
  band(s,shirt,14,15,foil,4);
  const { cord,padded }=sew(s,5);
  // Hearing defenders move with the head. Rest the upholstered
  // cups around the ears. The headband goes behind the crown.
  for (const side of [-1,1]) {
    const x=side*93*s.wide,y=1000*s.eye-22;
    padded([x,y,-12],18,55,40,rubber,.81);
    padded([x*1.18,y,-12],13,49,33,[.862,.166,.018],.79);
    padded([x*1.31,y,-12],3,29,18,indigo,.81);
    cord([[x*1.29,y,-12],[x*1.28,y+33,-33],[x*.88,y+60,-85],[0,y+66,-118]],5,4,rubber);
  }
}

// The apron ties and service pocket stay on the torso when the
// arms move. Keep the full hem clear of the walking thighs.
function apron(s:Surface, cut:Cut, shirt:Pattern, cleaner:boolean) {
  const { width:w,height:h }=cut;
  const tone:Tint=cleaner ? duck : [.146,.071,.04];
  const thread:Tint=cleaner ? foil : [.59,.34,.154];
  const { cord }=sew(s,3);
  const { padded }=sew(s,1);
  for (const sign of [-1,1]) {
    const {top}=tapeOnCoat(s,shirt,[[6,sign*82*w,10],[7,sign*83*w,11],[8,sign*90*w,10],[9,sign*92*w,11]],tone,6);
    cord([[sign*89*w,1409*h,-54],[sign*84*w,1434*h,4],top],10,4,tone);
  }
  tapeOnCoat(s,shirt,[[9,0,103],[10,0,111],[11,0,120],[12,0,130],[13,0,137],[14,0,136],[15,0,131]],tone,6);
  band(s,shirt,12,13,tone,7);
  const { y,z }=coatSurface(s,shirt)(13,0);
  padded([0,y-6,z+13],85,36,6,tone,.22);
  padded([0,y+28,z+17],84,2,2,thread,.36,12);
  for (const x of [-35,35]) padded([x,y-6,z+19],1.4,30,1.3,thread,.5,8);
  for (const [x,d] of [[38,64],[54,71]]) padded([x,y+d-49,z+11],4.7,46,4.7,cleaner?indigo:rubber,.94,8);
}

// A belt pack goes on the hip opposite the shoulder radio. Mount
// the handset over the seam and run its lead behind the shoulder.
function radio(s:Surface,cut:Cut,shirt:Pattern) {
  band(s,shirt,14,16,rubber,6.8);
  const { width:w,height:h }=cut;
  const clip=coatSurface(s,shirt)(8,-105*w);
  const { padded,cord }=sew(s,3);
  const x=clip.x, y=clip.y, z=clip.z+14;
  padded([x,y,z],25,35,14,rubber,.43);
  padded([x,y,z+12],20,25,4,indigo,.38,12);
  for (let j=0;j<5;j++) padded([x,y+12-j*5,z+17],16,1.3,1.3,rubber,.62,8);
  cord([[x-7,y+30,z],[x-28,y+51,z-14],[-128*w,1413*h,32],[-123*w,1411*h,-34],[-81*w,1394*h,-84]],3,3,rubber);
  const belt=sew(s,1);
  belt.padded([0,1037*h,129*w],35,21,6,rubber,.41,10);
  belt.padded([0,1037*h,135*w],24,14,3,foil,.31,10);
  belt.padded([114*w,1030*h,100*w],36,52,20,rubber,.45,12);
  belt.padded([114*w,1064*h,118*w],35,22,7,indigo,.39,12);
  belt.padded([114*w,1055*h,125*w],5,5,2,foil,.85,10);
}

export function uniform(s:Surface,cut:Cut,shirt:Pattern) {
  const role=cut.uniform;
  if (role==='ramp') workVest(s,cut,shirt);
  if (role==='security'||role==='officer') {
    radio(s,cut,shirt);
    shoulders(s,cut,false);
    nameplate(s,cut,shirt,true);
  }
  if (role==='cafe'||role==='cleaner') apron(s,cut,shirt,role==='cleaner');
  if (role==='store'||role==='desk'||role==='pilot'||role==='cabin') {
    const colour:Tint=cut.detail>.47 ? wine : azure;
    nameplate(s,cut,shirt,false);
    if (role==='desk' || role==='cabin') silk(s,cut,shirt,colour);
    if (role==='store' || role==='desk') lanyard(s,cut,shirt,role==='store' ? wine : indigo);
    if (role==='pilot') {
      shoulders(s,cut,true);
      const { top }=tapeOnCoat(s,shirt,[[6,0,9],[7,0,11],[8,-2,13],[9,-1,16],[10,2,20],
        [11,1,22],[12,0,18],[13,0,3]],wine,6);
      sew(s,3).padded(top,16,18,13,wine,.62);
    }
  }
  if (cut.id==='gate-check-in-agent') {
    const { padded,cord }=sew(s,5);
    const ear=1000*s.eye-26;
    // The radio at the podium and the one worn on the ramp use
    // separate earpieces. Keep the boom clear of the mouth.
    const x=-89*s.wide;
    padded([x,ear,-7],13,36,28,rubber,.83);
    padded([x-10,ear,-7],7,29,22,indigo,.86,12);
    cord([[x-15,ear,-8],[x-12,ear-18,37],[x+8,ear-36,81],[-39,ear-42,116]],2.6,2.6,rubber,8);
    padded([-37,ear-42,116],12,6,5,rubber,.75,12);
  }
  return { first:s.slots.length, count:0 };
}
