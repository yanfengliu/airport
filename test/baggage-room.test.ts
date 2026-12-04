import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { loadModelsFromDisk } from './helpers/models.ts';
import { BaggageClaim } from '../src/sim/terminal/baggage-claim.ts';
import type { Terminals } from '../src/sim/terminal/terminals.ts';
import { BaggageRoomScene, ROOM_MODELS, type RoomCase } from '../src/render/baggage-room-scene.ts';
import { createBaggageRoom, drawRoom, roomFeed, roomViewport } from '../src/render/baggage-room.ts';
import { CASE_GRIP, bendAtHip, caseColour } from '../src/render/dynamic/claim-case.ts';
import { claimPalm } from '../src/render/models/claim-motion.ts';

const models=loadModelsFromDisk(ROOM_MODELS);
const carousels=[0,1].map(i=>({x:0,y:0,heading:0,width:6,length:20,place:i,floor:0,level:0.6}));
const counts=()=>({arrived:0,delivered:0,collected:0,lost:0, swept: 0});
const cases:RoomCase[]=[{id:37,fedAt:102},{id:42,fedAt:106}];
const r=(left:number,top:number,width:number,height:number)=>({left,top,width,height,right:left+width,bottom:top+height}) as DOMRectReadOnly;

describe('the cart-to-reclaim illustrative replay',()=>{
  it('reads the actual receipt and ID from one public belt, including its real slot spacing and excluding unfed cases',()=>{
    const totals=counts(), claim=new BaggageClaim(carousels,totals);
    const terminals={fittings:{carousels},plan:{places:[{name:'West hall'},{name:'East hall'}]},carouselCases:claim.cases.bind(claim)} as unknown as Terminals;
    claim.register(11,1,1,0,5,false);
    claim.register(42,2,1,1,100,false); claim.register(49,3,1,1,100,false);
    claim.register(60,4,1,1,500,false); claim.register(66,5,1,0,100,true);
    expect(roomFeed({time:100,terminals}).cases).toEqual([]);
    claim.advance(110,()=>false);
    const expected=claim.cases(1,110).sort((a,b)=>a.fedAt-b.fedAt).map(({id,fedAt})=>({id,fedAt}));
    expect(roomFeed({time:110,terminals})).toEqual({label:'East hall',cases:expected});
    expect(expected.map(c=>c.id)).toEqual([42,49]);
    expect(expected[1].fedAt).toBeGreaterThan(expected[0].fedAt);
    expect(totals).toEqual({arrived:5,delivered:3,collected:0,lost:0, swept: 0});
  });

  it('keeps the real model’s handle attached to its rendered palm throughout both transfers, and advances the preceding case',()=>{
    const room=new BaggageRoomScene(models);
    for(let i=0;i<cases.length;i++) {
      const base=5*i;
      room.update(cases,base);
      const cart=room.bags[i].matrix.clone(), expectedTint=caseColour(cases[i].id,new THREE.Color());
      expect(room.bags[i].userData.caseId).toBe(cases[i].id);
      expect((room.bags[i].material as THREE.MeshLambertMaterial).color.equals(expectedTint)).toBe(true);
      for(let n=0;n<=68;n++) {
        const t=base+.8+1e-8+n*.04; // sample just inside contact on each cycle
        const state=room.update(cases,t);
        expect(state).toMatchObject({index:i,phase:'hand'});
        const body=new THREE.Matrix4(); room.worker.mesh.getMatrixAt(0,body);
        const palm=claimPalm(room.worker.model,room.worker.look.getX(0),0,new THREE.Vector3());
        bendAtHip(palm,room.worker.ankle.getX(0),0).applyMatrix4(body);
        const handle=CASE_GRIP.clone().applyMatrix4(room.bags[i].matrix);
        expect(handle.distanceTo(palm)).toBeLessThan(1e-6);
        if(n===0) expect(handle.distanceTo(CASE_GRIP.clone().applyMatrix4(cart))).toBeLessThan(1e-6);
      }
      room.update(cases,base+3.55-1e-5);
      const before=CASE_GRIP.clone().applyMatrix4(room.bags[i].matrix);
      room.update(cases,base+3.55);
      expect(before.distanceTo(CASE_GRIP.clone().applyMatrix4(room.bags[i].matrix))).toBeLessThan(1e-5);
    }
    room.update(cases,5); const previous=room.bags[0].matrix.elements[12], next=room.bags[1].matrix.clone();
    room.update(cases,5.5);
    expect(room.bags[0].matrix.elements[12]-previous).toBeCloseTo(.195);
    expect(room.bags[1].matrix.equals(next)).toBe(true);
    room.update([],0);
    expect(room.worker.mesh.count).toBe(0); expect(room.bags.every(b=>!b.visible)).toBe(true);
  });

  it('rests each case on the actual registered cart floor and intake plates at pickup and after release',()=>{
    const room=new BaggageRoomScene(models), ray=new THREE.Raycaster(), down=new THREE.Vector3(0,-1,0);
    for(let i=0;i<2;i++) for(const age of [0,3.55,4.2]) {
      room.update(cases,i*5+age); room.scene.updateMatrixWorld(true);
      const surface=room.scene.getObjectByName(age===0?'room-cart':'room-intake')!;
      const mesh=room.bags[i], p=mesh.geometry.getAttribute('position');
      let nearest=Infinity;
      const point=new THREE.Vector3(), origin=new THREE.Vector3();
      for(let v=0;v<p.count;v++) {
        point.fromBufferAttribute(p,v).applyMatrix4(mesh.matrixWorld);
        // The cart canopy is overhead; cast down from within the open cart.
        ray.set(origin.set(point.x,1.55,point.z),down);
        const hit=ray.intersectObject(surface,false)[0];
        expect(hit).toBeDefined();
        nearest=Math.min(nearest,point.y-hit.point.y);
      }
      expect(nearest).toBeGreaterThan(-.002);
      expect(nearest).toBeLessThan(.015);
    }
  });

  it('does no DOM, model setup or ledger work while closed, including an untouched simulation',()=>{
    const source=vi.fn(()=>{throw Error('should not consult ledger');});
    const room=createBaggageRoom(new Map(),{} as THREE.WebGLRenderer,source);
    room.draw(10); room.close(); room.draw(20);
    expect(room.isOpen).toBe(false); expect(source).not.toHaveBeenCalled();
  });

  it('bounds the inset to the existing canvas and restores the main renderer even if an inset frame fails',()=>{
    const size=new THREE.Vector2(800,500), rect=new THREE.Vector4();
    expect(roomViewport(r(20,40,400,250),r(15,50,125,80),size,rect)).toBe(true);
    expect(rect.toArray()).toEqual([0,320,240,160]);
    expect(roomViewport(r(0,0,400,200),r(500,0,30,20),size,rect)).toBe(false);
    const viewport=new THREE.Vector4(1,2,800,500), scissor=new THREE.Vector4(7,6,99,88), color=new THREE.Color(0x304050);
    let clipped=false, alpha=.55;
    const graphics={
      toneMappingExposure:.37,
      getViewport:(v:THREE.Vector4)=>v.copy(viewport),getScissor:(v:THREE.Vector4)=>v.copy(scissor),
      getScissorTest:()=>clipped,getClearAlpha:()=>alpha,getClearColor:(c:THREE.Color)=>c.copy(color),
      setViewport:(v:THREE.Vector4)=>viewport.copy(v),setScissor:(v:THREE.Vector4)=>scissor.copy(v),
      setScissorTest:(c:boolean)=>{clipped=c;},setClearColor:(c:THREE.Color,a:number)=>{color.copy(c);alpha=a;},
      render:()=>{expect(clipped).toBe(true);expect(viewport.equals(rect)).toBe(true);color.setHex(0xff0000);alpha=1;throw Error('frame');},
    };
    expect(()=>drawRoom(graphics as unknown as THREE.WebGLRenderer,new BaggageRoomScene(models),rect)).toThrow('frame');
    expect(viewport.toArray()).toEqual([1,2,800,500]); expect(scissor.toArray()).toEqual([7,6,99,88]);
    expect(color.getHex()).toBe(0x304050); expect(alpha).toBe(.55); expect(clipped).toBe(false);
    expect(graphics.toneMappingExposure).toBe(.37);
  });
});
