import * as THREE from 'three';
import { expect, it } from 'vitest';
import { renderPopulated } from '../src/render/stage.ts';

it('skips empty batches only for the draw and shows new instances on the next frame', () => {
  const scene = new THREE.Scene();
  const camera = new THREE.Camera();
  const batch = () => new THREE.InstancedMesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial(), 1);
  const bags = batch(), people = batch(), hidden = batch(), parent = batch();
  bags.count = hidden.count = parent.count = 0;
  hidden.visible = false;
  parent.add(people);
  scene.add(bags, hidden, parent);
  const visible = () => {
    const drawn: THREE.Object3D[] = [];
    renderPopulated({ render: () => scene.traverseVisible(o => drawn.push(o)) }, scene, camera);
    return drawn;
  };
  expect(visible()).toEqual([scene, parent, people]);
  expect(bags.visible).toBe(true);
  bags.count = hidden.count = 1;
  people.count = 0;
  expect(visible()).toEqual([scene, bags, parent]);
  expect(hidden.visible).toBe(false);
  expect(() => renderPopulated({ render: () => { throw new Error('draw failed'); } }, scene, camera)).toThrow('draw failed');
  expect(people.visible).toBe(true);
});
