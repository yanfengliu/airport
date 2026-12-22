// The Polyfork Check-In Desk Run provides the measured counter, scale,
// take-away belt, printer and terminal. Preserve its actual points of
// support, including the incline and the uneven tops of the rear slats.
// Additional fittings and finishes are original. Local +Z faces the line.
import * as T from 'three';
import { checkinFeed, checkinReturn, FEED_SECONDS } from '../dynamic/checkin-case.ts';
import { MeshBuilder, box, rgb, shade, type RGB } from '../builder.ts';
import type { Fitting } from '../../sim/terminal/fittings.ts';
import type { Terminals } from '../../sim/terminal/terminals.ts';
import { deskWork, keyboard, keyId, keyX, keyZ } from '../models/desk-motion.ts';
import { counterBays, deskDisplays, deskSignal, displayMesh, type CounterBay } from './checkin-signs.ts';

const steel = rgb(0xa9b5bc), alloy = rgb(0x687984), dark = rgb(0x192535), rubber = rgb(0x212835);
const porcelain = rgb(0xd2d0c7), bronze = rgb(0x70503d), housing = rgb(0x3a4551);
const plain = 0, laminate = 1, stone = 2, brushed = 3, incline = 4, returnBelt = 5;
const keys = 6, caution = 7, signal = 8, light = 9, grille = 10, rubberMat = 11, marker = 12;

/** Per-triangle finish in the desk's own coordinate system. */
function finish(slot: number, x: number, y: number, z: number): [RGB,number] {
  if (slot === 0) {
    if (y > .98 || (z < .879 && y > .739)) return [porcelain, stone];
    return z >= .879 ? [bronze,laminate] : [alloy,brushed];
  }
  if (slot === 1) return [dark,plain];
  if (slot === 2 || slot === 3) return y <= .101 ? [rubber,plain] : [alloy,brushed];
  if (slot === 4) return [steel,brushed];
  if (slot === 5) return x > -.3 ? [housing,plain] : [dark,plain];
  if (slot === 6) return [rgb(0x12202d),plain];
  if (slot === 7) return [rgb(0xdfddd3),plain];
  const rear = z < -.589 && y < .56;
  return [rear ? rgb(0x424f59) : rgb(0x3d4853),rear ? returnBelt : incline];
}

export function checkinGeometry(model: T.BufferGeometry, overhead: boolean) {
  const b = new MeshBuilder();
  const {position:p, slot} = model.attributes, index = model.getIndex()!;
  // In the added geometry the UV channel selects a finish. This keeps a
  // row of mixed metals, laminate and rubber in a single instanced draw.
  const vertex = (x:number,y:number,z:number,c:RGB,kind:number,key=0) =>
    b.vertex(x,-z,y,0,0,0,c,kind,key);
  const copy = (i:number,c:RGB,kind:number) => vertex(p.getX(i),p.getY(i),p.getZ(i),c,kind);
  for (let k=0; k<index.count; k+=3) {
    const i=index.getX(k), j=index.getX(k+1), m=index.getX(k+2);
    const average = (axis:number) => (p.getComponent(i,axis)+p.getComponent(j,axis)+p.getComponent(m,axis))/3;
    const [c,kind] = finish(slot.getX(i),average(0),average(1),average(2));
    b.tri(copy(i,c,kind),copy(j,c,kind),copy(m,c,kind));
  }
  const catalogVertices = b.vertexCount;
  // A folded sheet or moulding. Chamfer the visible corners and return
  // the front lip to catch the task light at a grazing angle.
  function part(x:number,y:number,z:number,w:number,h:number,d:number,c:RGB,kind=plain,r=0,key=0) {
    const a=w/2, u=h/2;
    const ring = (offset:number, depth:number) => {
      const wx=a-offset, hy=u-offset;
      const bevel = Math.max(.0002, r - offset*.5);
      const points = r > 0 ? [
        [-wx+bevel,-hy],[wx-bevel,-hy],[wx,-hy+bevel],[wx,hy-bevel],
        [wx-bevel,hy],[-wx+bevel,hy],[-wx,hy-bevel],[-wx,-hy+bevel],
      ] : [[-wx,-hy],[wx,-hy],[wx,hy],[-wx,hy]];
      return points.map(([dx,dy])=>vertex(x+dx,y+dy,z+depth,c,kind,key));
    };
    const lip = Math.min(d*.2,r*.3,.003);
    const back=ring(0,-d/2), edge=ring(0,d/2-lip), front=lip ? ring(lip,d/2) : edge;
    for (let i=0; i<front.length; i++) {
      const j=(i+1)%front.length;
      b.quad(back[i],back[j],edge[j],edge[i]);
      if (lip) b.quad(edge[i],edge[j],front[j],front[i]);
      if (i>0 && j>0) {
        b.tri(front[0],front[i],front[j]);
        b.tri(back[0],back[j],back[i]);
      }
    }
  }

  // Satin corner angles, a steel scuff rail and a shadow gap below the
  // transaction ledge. The small scale sits on the outer end of the slab.
  for (const x of [-.982,.272]) part(x,.512,1.212,.031,.82,.007,steel,brushed);
  part(-.355,.14,1.213,1.23,.076,.008,steel,brushed);
  part(-.355,.905,1.213,1.226,.046,.008,alloy,brushed);
  part(-.355,.914,1.218,1.203,.012,.003,porcelain,light);
  part(-.355,.50,1.226,.706,.389,.003,dark,plain,.012);
  part(.646,.16,1.211,.664,.257,.005,alloy,brushed);
  part(.646,.062,1.216,.603,.045,.005,rubber,caution);
  part(.646,.234,1.216,.48,.023,.006,dark,grille);
  // Replaceable rubbing strips on the fixed guards. Recess the paired
  // infeed lamps in the ends, completely outside the bag path.
  for (const [x,top] of [[.325,.42],[.9635,.44]]) {
    part(x,top+.0017,.906,.041,.0034,.50,alloy,brushed);
    part(x,.343,1.212,.042,.099,.010,dark,plain,.005);
    part(x,.343,1.218,.024,.073,.004,dark,marker,.004);
  }
  part(.146,1.063,1.046,.217,.026,.163,steel,brushed);
  part(.146,1.119,1.035,.201,.086,.127,housing,plain,.012);
  part(.146,1.119,1.102,.169,.067,.009,dark,plain,.007);
  part(.146,1.119,1.108,.118,.036,.004,dark,signal);
  // Workstation, VESA back and ventilation slots, compact keyboard,
  // receipt chute and a rubber comfort mat in the agent's footwell.
  part(-.575,1.258,.651,.155,.15,.053,housing,plain,.008);
  part(-.575,1.359,.655,.327,.041,.015,dark,grille);
  // A pull-out keyboard on two brackets, screwed to the worktop. At
  // the back of the desk a standing agent could not reach the keys.
  const k = keyboard;
  for (const x of [-.766,-.288]) {
    part(x,.788,.467,.06,.016,.114,alloy,brushed);
    part(x,.861,.477,.034,.13,.041,steel,brushed);
    part(x,.917,.311,.024,.028,.369,alloy,brushed);
    part(x,.931,.227,.019,.015,.32,steel,brushed);
  }
  part(-.523,.942,k.z+.009,.51,.018,.159,housing,plain,.005);
  part(k.x,.960,k.z,.321,.018,.137,dark,plain,.003);
  for (let row=0; row<k.rows; row++) for (let col=0; col<k.columns; col++) {
    part(keyX(col), k.top-.0045, keyZ(row), k.dx-.0019, .009, k.dz-.0019,
      row<1 || col===0 || col===15 ? dark : rubber,keys,0,keyId(col,row));
  }
  part(k.mouse,.9695,k.z,.058,.037,.093,dark,plain,.016);
  part(k.mouse,.983,k.z-.002,.003,.009,.038,housing,plain);
  part(-.075,.864,.508,.228,.016,.006,dark,plain);
  part(-.352,.00175,-.046,1.16,.0035,.90,rubber,rubberMat);
  if (overhead) {
    // Freestanding screens supported from the transverse belt's back
    // flange. Leave the rear free for a second row on a check-in island.
    for (const x of [-.653,.073]) {
      part(x,.774,-1.22,.10,.048,.051,alloy,brushed);
      part(x,1.373,-1.22,.043,1.18,.044,steel,brushed);
    }
    // Cross member behind each post and a light under its leading edge.
    // Both end inside the width of one replaceable two-metre module.
    part(0,1.775,-1.18,1.986,.089,.065,alloy,brushed,.006);
    part(0,1.741,-1.146,1.968,.011,.004,porcelain,light);
    part(-.29,2.245,-1.201,1.13,.632,.097,dark,plain,.018);
    part(-.29,2.384,-1.252,.795,.066,.006,housing,grille);
    part(-.29,2.053,-1.252,.453,.151,.006,housing);
    part(-.29,1.945,-1.153,.045,.008,.005,porcelain,light);
  }
  const geometry=b.build();
  geometry.computeVertexNormals();
  geometry.userData.catalogVertices=catalogVertices;
  return geometry;
}

// Rubber tread travels with the case. Eight pitches between receipts
// 1.2 seconds apart and 31 in the complete 4.65 s feed avoid a phase
// discontinuity when the second bag takes over an already moving belt.
export function feedPitch(age: number): number {
  return 31 * checkinFeed(age);
}
export function returnPitch(age: number): number {
  return 16 * checkinReturn(age);
}

// Broad colour follows the installed materials. Fine scuffs stay in
// equipment metres. Attenuate each pattern before it becomes subpixel.
const deskFinish = `
  int surface = int(vCounter.w + .5);
  vec3 q = vCounter.xyz;
  vec3 change = fwidth(q);
  float seed = vJob.w;
  if (surface == ${laminate}) {
    // Low-gloss bronze veneer, a slightly darker return under the top.
    float u = q.x+q.z*.031;
    float cut = sin(u*53.+.75*sin(u*96.+seed)+.17*sin(q.y*8.)+seed);
    float fine = sin(u*480.+sin(u*71.)+.82*sin(q.y*4.)+seed);
    float grain = .034*cut*(1.-smoothstep(.013,.039,change.x))
      + .053*fine*(1.-smoothstep(.002,.008,change.x));
    vec2 edge = max(vec2(0.),abs(q.xy+vec2(.355,-.5))-vec2(.36,.2));
    float bezel = .62+.38*smoothstep(0.,.029,length(edge));
    float reveal = smoothstep(0.,.032,min(q.x+1.,.29-q.x));
    diffuseColor.rgb *= (1.+grain+.033*sin(seed))*(1.-.49*smoothstep(.77,.933,q.y))
      * mix(.74,1.,reveal) * (q.z>1.2 ? bezel : 1.);
    roughnessFactor = .55-grain;
  } else if (surface == ${stone}) {
    vec2 cell = floor(q.xz*183.+seed);
    float mineral = fract(52.981*fract(dot(cell,vec2(.06711056,.00583715))));
    float amount = (1.-smoothstep(.002,.006,max(change.x,change.z)));
    diffuseColor.rgb *= 1.-.115*step(.79,mineral)*amount;
    // Light falls off at the bases of the scale and monitor. The
    // workstation ledge lies in the shade of the transaction counter.
    if (q.y>1.047) {
      vec2 d = abs(q.xz-vec2(.146,1.046))-vec2(.109,.082);
      diffuseColor.rgb *= .49+.51*smoothstep(0.,.047,length(max(d,0.)));
    } else if (q.y<.8) {
      vec2 d = abs(q.xz-vec2(-.575,.68))-vec2(.1,.085);
      diffuseColor.rgb *= (.62+.38*smoothstep(0.,.05,length(max(d,0.))))*(1.-.58*smoothstep(.57,.88,q.z));
    }
    roughnessFactor = .36+.08*mineral*amount;
  } else if (surface == ${brushed}) {
    float stroke = sin((q.y+q.z*.06)*1580.+seed);
    float hair = stroke*(1.-smoothstep(.0009,.003,change.y));
    float worn = 1.-smoothstep(.08,.23,q.y);
    roughnessFactor = .39+.13*worn+.07*hair;
    metalnessFactor = .46;
    diffuseColor.rgb *= (.99-.08*worn+.025*hair)*(.66+.34*smoothstep(0.,.108,q.y));
  } else if (surface == ${incline} || surface == ${returnBelt}) {
    // The catalogue return carries cases towards -X, the scale feeds -Z.
    float pos = surface == ${incline} ? q.z*(31./1.9)+vJob.x : q.x*(16./1.122)+vJob.y;
    float span = surface == ${incline} ? abs(q.x-.64) : abs(q.z+.89);
    float width = surface == ${incline} ? change.z*(31./1.9) : change.x*(16./1.122);
    float groove = 1.-smoothstep(.012,.022+width,abs(fract(pos)-.5));
    float wear = 1.-smoothstep(.12,.29,span);
    float border = 1.-.36*smoothstep(.22,.301,span);
    diffuseColor.rgb *= border*(.91+.24*wear-.39*groove*(1.-smoothstep(.085,.35,width)));
    roughnessFactor = .77-.19*wear;
  } else if (surface == ${keys}) {
    // A short pale legend near the back left of each cap. Fade ink
    // below a pixel instead of shimmering as the eye pulls away.
    vec2 pitch = vec2(${keyboard.dx},${keyboard.dz});
    vec2 uv = fract((q.xz-vec2(${keyboard.x},${keyboard.z}))/pitch);
    vec2 size = change.xz/pitch;
    vec2 glyph = abs(uv-vec2(.68,.68));
    float letter = 1.-smoothstep(.064,.095+length(size),max(.56*glyph.x,glyph.y));
    diffuseColor.rgb += vec3(.29,.323,.34)*letter*(1.-smoothstep(.09,.32,max(size.x,size.y)));
  } else if (surface == ${caution}) {
    float u = (q.x+q.y)*11.;
    float w = clamp((change.x+change.y)*5.5,.018,.45);
    diffuseColor.rgb = mix(vec3(.025,.029,.032),vec3(.82,.49,.028),
      mix(smoothstep(.25-w,.25+w,abs(fract(u)-.5)),.5,smoothstep(.17,.45,w)));
  } else if (surface == ${grille}) {
    float slat = 1.-smoothstep(.1,.24,abs(fract(q.x*78.)-.5));
    diffuseColor.rgb *= 1.-.78*slat*(1.-smoothstep(.002,.007,change.x));
  } else if (surface == ${rubberMat}) {
    float ridge = sin(q.x*390.)*sin(q.z*390.);
    diffuseColor.rgb *= .78+.12*ridge*(1.-smoothstep(.002,.006,max(change.x,change.z)));
    roughnessFactor = .91;
  }
`;

export function deskMaterial() {
  const material = new T.MeshStandardMaterial({ flatShading:true, vertexColors:true, roughness:.67 });
  material.name = 'Check-in millwork';
  material.onBeforeCompile = shader => {
    const variables = 'varying vec4 vCounter; varying vec4 vJob;\n';
    shader.vertexShader = variables+'attribute vec3 deskMotion; attribute vec4 deskKeys;\n'+shader.vertexShader.replace('#include <begin_vertex>',`
      #include <begin_vertex>
      if (uv.x == float(${keys})) {
        if (uv.y == deskKeys.x) transformed.y -= deskKeys.y;
        if (uv.y == deskKeys.z) transformed.y -= deskKeys.w;
      }
      vCounter=vec4(position,uv.x);
      vJob=vec4(deskMotion, dot(instanceMatrix[3].xz,vec2(.75,.68)));
    `);
    shader.fragmentShader = variables+`
      #ifndef TONE_MAPPING
        uniform float toneMappingExposure;
      #endif
    `+shader.fragmentShader
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\n'+deskFinish)
      .replace('#include <lights_fragment_end>', `
        #include <lights_fragment_end>
        // Warm overhead task light, muted on the underside of the ledge.
        vec3 roomUp = inverseTransformDirection(normal,viewMatrix);
        float work = .047+.07*roomUp.y+.054*max(0.,-roomUp.y);
        // Task lights at the monitor and the strip just below the ledge
        // become the main sources as daylight falls. Keep an unattended
        // desk dimmer and leave the underside of the worktop in shade.
        float dusk = smoothstep(1.2,2.8,toneMappingExposure);
        float staffed = step(1.5,vJob.z);
        float facingUp = smoothstep(-.6,.75,roomUp.y);
        float panel = smoothstep(.05,.72,q.y)*step(1.19,q.z);
        work += dusk*(.54+.46*staffed)*(.09+.29*facingUp+.25*panel);
        float lamp = 1./toneMappingExposure;
        reflectedLight.indirectDiffuse += diffuseColor.rgb*vec3(1.,.955,.88)*work*lamp;
        if (surface == ${light}) totalEmissiveRadiance += vec3(1.8,1.6,1.2)*lamp;
        if (surface == ${marker}) {
          // The infeed is still running when the agent can call again.
          // These lamps follow the actual feed, independent of staffing.
          float running = smoothstep(0.,.62,min(vJob.x,31.-vJob.x));
          totalEmissiveRadiance += vec3(2.8,.72,.016)*lamp*running;
        }
        if (surface == ${signal}) {
          bool transfer = vJob.x>0.;
          vec3 led = transfer ? vec3(.02,.9,1.37)
            : vJob.z > 3.5 || (vJob.z > 1.5 && vJob.z < 2.5) ? vec3(.08,1.78,.62)
            : vJob.z > .5 ? vec3(1.65,.24,.03) : vec3(.036,.04,.044);
          float band = (q.x-.087)*42.37;
          float edge = smoothstep(.028,.081+change.x*21.,abs(fract(band)-.5));
          float strength = transfer ? .22+.78*step(floor(band),floor(vJob.x*5./31.)) : 1.;
          totalEmissiveRadiance += led*lamp*strength*mix(1.,edge,1.-smoothstep(.002,.007,change.x));
        }
      `);
  };
  material.customProgramCacheKey=()=>'check-in-millwork';
  return material;
}

// Preserve the original backwall footprint (including its thick fascia),
// the colour assigned to each carrier and the mounts for the transfer sign.
export function deskWall(b: MeshBuilder, wall: Fitting, h: number, brand: RGB) {
  const { x,y,heading,height,length,width }=wall;
  const stripe = h+height-.4;
  const n = Math.max(1,Math.round(length/1.42));
  const silver = rgb(0x98a5ad);
  const low = (a:number,bottom:number,top:number,span:number,depth:number,c:RGB) =>
    box(b,x+a*Math.cos(heading),y+a*Math.sin(heading),bottom,top,span/2,depth/2,heading,c,shade(c,1.07));
  low(0,h,stripe,length,width-.018,alloy);
  low(0,h,h+.12,length,width,steel);
  for (let i=0; i<n; i++) {
    const centre = length*((i+.5)/n-.5);
    low(centre,h+.125,stripe-.048,length/n-.008,width,shade(silver,.98+.015*((i*7)%4)));
    low(centre,stripe-.046,stripe-.012,length/n-.008,width,rgb(0xe9c996));
    // Flush service locks on the passenger-facing side of the rear belt.
    const a = centre+length/n*.361, z = width/2+.002;
    const px = x+a*Math.cos(heading)+z*Math.sin(heading);
    const py = y+a*Math.sin(heading)-z*Math.cos(heading);
    box(b,px,py,stripe-.25,stripe-.171,.021,.003,heading,alloy,steel);
  }
  low(0,stripe,stripe+.035,length,width+.025,alloy);
  low(0,stripe+.035,h+height-.024,length,width+.04,brand);
  low(0,h+height-.024,h+height,length,width+.04,steel);
}

interface Station {
  bay: CounterBay;
  i: number;
  feed: number;
  row: { returnTravel:number; stations: Station[] };
  motion?: T.InstancedBufferAttribute;
  press?: T.InstancedBufferAttribute;
  slot: number;
}

export function checkinCounters(terminal: Terminals, arrivals: boolean, model: T.BufferGeometry) {
  const bays = counterBays(terminal,arrivals);
  if (!bays.length) return null;
  const display = deskDisplays(bays);
  const geometry = checkinGeometry(model,!arrivals);
  const material = deskMaterial();
  const byDesk = new Map<Fitting,Station>();
  const lines = new Map<number,Station['row']>();
  bays.forEach((bay,i) => {
    const row: Station['row'] = lines.get(bay.place) ?? { returnTravel:0, stations:[] };
    const station = { bay, i, row, feed:0, slot:-1 };
    row.stations[bay.server] = station;
    lines.set(bay.place,row);
    byDesk.set(bay.fixture, station);
  });
  return {
    mesh: displayMesh(display, arrivals),
    // Share the shell and its UVs across the terminal. Only the small
    // activity buffer is private to a culled tile of instances.
    fit(mesh:T.InstancedMesh, fixtures:readonly Fitting[]) {
      const tile = new T.BufferGeometry();
      for (const [name,data] of Object.entries(geometry.attributes)) tile.setAttribute(name,data);
      tile.setIndex(geometry.index);
      const motion = new T.InstancedBufferAttribute(new Float32Array(3*fixtures.length),3);
      motion.setUsage(T.DynamicDrawUsage);
      tile.setAttribute('deskMotion',motion);
      const press = new T.InstancedBufferAttribute(new Float32Array(4*fixtures.length),4);
      press.setUsage(T.DynamicDrawUsage);
      tile.setAttribute('deskKeys',press);
      mesh.geometry = tile;
      mesh.material = material;
      mesh.computeBoundingSphere();
      fixtures.forEach((f,i) => {
        const station = byDesk.get(f);
        if (station) { station.motion = motion; station.press = press; station.slot = i; }
      });
    },
    update(world:Terminals,time:number) {
      for (const row of lines.values()) row.returnTravel=0;
      for (const station of byDesk.values()) station.feed=0;
      for (const item of world.recentCheckinCases()) {
        const age=time-item.at;
        if (age<0 || age>6) continue;
        const station=lines.get(item.place)?.stations[item.server];
        if (!station) continue;
        if (age<=FEED_SECONDS) station.feed=Math.max(station.feed,feedPitch(age));
        // The collector runs past the whole row. Add overlapping motor
        // strokes. Removing a completed stroke changes only whole ribs.
        station.row.returnTravel+=returnPitch(age);
      }
      for (const { bay, i, motion, press, slot, feed, row } of byDesk.values()) {
        const server = world.queues.get(bay.place)?.servers[bay.server];
        display.change(i,deskSignal(server,time));
        if (!motion || !press) continue;
        const strokes = server?.arrived && server.serving >= 0 ? deskWork(server, time) : undefined;
        const l = strokes?.left, r = strokes?.right;
        const left = l?.travel ? l.key : 0, right = r?.travel ? r.key : 0;
        const dl = Math.fround(l?.travel ?? 0), dr = Math.fround(r?.travel ?? 0);
        if (left !== press.getX(slot) || right !== press.getZ(slot) || dl !== press.getY(slot) || dr !== press.getW(slot)) {
          press.setXYZW(slot,left,dl,right,dr);
          press.needsUpdate=true;
        }
        const a=Math.fround(feed), b=Math.fround(row.returnTravel);
        if (motion.getX(slot)===a && motion.getY(slot)===b && motion.getZ(slot)===display.current[i]) continue;
        motion.setXYZ(slot,a,b,display.current[i]);
        motion.needsUpdate=true;
      }
    },
  };
}
