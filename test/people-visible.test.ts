import { DirectionalLight, Frustum, Matrix4, PerspectiveCamera, Sphere } from 'three';
import { expect,it } from 'vitest';
import { PeopleLayer } from '../src/render/dynamic/people-layer.ts';
import { CHECKED_STYLES } from '../src/render/models/luggage.ts';
import { Rng } from '../src/sim/rng.ts';
import { People, ROLE } from '../src/sim/terminal/people.ts';
import { carryOnKey } from '../src/sim/terminal/inspect.ts';
import { loadModelsFromDisk } from './helpers/models.ts';

it('keeps projected people, their cases and a followed party through wide and low pans', () => {
  const models=loadModelsFromDisk(CHECKED_STYLES);
  const people=new People(256,[],()=>0);
  const before=new PeopleLayer(1500,models), after=new PeopleLayer(1500,models);
  const stage={ camera:new PerspectiveCamera(61,16/9,.05,4100),sun:new DirectionalLight() };
  const rng=new Rng(1841), { camera }=stage;
  const n=()=>rng.next();
  for (let i=0;i<248;i++) {
    const id=people.add(ROLE.passenger,0,n()*250-125,n()*250-125,1,1,i,1+i%4);
    people.px[id]+=.2-n();
    people.py[id]+=.7-n();
    people.ph[id]=people.h[id]=4*(i%3);
    people.cabinLuggage[id]=1;
  }
  const at=people.serial[19],ball=new Sphere();
  let visible=0,bags=0,skipped=0;
  for (let i=0;i<22;i++) {
    const x=n()*120-60,y=n()*120-60,alpha=n();
    camera.position.set(x+.4,n()*38+1.4,-y+5);
    camera.lookAt(x+n()*10-5,2,-y+n()*4-2);
    camera.updateMatrixWorld();
    const view=new Frustum().setFromProjectionMatrix(new Matrix4().multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse));
    before.update(people,alpha,20,x,y,i);
    after.update(people,alpha,20,x,y,i,undefined,undefined,undefined,stage,at);
    const {count,serial,member,pos}=before.drawnPeople();
    const inView=(p:Float32Array,j:number) => {
      ball.center.set(p[j],p[j+2]+.7,-p[j+1]);
      ball.radius=1.8;
      return view.intersectsSphere(ball);
    };
    skipped+=count-after.drawnPeople().count;
    for (let k=0;k<count;k++) if (inView(pos,4*k) || serial[k]===at) {
      expect(after.positionOfPerson(serial[k],member[k])).toEqual(before.positionOfPerson(serial[k],member[k]));
      visible++;
    }
    const cases=before.drawnBags();
    for (let k=0;k<cases.count;k++) if (inView(cases.pos,3*k) || cases.id[k]===carryOnKey(at,0)) {
      expect(after.positionOfBag(cases.id[k])).toEqual(before.positionOfBag(cases.id[k]));
      bags++;
    }
  }
  expect(visible).toBeGreaterThan(150);
  expect(bags).toBeGreaterThan(50);
  expect(skipped).toBeGreaterThan(3000);
});
