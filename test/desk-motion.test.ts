import { InstancedMesh, MeshLambertMaterial, type InstancedBufferAttribute } from 'three';
import { expect, it, vi } from 'vitest';
import { deskWork } from '../src/render/models/desk-motion.ts';
import { withClaimMotions } from '../src/render/models/claim-motion.ts';
import { travellerFace } from '../src/render/models/traveller-face.ts';
import { checkinCounters, checkinGeometry } from '../src/render/static/checkin-desk.ts';
import type { Terminals } from '../src/sim/terminal/terminals.ts';
import { judgeDesk, sampleDesk } from '../tools/visual/desk-critic.ts';
import { loadModelsFromDisk } from './helpers/models.ts';
import { standInCanvases } from './helpers/canvas.ts';

const desk='check-in-desk-run-b96c12', agent='gate-check-in-agent';
const models=loadModelsFromDisk([agent,desk]);
const catalog=models.get(desk)!.geometry;
const turn = { serving:132, arrived:true, arrivedAt:.5, until:13.5 };

it('presses the key only after the right person actually reaches the desk', () => {
  const call={ ...turn, arrived:false };
  const steps = (rate:number) => Array.from({length:15*rate},(_,k) => {
    const time=k/rate;
    const stroke=deskWork(turn, time), rest=deskWork(call,time);
    expect(rest.active + rest.left.travel + rest.right.travel).toBe(0);
    if (time<turn.arrivedAt || time>=turn.until) expect(stroke.active).toBe(0);
    return stroke;
  });
  const a=steps(30), b=steps(60), c=steps(120);
  expect(a).toEqual(b.filter((_,i)=>i%2===0));
  expect(a).toEqual(c.filter((_,i)=>i%4===0));
  expect(a.some(x=>x.left.travel>0)).toBe(true);
  expect(a.some(x=>x.right.travel>0)).toBe(true);
  expect(a.some(x=>x.glance>.95)).toBe(true);
});

it('matches the GPU instance key to the service clock, pauses and releases after the transaction', () => {
  const server={...turn, x:-.5, y:-1.705, open:true, attended:true};
  const world = {
    queues:new Map([[0,{ servers:[server] }]]),
    fittings:{ items:[{ kind:'desk', floor:0, x:0,y:0, heading:0 }] },
    plan:{ places:[{id:0,kind:'checkin',floor:0,heading:Math.PI/2}], recheck:[{id:0}], heightAt:()=>0 },
    recentCheckinCases:()=>[], checkinLoad:()=>undefined,
  } as unknown as Terminals;
  standInCanvases();
  try {
    const controls=checkinCounters(world,true,catalog)!;
    const desks=new InstancedMesh(catalog,new MeshLambertMaterial(),1);
    controls.fit(desks,world.fittings.items);
    const press=desks.geometry.getAttribute('deskKeys') as InstancedBufferAttribute;
    let moved=0;
    for (let k=0;k<15*60;k++) {
      const t=k/60;
      controls.update(world,t);
      const version=press.version;
      controls.update(world,t);
      expect(press.version).toBe(version);
      const {left,right}=deskWork(server,t);
      expect(press.getX(0)).toBe(left.travel?left.key:0);
      expect(press.getY(0)).toBeCloseTo(left.travel,7);
      expect(press.getZ(0)).toBe(right.travel?right.key:0);
      expect(press.getW(0)).toBeCloseTo(right.travel,7);
      if(press.getY(0)||press.getW(0)) moved++;
    }
    expect(moved).toBeGreaterThan(60);
    expect(Array.from(press.array)).toEqual([0,0,0,0]);
  } finally { vi.unstubAllGlobals(); }
});

it('measures a sleeve behind the raised keys and catches a lowered keyboard or a dislocated wrist', () => {
  const actor=travellerFace(withClaimMotions(models.get(agent)!));
  const hardware=checkinGeometry(catalog,false);
  const ok=sampleDesk(actor,hardware,.94);
  expect(judgeDesk(agent,ok).map(f=>f.severity)).toEqual(['pass','pass','pass','pass']);
  expect(judgeDesk(agent,{...ok,kneeMax:31.7})[3].severity).toBe('fail');
  const displaced=hardware.translate(0,-.01,0);
  expect(judgeDesk(agent,sampleDesk(actor,displaced,.94))[0].severity).toBe('fail');
  expect(judgeDesk(agent,{...ok,stretch:.021})[2].severity).toBe('fail');
  expect(judgeDesk(agent,{...ok,clearance:-.001})[1].severity).toBe('fail');
});
