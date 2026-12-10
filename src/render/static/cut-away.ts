// What the Arrivals view leaves out of the static world: what lies over the terminals' arrivals
// curbs (src/shared/over-arrivals-curbs.ts), so that those walking out to a ride and the cars
// waiting for them are seen from above.
//
// The meshes are built as they always were, the triangles over the curbs marked as they are laid
// (`MeshBuilder.mark`). Each mesh with any marked has a twin that shares its vertices and draws
// all but those, in the order the mesh draws them: the Arrivals view shows the twin in place of
// the mesh, and every other view the mesh, so that what they draw does not change at all.

import * as THREE from 'three';
import type { OverArrivalsCurbs } from '../../shared/over-arrivals-curbs.ts';
import type { MeshBuilder } from '../builder.ts';

/** The name of a mesh's twin: the mesh's own, and this. */
export const CUT_AWAY = '-cut-away';

export class CutAway {
  /** What lies over the arrivals curbs, which the meshes' marks come from. */
  readonly over: OverArrivalsCurbs;
  /** Each mesh with triangles over the curbs, and its twin without them. */
  readonly twins: { whole: THREE.Mesh; cut: THREE.Mesh }[] = [];
  /** What is drawn only when what lies over the curbs is left out. */
  readonly extras: THREE.Object3D[] = [];
  private shown = false;

  constructor(over: OverArrivalsCurbs) {
    this.over = over;
  }

  /**
   * Give `mesh`, built by `builder`, a twin without its marked triangles, if it has any, in the
   * group the mesh is in or is put in; its geometry's attributes are to be as they are drawn.
   */
  twin(mesh: THREE.Mesh, builder: MeshBuilder): void {
    const index = builder.unmarkedIndex();
    if (!index) return;
    const whole = mesh.geometry;
    const geometry = new THREE.BufferGeometry();
    for (const [name, attribute] of Object.entries(whole.attributes)) geometry.setAttribute(name, attribute);
    geometry.setIndex(whole.index instanceof THREE.Uint32BufferAttribute ? new THREE.Uint32BufferAttribute(index, 1) : new THREE.Uint16BufferAttribute(index, 1));
    geometry.boundingBox = whole.boundingBox?.clone() ?? null;
    geometry.boundingSphere = whole.boundingSphere?.clone() ?? null;
    const cut = new THREE.Mesh(geometry, mesh.material);
    cut.name = mesh.name + CUT_AWAY;
    cut.renderOrder = mesh.renderOrder;
    cut.castShadow = mesh.castShadow;
    cut.receiveShadow = mesh.receiveShadow;
    cut.matrixAutoUpdate = mesh.matrixAutoUpdate;
    cut.matrix.copy(mesh.matrix);
    cut.matrixWorld.copy(mesh.matrixWorld);
    cut.visible = this.shown;
    mesh.visible = !this.shown;
    if (mesh.parent) mesh.parent.add(cut);
    else mesh.addEventListener('added', () => mesh.parent?.add(cut));
    this.twins.push({ whole: mesh, cut });
  }

  /** Draw `object` only when what lies over the arrivals curbs is left out. */
  only(object: THREE.Object3D): void {
    object.visible = this.shown;
    this.extras.push(object);
  }

  /** Leave out what lies over the arrivals curbs, as the Arrivals view does, or draw it all. */
  show(cutAway: boolean): void {
    this.shown = cutAway;
    for (const { whole, cut } of this.twins) {
      whole.visible = !cutAway;
      cut.visible = cutAway;
    }
    for (const object of this.extras) object.visible = cutAway;
  }
}
