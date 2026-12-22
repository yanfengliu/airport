import { DirectionalLight, Matrix4, PerspectiveCamera } from 'three';
import { expect, it } from 'vitest';
import { WalkingCrowd } from '../src/render/dynamic/gait-crowd.ts';
import { PeopleLayer, TRAVELLERS } from '../src/render/dynamic/people-layer.ts';
import { staffOutfits } from '../src/render/models/foundry-wardrobe.ts';
import { CHECKED_STYLES } from '../src/render/models/luggage.ts';
import { type Fittings } from '../src/sim/terminal/fittings.ts';
import { carryOnKey } from '../src/sim/terminal/inspect.ts';
import { ACT, People, POSE, ROLE } from '../src/sim/terminal/people.ts';
import { loadModelsFromDisk } from './helpers/models.ts';

const clock = 30600.125;
const stage = { camera:new PerspectiveCamera(48,16/9,.05,5000), sun:new DirectionalLight() };
const models = loadModelsFromDisk([...TRAVELLERS.map(([id])=>id), ...Object.keys(staffOutfits), ...CHECKED_STYLES]);
const eye = (distance:number) => {
  stage.camera.position.set(0,1.2,distance);
  stage.camera.lookAt(0,1,0);
  return stage;
};

it('casts the same passenger across the hall, on a return pan and in both shoe atlases', () => {
  const people = new People(2,[],()=>0);
  const id = people.add(ROLE.passenger,0,0,0,1.2,0,524);
  people.act[id]=ACT.walk;
  people.x[id]=.6;
  people.cabinLuggage[id]=1;
  const serial=people.serial[id], layer=new PeopleLayer(4,models);
  const sample = (distance:number, detailed:boolean) => {
    layer.update(people,.25,5,0,0,clock,undefined,undefined,undefined,eye(distance));
    const actor=layer['crowdOf'](people,id,0,false,detailed) as WalkingCrowd;
    expect(actor.model.geometry.hasAttribute('portrait')).toBe(detailed);
    expect(actor.mesh.count).toBe(1);
    expect(actor.liveRows).toBeDefined();
    expect(actor.clock.value).toBe(clock);
    expect(layer.drawnPeople().count).toBe(1);
    expect(layer.drawnBags().count).toBe(1);
    const matrix = new Matrix4();
    actor.mesh.getMatrixAt(0,matrix);
    return { shape:actor.model.info.id, matrix:matrix.toArray(), outfit:actor.look.getY(0),
      body:layer.positionOfPerson(serial), bag:layer.positionOfBag(carryOnKey(serial,0))! };
  };
  const close=sample(3,true), far=sample(25,false);
  expect(sample(3,true)).toEqual(close);
  expect(far.bag).toBeTruthy();
  expect({...far,bag:null}).toEqual({...close,bag:null});
  expect(Math.hypot(far.bag.x-close.bag.x,far.bag.y-close.bag.y,far.bag.h-close.bag.h)).toBeLessThan(.015);
});

it('dresses the attendant and the seated passenger and advances the blink clock only with the simulation',()=>{
  const people=new People(2,[],()=>0), layer=new PeopleLayer(4,models);
  const id=people.add(ROLE.passenger,0,0,0,1.3,0,352), clerk=people.add(ROLE.agent,0,1,0,1,0,86);
  people.seat[id]=0;
  people.pose[id]=POSE.sitting;
  layer.fittings={ seats:new Float32Array([0,0,0]),groups:[{kind:'gate',first:0,count:1,floor:0,place:0}],carousels:[] } as unknown as Fittings;
  for (const t of [clock,clock,clock+.042]) {
    layer.update(people,.5,5,0,0,t,undefined,undefined,undefined,eye(4));
    for (const j of [id,clerk]) {
      const actor=layer['crowdOf'](people,j,0,j===id,true)!;
      expect(actor.mesh.count).toBe(1);
      expect(actor.model.geometry.hasAttribute('portrait')).toBe(true);
      expect(actor.clock.value).toBe(t);
    }
  }
});
