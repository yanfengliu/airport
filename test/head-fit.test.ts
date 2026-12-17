import { DoubleSide, Mesh, MeshBasicMaterial, Raycaster, Vector3 } from 'three';
import { expect, it } from 'vitest';
import { wardrobe } from '../tools/models/foundry/wardrobe-v1.ts';
import { loadModelsFromDisk } from './helpers/models.ts';

it('seats both pads of every headset against the ears and bends the band over the crown', () => {
  const wearers = Object.keys(wardrobe).filter(id =>
    wardrobe[id][1].some(item => /Headphones|Headset|EarDefenders/.test(item)));
  expect(wearers.length).toBeGreaterThanOrEqual(3);
  const models = loadModelsFromDisk(wearers);
  for (const id of wearers) {
    const model = models.get(id)!, { bone, slot } = model.geometry.attributes;
    const mesh = new Mesh(model.geometry, new MeshBasicMaterial({ side: DoubleSide }));
    const ray = new Raycaster();
    const check = (origin: Vector3, direction: Vector3, shell: string) => {
      ray.set(origin, direction);
      const hits = ray.intersectObject(mesh).map(hit => ({
        d: hit.distance, face: hit.face!, part: model.info.parts![slot.getX(hit.face!.a)],
      }));
      const pad = hits.find(h => h.part === shell)!;
      const human = hits.filter(h => ['body', 'hair'].includes(h.part) ||
        (direction.y && h.part === 'Trim paint')).at(-1)!;
      // Sharing the head bone keeps the contact through every animated pose.
      for (const { face } of [pad, human]) {
        expect([face.a, face.b, face.c].map(i => bone.getX(i)), id).toEqual([5, 5, 5]);
      }
      expect(pad.d - human.d, id).toBeGreaterThan(-0.003);
      expect(pad.d - human.d, id).toBeLessThan(0.001);
    };
    // Probe the centre of each ear and 1 cm up and down it. The plastic
    // housing is behind the outer trim. Sample from inside the skull.
    for (const side of [-1, 1]) for (const y of [1.598, 1.608, 1.618]) {
      check(new Vector3(0, y, -0.006), new Vector3(side, 0, 0), 'Graphite chassis');
    }
    check(new Vector3(0, 1.608, -0.006), new Vector3(0, 1, 0),
      id === 'gate-check-in-agent' ? 'Machined edge' : 'Graphite chassis');
    mesh.material.dispose();
  }
});
