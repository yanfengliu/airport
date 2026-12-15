// Fit the short road trailer once, leaving the parked model on its landing gear.
// The measurements below are in the box-trailer-2743e6 mesh, facing +Z.
import * as THREE from 'three';
import { VEHICLE_LENGTH } from '../../sim/roads/traffic.ts';

export function coupledTrailer(source: THREE.BufferGeometry, lengthScale: number): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry();
  geometry.setIndex(source.index);
  for (const [name, attribute] of Object.entries(source.attributes)) {
    geometry.setAttribute(name, name === 'position' ? attribute.clone() : attribute);
  }
  const p = geometry.getAttribute('position');
  const slots = geometry.getAttribute('slot');
  // The box is shortened by its instance matrix. Undo that scale on the rigid assemblies.
  const rear = -7.065;
  const axle = rear + 1.25 / lengthScale;
  // The narrow part of the tractor's fifth wheel is centred 5.435 m behind its nose.
  const kingpin = rear + (VEHICLE_LENGTH.truck - 5.435) / lengthScale;
  for (let i = 0; i < p.count; i++) {
    const slot = slots.getX(i);
    const x = Math.abs(p.getX(i)), y = p.getY(i), z = p.getZ(i);
    if (slot >= 15 && y < 1.3 && z > -6 && z < -3) {
      // Both axles, tyres, hubs, frame and mud flaps move together. Keep the rear tread
      // inside the road contact sample, with room behind the flaps for the bumper braces.
      p.setZ(i, axle + (z + 5.1) / lengthScale);
    } else if (slot >= 15 && y < 1.3 && z > 2.9 && z < 4.3) {
      p.setZ(i, 3.6 + (z - 3.6) / lengthScale);
      // Only the pads and inner legs slide. Their tops tuck inside the upper housings
      // and the pads stop 4 cm below the fixed sleeves.
      if (slot === 32 || (slot === 15 && (y < 0.12 || Math.abs(y - 0.75) < 0.001))) {
        p.setY(i, y + 0.44);
      }
    } else if (slot === 25 && x < 0.05 && Math.abs(z - 6.1) < 0.05) {
      p.setZ(i, kingpin + (z - 6.1) / lengthScale);
    } else if (slot === 0 && z > 6.9 && x < 1.01 && y < 1.19) {
      // Clear the front lip of the fifth wheel without lifting the bearing plate.
      p.setY(i, y + 0.042);
    }
  }
  geometry.computeBoundingSphere();
  return geometry;
}
