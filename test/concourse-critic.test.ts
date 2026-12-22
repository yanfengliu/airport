import { expect, it, vi } from 'vitest';
import * as T from 'three';
import { loadModelsFromDisk } from './helpers/models.ts';
import { standInCanvases } from './helpers/canvas.ts';
import { FLOOR } from '../src/sim/terminal/plan.ts';
import type { Fitting } from '../src/sim/terminal/fittings.ts';
import type { Terminals } from '../src/sim/terminal/terminals.ts';
import { MODEL_OF, STANCHIONS } from '../src/render/static/interiors.ts';
import { CHECKED_STYLES } from '../src/render/models/luggage.ts';
import { counterBays } from '../src/render/static/checkin-signs.ts';
import { checkinCounters, checkinGeometry } from '../src/render/static/checkin-desk.ts';
import { fitQueue, queueMesh } from '../src/render/static/checkin-queue.ts';
import { signalCheck, fittedDisplays, queueChecks, caseChecks, hardwareCheck } from '../tools/visual/concourse-critic.ts';

const models=loadModelsFromDisk([MODEL_OF.desk!,STANCHIONS,...CHECKED_STYLES]);
const source=models.get(MODEL_OF.desk!)!.geometry;

function hall(arrivals=true) {
  const floor=arrivals ? FLOOR.arrivals : FLOOR.landside;
  const desks:Fitting[] = [-2,0,2].map(x=>({kind:'desk',floor,x,y:0,heading:0,length:2,width:2.51,height:1.43,tint:-1}));
  // Queue order, left-to-right display numbers and mesh order all differ.
  const servers=[2,-2,0].map(x=>({x:x-.5,y:-1.705,open:true,attended:true,serving:-1,arrived:false,arrivedAt:Infinity}));
  const place={id:0,kind:'checkin',floor,heading:Math.PI/2,x:0,y:-1.705};
  const drops: {id:number; at:number; place:number; server:number}[]=[];
  const world={
    queues:new Map([[0,{servers}]]), fittings:{items:desks},
    plan:{places:[place],recheck:arrivals?[place]:[],heightAt:()=>0}, recentCheckinCases:()=>drops, checkinLoad:()=>undefined,
  } as unknown as Terminals;
  return {world,desks,servers,drops};
}

it('never advertises a staffed but occupied or closing counter as available',()=>{
  expect(signalCheck().severity).toBe('pass');
  expect(signalCheck(s=>s?.attended?'Open':'Closed').severity).toBe('fail');
});

it('mounts both screens on every module and detects a missing station',()=>{
  const {world,desks}=hall(), bays=counterBays(world,true), g=checkinGeometry(source,false);
  expect(bays.map(b=>[b.number,b.server,b.fixture.x])).toEqual([[1,1,-2],[2,2,0],[3,0,2]]);
  const checks=fittedDisplays(world,bays,g,true);
  expect(checks.filter(f=>f.severity!=='pass')).toEqual([]);
  desks.pop();
  expect(fittedDisplays(world,counterBays(world,true),g,true)[0].severity).toBe('fail');
});

it.each([true,false])('keeps the correct number and text on each screen (arrivals %s)',arrivals=>{
  const {world,servers}=hall(arrivals);
  standInCanvases();
  try {
    const create=document.createElement;
    const ink:{text:string;x:number;y:number}[]=[];
    vi.stubGlobal('document',{ createElement:()=>{
      const canvas=create('canvas');
      const ctx=canvas.getContext('2d')!;
      let dx=0, dy=0, sx=1, sy=1;
      Object.assign(ctx,{
        setTransform:(a:number,_b:number,_c:number,d:number,x:number,y:number)=>{dx=x;dy=y;sx=a;sy=d;},
        fillText:(text:string,x:number,y:number)=>ink.push({text,x:x*sx+dx,y:y*sy+dy}),
      });
      return canvas;
    }});
    const counters=checkinCounters(world,arrivals,source)!;
    const {geometry,material}=counters.mesh;
    const texture=(material as T.MeshBasicMaterial).map!.image as HTMLCanvasElement;
    const uv=geometry.getAttribute('uv');
    const read=(n:number)=>ink.filter(({x,y})=>
      x>uv.getX(n)*texture.width&&x<uv.getX(n+2)*texture.width&&
      y>(1-uv.getY(n+2))*texture.height&&y<(1-uv.getY(n))*texture.height).map(i=>i.text);
    servers[1].open=false;
    servers[0].serving=41;
    counters.update(world,20);
    const stride=arrivals ? 8 : 12;
    const front=(i:number)=>read(i*stride);
    const light=(i:number)=>read(i*stride+(arrivals?0:8));
    const employee=(i:number)=>read(i*stride+4);
    const title=arrivals?[]:['CHECK-IN'];
    if (!arrivals) expect([front(0),front(1),front(2)]).toEqual([['01'],['02'],['03']]);
    expect([light(0),light(1),light(2)]).toEqual([['01',...title,'Closed'],['02',...title,'Open'],['03',...title,'Next']]);
    expect([employee(0),employee(1),employee(2)]).toEqual([[],['Open'],['Next']]);
    servers[0].arrived=true;
    servers[0].arrivedAt=20.5;
    counters.update(world,20.5);
    expect([light(2),employee(2)]).toEqual([['03',...title,'In use'],['In use']]);
    if (!arrivals) expect(front(2)).toEqual(['03']);
  } finally { vi.unstubAllGlobals(); }
});

it('follows service and individual case releases and holds the same pose when paused',()=>{
  const {world,desks,servers,drops}=hall();
  standInCanvases();
  try {
    const counters=checkinCounters(world,true,source)!;
    const batch=new T.InstancedMesh(source,new T.MeshLambertMaterial(),3);
    counters.fit(batch,[desks[1],desks[0],desks[2]]);
    counters.update(world,100);
    const motion=batch.geometry.getAttribute('deskMotion') as T.InstancedBufferAttribute;
    const uv=counters.mesh.geometry.getAttribute('uv') as T.BufferAttribute;
    const initial=uv.array.slice();
    servers[0].serving=19;
    counters.update(world,100.5);
    expect(uv.array.slice(0,32)).toEqual(initial.slice(0,32));
    expect(uv.array.slice(32)).not.toEqual(initial.slice(32));
    const version=uv.version;
    drops.push({id:11,at:100.5,place:0,server:0});
    counters.update(world,101.7);
    // The reader still holds the first case on the scale. Each
    // 1.2-second advance on the incline moves ten complete ribs.
    expect([motion.getX(0),motion.getX(1),motion.getX(2)]).toEqual([0,0,0]);
    counters.update(world,102.9);
    expect([motion.getX(0),motion.getX(1),motion.getX(2)]).toEqual([0,0,10]);
    const frozen=motion.version;
    counters.update(world,102.9);
    expect([motion.version,uv.version]).toEqual([frozen,version]);
    counters.update(world,104.1);
    expect(motion.getX(2)).toBe(20);
    // Halfway through the last 16 ribs on the rear collector.
    counters.update(world,105.9);
    expect(motion.getY(0)).toBeCloseTo(8,4);
    expect(motion.getY(1)).toBe(motion.getY(2));
    counters.update(world,106.6);
    expect([motion.getX(2),motion.getY(2)]).toEqual([0,0]);
  } finally { vi.unstubAllGlobals(); }
});

it('rejects a monitor without a physical support',()=>{
  const geometry=checkinGeometry(source,true);
  expect(hardwareCheck(geometry,'departures').severity).toBe('pass');
  const p=geometry.getAttribute('position');
  for (let i=geometry.userData.catalogVertices; i<p.count;i++) {
    // Move the outer corners of the entire housing. Leave its two posts in place.
    if (p.getY(i)>1.90 && Math.abs(p.getX(i)+.29)>.5) p.setZ(i,p.getZ(i)-.4);
  }
  expect(hardwareCheck(geometry,'departures').severity).toBe('fail');
});

it('keeps all six cases supported throughout the feed and detects raised steel',()=>{
  const equipment=checkinGeometry(source,true);
  expect(caseChecks(models,source,equipment).filter(f=>f.severity!=='pass')).toEqual([]);
  equipment.translate(0,.017,0);
  expect(caseChecks(models,source,equipment)[0].severity).toBe('fail');
},20000);

it('distinguishes a guard in the bag path from an unsupported bag',()=>{
  const g=checkinGeometry(source,true), p=g.getAttribute('position');
  // Shift only the outer rubbing strip, leaving the case support intact.
  for (let i=g.userData.catalogVertices; i<p.count;i++) {
    if (p.getX(i)>.938 && p.getY(i)>.43 && p.getY(i)<.45 && p.getZ(i)>0)
      p.setX(i,p.getX(i)-.32);
  }
  const checks=caseChecks(models,source,g);
  expect(checks.filter(c=>c.severity==='fail').map(c=>c.check)).toEqual(['Clearance from new hardware']);
},20000);

it('shares a junction post and never shrinks a base to fit a short return',()=>{
  const floor=FLOOR.arrivals;
  const {posts,links}=fitQueue([{floor,pts:[0,0,6,0]},{floor,pts:[1.2,0,1.2,1.2]}],()=>7.2);
  const joint=posts.find(p=>p.x===1.2&&p.y===0)!;
  expect(links.filter(t=>t.a===joint||t.b===joint)).toHaveLength(3);
  const group=queueMesh(models.get(STANCHIONS)!.geometry,posts,links,true);
  expect(queueChecks(group,'test').filter(f=>f.severity!=='pass')).toEqual([]);
  const mesh=group.getObjectByName('counter-posts') as T.InstancedMesh;
  const m=new T.Matrix4();
  mesh.getMatrixAt(1,m);
  mesh.setMatrixAt(1,m.scale(new T.Vector3(.24,1,1)));
  expect(queueChecks(group,'test')[0].severity).toBe('fail');
  mesh.setMatrixAt(1,new T.Matrix4().makeTranslation(300,7.2,300));
  expect(queueChecks(group,'test').at(-1)!.severity).toBe('fail');
});
