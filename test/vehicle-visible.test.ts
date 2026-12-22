import * as THREE from 'three';
import { expect, it } from 'vitest';
import { VehicleLayer, TRAILER, VEHICLE_MODELS } from '../src/render/dynamic/vehicle-layer.ts';
import type { Lights } from '../src/render/lights.ts';
import { VisibleSpace } from '../src/render/visible-space.ts';
import { Rng } from '../src/sim/rng.ts';
import type { Vehicle, VehicleKind } from '../src/sim/roads/traffic.ts';
import type { Pose } from '../src/sim/roads/pose.ts';
import { loadModelsFromDisk } from './helpers/models.ts';
import { enter, scene } from './helpers/small-roads.ts';

const models = loadModelsFromDisk([...Object.values(VEHICLE_MODELS).flatMap(list => list.map(m => m.id)), TRAILER.id]);

function stage() {
  const camera = new THREE.PerspectiveCamera(64, 16/9, .12, 60000);
  const sun = new THREE.DirectionalLight();
  const shadow = sun.shadow.camera;
  Object.assign(shadow, { left:-160, right:160, bottom:-160, top:160, near:10, far:9000 });
  shadow.updateProjectionMatrix();
  return { camera, sun };
}

function actual({ camera, sun }: ReturnType<typeof stage>) {
  camera.updateMatrixWorld();
  sun.updateMatrixWorld();
  sun.target.updateMatrixWorld();
  sun.shadow.updateMatrices(sun);
  const eye = new THREE.Frustum().setFromProjectionMatrix(
    new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
  return { eye, shadow:sun.shadow.getFrustum() };
}

it('keeps every camera and shadow intersection across pans, zooms and changing sun angles', () => {
  const rig = stage(), { camera, sun } = rig;
  const rng = new Rng(7813), space = new VisibleSpace(), sphere = new THREE.Sphere();
  let shadowOnly = 0, rejected = 0;
  for (let i=0; i<24; i++) {
    camera.fov = rng.range(42,64);
    camera.updateProjectionMatrix();
    camera.position.set(rng.range(-260,260),rng.range(1,260),rng.range(-260,260));
    camera.lookAt(0,0,0);
    sun.target.position.set(rng.range(-400,400),0,rng.range(-400,400));
    sun.position.set(rng.range(-1,1),rng.range(.03,.8),rng.range(-1,1)).setLength(4000).add(sun.target.position);
    // Check before Three has updated the shadow camera for the new light.
    space.begin(rig);
    const { eye, shadow } = actual(rig);
    for (let j=0; j<150; j++) {
      const c = sphere.center.set(rng.range(-650,650),rng.range(-15,80),rng.range(-650,650));
      sphere.radius = rng.range(.1,24);
      const inView = eye.intersectsSphere(sphere), casts = shadow.intersectsSphere(sphere);
      const seen = space.containsCamera(c.x,-c.z,c.y,sphere.radius);
      const retained = space.contains(c.x,-c.z,c.y,sphere.radius);
      if (inView && !seen || (inView || casts) && !retained) throw Error('Dropped a visible sphere');
      if (!seen && casts) shadowOnly++;
      if (!retained) rejected++;
    }
  }
  expect(shadowOnly).toBeGreaterThan(30);
  expect(rejected).toBeGreaterThan(1800);
});

it('skips distant lane solutions but keeps an offscreen caster, brake lamps, beam blockers and a rebuilt network', () => {
  const rig = stage(), { camera, sun } = rig;
  camera.position.set(0,16,5);
  camera.lookAt(0,0,0);
  sun.position.set(2000,3000,1000);
  const on = scene([0,100,1400].map(x => ({ pts:[[x,-20],[x,20]], back:0 })),10);
  const cars = [0,1,2].map(i => enter(on, 'car', [i]));
  for (const v of cars) { v.ps = 16; v.s = 22; }
  const layer = new VehicleLayer();
  const solved: Vehicle[] = [];
  const solve = (v: Vehicle, share: number, p: Pose) => {
    solved.push(v);
    on.poser.pose(v,share,p);
  };
  const lamps: number[] = [];
  const lights = { running:0, road:(p: THREE.Vector3) => lamps.push(p.x) } as unknown as Lights;
  const update = () => {
    solved.length = lamps.length = 0;
    layer.update(cars,solve,.5,16,lights,0,0,camera.position,rig,on.net);
  };
  update();
  expect(solved.map(v => v.link)).toEqual(cars.slice(0,2).map(v => v.link));
  const mesh = layer.group.getObjectByName('vehicles-car') as THREE.InstancedMesh;
  expect(mesh.count).toBe(2);
  cars[2].v = 0;
  update();
  expect(lamps.some(x => x>1300)).toBe(true);
  cars[2].v = cars[2].pv;
  lights.running = 1;
  update();
  expect(mesh.count).toBe(3);
  expect(lamps.length).toBeGreaterThanOrEqual(12);
  // Reuse the layer after a reset where link 2 is now in the foreground.
  const next = scene([1100,1300,0].map(x => ({ pts:[[x,-20],[x,20]], back:0 })),10);
  const v = enter(next,'car',[2]);
  v.ps = v.s = 20;
  layer.update([v], next.poser.pose.bind(next.poser), .3,16,null,0,0,camera.position,rig,next.net);
  expect(mesh.count).toBe(1);
});

/** Independent reference from the complete submitted model geometry. */
function visible(layer: VehicleLayer, views: ReturnType<typeof actual>) {
  const matrix = new THREE.Matrix4(), body = new THREE.Sphere(), colour = new THREE.Color();
  const instances: string[] = [];
  for (const m of layer.group.children) {
    if (!(m instanceof THREE.InstancedMesh)) continue;
    if (!m.geometry.boundingSphere) m.geometry.computeBoundingSphere();
    for (let i=0; i<m.count; i++) {
      m.getMatrixAt(i,matrix);
      body.copy(m.geometry.boundingSphere!).applyMatrix4(matrix);
      body.radius += 1; // Underbody shade extends a little beyond the tyres.
      if (views.eye.intersectsSphere(body) || views.shadow.intersectsSphere(body)) {
        m.getColorAt(i,colour);
        instances.push(m.name+' '+matrix.elements.join()+' '+colour.getHex());
      }
    }
  }
  return instances;
}

it('preserves visible placements, including trailers and shaded road contact, across the full interpolation interval', () => {
  const rig = stage(), { camera, sun } = rig;
  const rng = new Rng(55873);
  const kinds = Object.keys(VEHICLE_MODELS) as VehicleKind[];
  const roads = scene(Array.from({length:40}, (_,i) => {
    const y = (i-20)*72;
    return { pts:[[-1300,y,0],[-150,y+11,10],[130,y,5],[1200,y-14,0]], lanes:2, back:0 };
  }), 16);
  const layer = new VehicleLayer(models, roads.roads);
  const vehicles = Array.from({length:240}, (_,i) => {
    const v = roads.traffic.make(rng,kinds[i%kinds.length],rng.int(0xffffff),roads.link(i%40),[],16);
    v.id = i;
    v.ps = rng.range(0,2460);
    v.s = v.ps+8;
    v.lane = i%2;
    if (v.lane) { v.pslide=.15; v.slide=.45; }
    return v;
  });
  const solve = roads.poser.pose.bind(roads.poser);
  let checked = 0;
  for (let i=0; i<18; i++) {
    const x = rng.range(-900,900), y = rng.range(-900,900);
    const d = i===0 ? 3 : rng.range(10,600);
    camera.position.set(x,d,-y+d*rng.range(-1,1));
    camera.lookAt(x,5,-y);
    sun.target.position.set(x,0,-y);
    sun.position.set(rng.range(-3200,3200),rng.range(160,3900),1000).add(sun.target.position);
    const views = actual(rig);
    for (const share of [0,.32,.79,1]) {
      layer.update(vehicles,solve,share,d,null,x,y,camera.position);
      const uncut = visible(layer, views);
      layer.update(vehicles,solve,share,d,null,x,y,camera.position,rig,roads.net);
      expect(visible(layer, views)).toEqual(uncut);
      checked += uncut.length;
    }
  }
  expect(checked).toBeGreaterThan(400);
});
