// Buildings from Polyfork's airport kit where the map has a building of their kind whose footprint
// is near enough their shape. Pure placement math lives in src/shared/kit-buildings.ts so both
// the renderer and the garage simulation share one source of truth.

import * as THREE from 'three';
import { CIRCULAR, KIT_BUILDINGS, RECTANGULAR, footprintBox, kitBuildings, type KitPlacement } from '../../shared/kit-buildings.ts';
import { flatMaterial, propInstances, type Models } from '../models/library.ts';

export { CIRCULAR, KIT_BUILDINGS, RECTANGULAR, footprintBox, kitBuildings, type KitPlacement };

/** The kit's buildings, drawn: one draw for each model. */
export function buildKitBuildings(placements: readonly KitPlacement[], models: Models): THREE.Group {
  const group = new THREE.Group();
  group.name = 'kit-buildings';
  const material = flatMaterial();
  for (const id of new Set(placements.map((p) => p.id))) {
    const model = models.get(id);
    if (!model) continue;
    const mesh = propInstances(model, material, placements.filter((p) => p.id === id), `kit-${id}`);
    mesh.castShadow = true;
    group.add(mesh);
  }
  return group;
}
