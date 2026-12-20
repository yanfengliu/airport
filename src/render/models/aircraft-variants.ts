// Family-specific parts on the two fitted airliners. Work in the source mesh's metres
// (+X port, +Y up, +Z forward), before fitting to span, height and length. Keep the
// measured door, wheel, cabin and wing-root stations used by the simulation.
import * as THREE from 'three';
import { cabinOf } from '../../shared/cabin.ts';
import type { AircraftType } from '../../sim/fleet.ts';
import type { AircraftGeometry } from './aircraft.ts';
import type { Model } from './library.ts';

interface Tip {
  /** Outboard reach, rise, sweep and final chord of the blade, metres. */
  reach: number;
  rise: number;
  sweep: number;
  chord: number;
  lower?: number;
}

interface Profile {
  blade?: Tip;
  /** Lift of the outer panel and fore/aft shift of the fin's leading edge. */
  flex: number;
  fin: number;
  nose: number;
  /** Relative fan diameter and cowl length. */
  fan: number;
  cowl: number;
  belly: 'stripe' | 'silver' | 'colour';
  /** Direction of the diagonal fin band and colour of its narrow edge. */
  slope: number;
  trim: number;
}

const profiles: Record<string, Profile> = {
  E75L: { blade: { reach: 1.4, rise: 1.12, sweep: 1.36, chord: 0.5 },
    flex: -0.2, fin: 0.83, nose: -0.18, fan: 0.88, cowl: 0.83, belly: 'silver', slope: 0.65, trim: 0x6bcee0 },
  BCS3: { blade: { reach: 0.92, rise: 1.73, sweep: 1.43, chord: 0.31 },
    flex: 0.48, fin: -0.48, nose: 0.09, fan: 1, cowl: 1.1, belly: 'colour', slope: -0.62, trim: 0xf6b54c },
  A320: { blade: { reach: 0.3, rise: 0.65, sweep: 0.85, chord: 0.33, lower: 0.56 },
    flex: 0, fin: 0.36, nose: 0.32, fan: 0.96, cowl: 0.91, belly: 'stripe', slope: 0.25, trim: 0xf36f4b },
  A21N: { blade: { reach: 0.78, rise: 2.32, sweep: 1.71, chord: 0.42 },
    flex: 0.16, fin: 0.36, nose: 0.32, fan: 1, cowl: 1.08, belly: 'silver', slope: -0.85, trim: 0x62c7d1 },
  B738: { blade: { reach: 0.62, rise: 2.45, sweep: 1.06, chord: 0.65 },
    flex: 0.06, fin: 0, nose: -0.22, fan: 0.91, cowl: 0.91, belly: 'colour', slope: 0.85, trim: 0xf7bb4e },
  B39M: { blade: { reach: 1.19, rise: 2.12, sweep: 1.65, chord: 0.43, lower: 1.27 },
    flex: 0.23, fin: 0, nose: -0.22, fan: 1, cowl: 1.08, belly: 'stripe', slope: -0.42, trim: 0x69c6ee },
  B752: { blade: { reach: 0.65, rise: 2.85, sweep: 1.38, chord: 0.7 },
    flex: -0.08, fin: 1.15, nose: 0.05, fan: 1, cowl: 0.84, belly: 'silver', slope: 0.05, trim: 0xfb8c66 },
  B789: { flex: 2.15, fin: -0.65, nose: -0.36, fan: 0.93, cowl: 1.09, belly: 'colour', slope: 0.62, trim: 0x72d0ec },
  A359: { blade: { reach: 1.38, rise: 1.98, sweep: 1.11, chord: 0.29 },
    flex: 1.1, fin: 1.06, nose: 0.34, fan: 0.96, cowl: 1.06, belly: 'silver', slope: -0.52, trim: 0xf6bb44 },
  B77W: { flex: 0, fin: 0.25, nose: 0.12, fan: 1, cowl: 0.92, belly: 'stripe', slope: -0.15, trim: 0x9bc1ef },
};

/** Build once per type. All derived parts share the original instance buffer,
 * including through door, cargo and cabin cuts. Never edit the library mesh. */
export function fittedJet(model: Model, type: AircraftType, fit: { mid: number; across: number; along: number; up: number },
  lights: AircraftGeometry['lights']): THREE.BufferGeometry {
  const source = model.geometry;
  const profile = profiles[type.id];
  const toBody = new THREE.Matrix4().makeRotationY(Math.PI / 2)
    .multiply(new THREE.Matrix4().makeScale(fit.across, fit.up, fit.along))
    .multiply(new THREE.Matrix4().makeTranslation(0, 0, -fit.mid));
  if (!profile) return source.clone().applyMatrix4(toBody);

  const wide = type.body === 'wide';
  const paint = wide ? 4 : 1;
  const { position, color, slot } = source.attributes;
  const vertices: number[] = [], colours: number[] = [], slots: number[] = [], indices: number[] = [];
  const mapping = new Int32Array(position.count);
  const silver = new THREE.Color(0xb9c7d2), white = new THREE.Color(0xeef2f6), trim = new THREE.Color(profile.trim);
  const add = (x: number, y: number, z: number, s: number, c: THREE.Color) => {
    vertices.push(x, y, z);
    colours.push(c.r, c.g, c.b);
    return slots.push(s) - 1;
  };
  const end = wide ? 30 : 17.89;
  const joint = end - (profile.blade?.reach ?? 0);
  const panel = wide ? 13.5 : 8;
  const wingEnd = wide ? 30 : 17.62;
  const offset = (wingEnd - joint) * (wide ? 0.72 : 0.29);
  // Keep the glazed recess closest to each row, and fit a body-coloured
  // plug in the remaining openings. The sidewall already has the reveals.
  const paneAt = (z: number) => Math.round((z + 9.72) / 0.53);
  const panes = new Set(cabinOf(type).decks[0].seats.map(seat => paneAt(seat.x / fit.along + fit.mid)));
  const skin = new THREE.Color().fromBufferAttribute(color, Array.from(slot.array).indexOf(0));
  const shade = new THREE.Color();
  const fins = new Set<number>();
  for (let i = 0; i < position.count; i++) {
    let x = position.getX(i), y = position.getY(i), z = position.getZ(i), s = slot.getX(i);
    const out = Math.abs(x), side = Math.sign(x);
    shade.fromBufferAttribute(color, i);
    if (!wide && s === 4 && z < 12 && !panes.has(paneAt(z))) {
      s = 0;
      shade.copy(skin);
    }
    if ((type.id === 'A359' || type.id === 'BCS3') && s === 3 && z > (wide ? 27 : 15)) {
      // Dark surround to the cockpit glazing.
      shade.setHex(0x182330);
      y += (y - (wide ? 6.24 : 4.25)) * 0.24;
    }
    // Replace the straight, generic winglet. Compress the outer panel to
    // leave room for each curved tip without exceeding the registered span.
    if (!wide && s === paint && out > 17) {
      mapping[i] = -1;
      continue;
    }
    if (out > panel) {
      const t = Math.min(1, (out - panel) / (wingEnd - panel));
      x = side * (panel + t * (joint - panel));
      y += profile.flex * t * t;
      z += offset * t;
      if (type.id === 'B789') z -= 0.39 * t * (1 - t);
    }
    // The spinner, fan, intake ring and core stay concentric. The cowl
    // length changes about its lip. Keep the pylons at the wing stations.
    const motor = wide
      ? out > 7.9 && out < 11.7 && z > 2 && [3, 4, 5, 10, 14, 15].includes(s)
      : out > 4.7 && out < 6.9 && z > 0.8 && ([1, 3, 13, 15, 16, 17].includes(s) || s === 11 && z > 6);
    if (motor) {
      const hub = wide ? 2.65 : 1.62, axis = wide ? 9.8 : 5.8;
      const lip = wide ? 9.95 : 6.31, seam = wide ? 5.55 : 3.2;
      x = side * (axis + (out - axis) * profile.fan);
      y = hub + (y - hub) * profile.fan;
      if (type.id === 'B738' && y < 1.1) y = 1.1 + (y - 1.1) * 0.64;
      z += (lip - Math.max(z, seam)) * (1 - profile.cowl);
      if (s === paint && Math.abs(position.getZ(i) - seam) < 0.02 && (type.id === 'B789' || type.id === 'B39M')) {
        const angle = Math.atan2(y - hub, out - axis);
        z -= (wide ? 0.42 : 0.26) * (1 + Math.cos(7 * angle)) / 2;
      }
    } else if (out < (wide ? 3.35 : 2.1)) {
      const nose = wide ? 32 : 18.82;
      const t = Math.max(0, (z - nose) / (wide ? 5.4 : 4.5) + 1);
      y += profile.nose * t * t;
      const finRoot = wide ? 8.2 : 5.3;
      if (wide ? (s === paint || s === 18) && z < -18 : s === paint && z < -7 && y >= 5.28) {
        const rise = Math.max(0, y - finRoot) / ((wide ? 18 : 11.95) - finRoot);
        z += profile.fin * rise * THREE.MathUtils.smoothstep(z, wide ? -31.8 : -17.3, wide ? -28.4 : -14.7);
        fins.add(i);
      } else if ((wide ? s === 2 || s === 8 : s === 2 || s === 5) && y < (wide ? 5 : 3.7)) {
        if (profile.belly === 'colour') s = paint;
        else if (profile.belly === 'silver') shade.copy(silver);
      } else if (!wide && s === paint && profile.belly === 'silver') {
        s = 0;
        shade.copy(white);
      }
    }
    mapping[i] = add(x, y, z, s, shade);
  }

  // Cut two bands into the fin triangles themselves. The paint shares the
  // skin, so no hovering decal or z-fighting when viewed from far away.
  const band = (p: THREE.Vector3) => {
    const h = (p.y - (wide ? 8.2 : 5.3)) / (wide ? 9.8 : 6.65);
    return h + profile.slope * (p.z + (wide ? 25 + h * 5 : 13.35 + h * 2.7)) / (wide ? 10 : 6.7);
  };
  const paintFin = (face: THREE.Vector3[]) => {
    for (const [edge, colour] of [[0.42, null], [0.49, trim], [0.54, null], [0.68, white], [Infinity, null]] as const) {
      const below: THREE.Vector3[] = [], above: THREE.Vector3[] = [];
      for (let i = 0; i < face.length; i++) {
        const a = face[i], b = face[(i + 1) % face.length];
        const da = band(a) - edge, db = band(b) - edge;
        if (da <= 0) below.push(a);
        if (da >= 0) above.push(a);
        if (da * db < 0) {
          const hit = a.clone().lerp(b, da / (da - db));
          below.push(hit);
          above.push(hit);
        }
      }
      const polygon = below.map(v => add(v.x, v.y, v.z, colour ? 0 : paint, colour ?? white));
      for (let i = 2; i < polygon.length; i++) indices.push(polygon[0], polygon[i - 1], polygon[i]);
      if (above.length < 3) break;
      face = above;
    }
  };
  const triangles = source.index!.array;
  for (let i = 0; i < triangles.length; i += 3) {
    const a = triangles[i], b = triangles[i + 1], c = triangles[i + 2];
    if (mapping[a] < 0 || mapping[b] < 0 || mapping[c] < 0) continue;
    if (fins.has(a) && fins.has(b) && fins.has(c)) {
      paintFin([a, b, c].map(k => new THREE.Vector3().fromArray(vertices, 3 * mapping[k])));
    } else indices.push(mapping[a], mapping[b], mapping[c]);
  }

  const height = (wide ? 6.50 : 4.20) + profile.flex;
  const lead = (wide ? -10.30 : -3.3) + offset;
  const blade = profile.blade;
  for (const side of [-1, 1]) {
    const light = side === 1 ? lights.left : lights.right;
    light.set(side * joint, height, lead).applyMatrix4(toBody);
    if (!blade) continue;
    // Loft a tapered airfoil around the bend, with a separate lower
    // surface for the A320 fence and the MAX's split winglet.
    for (const rise of blade.lower ? [blade.rise, -blade.lower] : [blade.rise]) {
      const up = Math.sign(rise);
      const sweep = up < 0 ? blade.sweep * 0.65 : blade.sweep;
      const reach = up < 0 ? blade.reach * 0.87 : blade.reach;
      const at = (t: number, bright: boolean) => {
        const x = joint - 0.045 + (reach + 0.045 - 0.0108) * (2 * t - t * t);
        const y = height + rise * t * (t + 1) / 2;
        const z = lead + 0.015 - sweep * t;
        const chord = THREE.MathUtils.lerp(wide ? 0.53 : 1.06, blade.chord, t);
        const thickness = (1 - t * 0.8) * 0.054;
        const angle = Math.atan2(Math.abs(rise) * (t + 0.5), 2 * (reach + 0.045) * (1 - t));
        const dx = Math.sin(angle) * thickness, dy = -up * Math.cos(angle) * thickness;
        const point = (r: number, back: number) =>
          add(side * (x + r * dx), y + r * dy, z - chord * back, bright ? 0 : paint, bright ? trim : white);
        return [point(0, 0), point(1, 0.32), point(0, 1), point(-1, 0.32)];
      };
      const tri = (a: number, b: number, c: number) => {
        if (up * side > 0) indices.push(a, b, c);
        else indices.push(c, b, a);
      };
      const steps = [0, 0.1, 0.24, 0.45, 0.7, 0.9, 1];
      let root = at(0, false);
      for (const t of steps.slice(1)) {
        if (t === 1) root = at(0.9, true);
        const tip = at(t, t === 1);
        for (let i = 0; i < 4; i++) {
          const j = (i + 1) % 4;
          tri(root[i], root[j], tip[j]);
          tri(root[i], tip[j], tip[i]);
        }
        root = tip;
      }
      tri(root[0], root[1], root[2]);
      tri(root[0], root[2], root[3]);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colours, 3));
  geometry.setAttribute('slot', new THREE.Uint8BufferAttribute(slots, 1));
  geometry.setIndex(indices);
  return geometry.applyMatrix4(toBody);
}
