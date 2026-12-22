// One hand for both sides, mirrored in the bind frame. Curl the digits
// before fitting the grip to the rig. The buckle animation can then turn
// the palm and the first two wrist rings independently of the sleeve.
import { stitchJoint } from './cloth-skin.ts';
import { action } from './portrait-skin.ts';
import { Vector3 } from 'three';
import data from './traveller-anatomy.json' with { type: 'json' };
import { TAU, Surface, border, clamp } from './tailor.ts';
import type { Cut } from './traveller-wardrobe.ts';

const wristLoop = border(data.hand.faces);

function fingers(s: Surface, cut: Cut, sign: number) {
  const { points, faces, light } = data.hand;
  const hand = sign>0 ? 9 : 13;
  const { grip, bind, skin, width, child } = cut;
  const original = bind[hand];
  const scale = child ? .731 : .89*width;
  const begin=s.slots.length;
  const centroid = new Vector3();
  for (let i=0;i<light.length;i++) {
    const u=points[3*i]/100, v=points[3*i+1]/100, w=points[3*i+2]/100;
    // Flexion increases from knuckle to fingertip. The thumb crosses
    // the palm at a different angle. Keep the gaps between the fingers.
    const thumb = clamp((w-35)/11) * clamp((-v-17)/9);
    const hinge=76+.19*w;
    const stroke = Math.max(0,u-hinge);
    const bend = (1-thumb)*stroke*.019;
    const radius=1/.019+v;
    const ahead = u + (Math.sin(bend)*radius-stroke)*(1-thumb);
    const down=v-(1-Math.cos(bend))*radius;
    const cross=w*.94 - thumb*clamp((u-42)/60)*19;
    const x=sign*scale*(ahead-.09*cross)*.001;
    const y=scale*(down+.08*ahead+.12*cross)*.001;
    const z=scale*(cross+.19*ahead-.12*down)*.001;
    const pt = s.vertex(x,y,z,hand,skin,.33+.65*light[i]/255,[1,.94,.9]);
    action(s,pt,0);
    centroid.x+=x;centroid.y+=y;centroid.z+=z;
  }
  const offset=grip[Number(sign<0)].clone().sub(centroid.divideScalar(light.length));
  for (let i=begin;i<begin+light.length;i++) {
    s.xyz[3*i]+=offset.x; s.xyz[3*i+1]+=offset.y; s.xyz[3*i+2]+=offset.z;
  }
  for (let i=0;i<faces.length;i+=3) {
    s.triangles.push(begin+faces[i], begin+faces[i+(sign>0?1:2)], begin+faces[i+(sign>0?2:1)]);
  }
  const mid=new Vector3();
  let loop=wristLoop.map(i=>begin+i);
  for (const i of loop) mid.add(new Vector3().fromArray(s.xyz,3*i));
  mid.divideScalar(loop.length);
  // Tuck these rings into the cuff. Continue them even when a suit
  // sleeve covers the whole forearm so no pose can open up the wrist.
  for (const [dx,ry,rz,shade] of [[-.033,.022,.026,.95],[-.051,.026,.029,.89],[-.081,.031,.032,.73]]) {
    const next=loop.map(i=>{
      const a=Math.atan2(s.xyz[3*i+1]-mid.y,s.xyz[3*i+2]-mid.z);
      return s.vertex(original.x+sign*dx*width,original.y+ry*width*Math.sin(a),original.z+rz*width*Math.cos(a),
        hand-1,skin,shade,[1,.94,.9]);
    });
    for (let i=0;i<loop.length;i++) {
      const j=(i+1)%loop.length;
      if (sign>0) s.triangles.push(loop[j],loop[i],next[i],loop[j],next[i],next[j]);
      else s.triangles.push(loop[j],next[i],loop[i],loop[j],next[j],next[i]);
    }
    loop=next;
    mid.copy(original);
  }
}

export function sleeve(s: Surface, cut: Cut, sign: number): void {
  const { bind, coat, skin, width, short, formal, weight, quilt } = cut;
  const b=sign>0?7:11, shoulder=bind[b], elbow=bind[b+1], wrist=bind[b+2];
  const length=(x:number)=>x<448 ? shoulder.x+(x-193)*(elbow.x-shoulder.x)/255 :
    elbow.x+(x-448)*(wrist.x-elbow.x)/225;
  const n=18;
  const rings=[
    [143,17,18,.89],[148,32,37,.96],[157,46,56,1],[174,58,66,1.01],
    [193,65,71,1],[217,68,72,1.02],[258,65,69,.97],
    [296,65,65,.92],[317,64,64,.93],[327,62,63,.74],[333,65,64,.9],[341,62,61,.95],
    [346,short?48:61,short?49:61,short?.65:.86],[375,57,57,.87],[411,53,57,.87],
    [427,54,54,.87],[440,55,56,.88],[451,56,56,.91],[464,52,55,.94],[479,50,52,.89],[507,52,51,.98],
    [536,50,49,.94],[559,47,46,.9],[598,43,45,.92],[615,44,44,.97],
    [623,44,43,.8],[632,46,44,.94],[647,45,42,.88],[650,46,42,.77],
    [652,44,42,.96],[650,35,36,.6],[641,32,33,.42],
  ];
  const apex=s.vertex(length(141),shoulder.y,0,b,coat,.97);
  stitchJoint(s,apex,3,.88);
  let previous=-1;
  for (const [k,[x,ry,rz,shade]] of rings.entries()) {
    const cuff=x>=630, bare=short && x>341;
    const joint=x<=448?b:b+1;
    const first=s.slots.length;
    const size=width*weight*(bare ? .78 : quilt ? 1.077 : 1);
    for (let i=0;i<n;i++) {
      const a=i*TAU/n, h=Math.sin(a), z=Math.cos(a);
      const turn=(bare?.003:.019)*Math.cos(7*a+k*.84);
      const fold=!bare && k>6 && k<23 ? .04*Math.cos(4*a+.3*x) : 0;
      const radius=size*(1+turn+fold);
      const light=shade*(1+turn*4+fold*2)*(.86+.15*h);
      const centre=x>595 ? .002 : .005;
      const pt=s.vertex(length(x)+.002*sign*Math.sin(3*a+.14*k),shoulder.y+.001*ry*radius*h,
        centre+.001*rz*radius*z,joint,bare?skin:formal&&cuff?cut.top:coat,light);
      // Let the shoulder seam take the load. When the wearer shrugs,
      // the cloth under the raised arm still joins the jacket. At the
      // elbow, transfer a little more weight at the inside of the bend.
      if (x<210) stitchJoint(s,pt,3,.84*clamp((211-x)/69)**1.73);
      else if (x>382 && x<516) {
        const delta = clamp(.5+(x-448)/118);
        const flex=delta*delta*(3-2*delta);
        stitchJoint(s,pt,joint===b ? b+1 : b, joint===b ? flex : 1-flex);
      } else if (bare) action(s,pt,0);
    }
    if (previous<0) s.cap(apex,first,n,sign<0);
    else s.stitch(previous,first,n,sign<0);
    previous=first;
  }
  // Finish the inside of each cuff behind the two wrist rings. The
  // end is visible when the palms turn up in front of the locker.
  const lining=s.vertex(length(638),shoulder.y,.002,b+1,short?skin:coat,short?.74:.33);
  s.cap(lining,previous,n,sign>0);
  fingers(s,cut,sign);
}
