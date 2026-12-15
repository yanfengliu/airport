import * as THREE from 'three';
import { offsetClaimRing } from '../../shared/claim-track.ts';
import { TOILET, type SeatGroup } from '../../sim/terminal/fittings.ts';
import { FLOOR } from '../../sim/terminal/plan.ts';
import type { Terminals } from '../../sim/terminal/terminals.ts';

/** The individual chairs mixed in with beam seating in boarding areas B and D. */
export function gateArmchairs(t: Terminals, g: SeatGroup): boolean {
  const area = t.plan.places[g.place].area;
  return (area === 'B' || area === 'D') && Math.floor(g.first / 8) % 4 === 0;
}

// Metres out from a plinth at which even the broad part of its shade has gone.
const REACH = 0.4;

/** One batch on the floor of the visible storey. A rounded rectangle in local metres
 * covers a plinth, a pedestal or a whole round-ended carousel. A chair's four feet
 * get a second, tighter falloff within that same patch, measured from the model. */
export function fixtureShade(t: Terminals, lv: 'up' | 'down'): THREE.Mesh | null {
  const { fittings, plan } = t;
  const here = (floor: number) => (floor === FLOOR.arrivals) === (lv === 'down');
  const positions: number[] = [], uv: number[] = [], shapes: number[] = [], legs: number[] = [], indices: number[] = [];
  function vertex(x: number, y: number, h: number, u: number, v: number): void {
    positions.push(x, h + 0.04, -y); // Clear the carpet and tiles just as the shadow under a shoe does.
    uv.push(u, v);
  }
  function quad(a: number, b: number, radius: number, alpha: number, legX = 0, legY = 0): void {
    const i = positions.length / 3 - 4;
    indices.push(i, i + 1, i + 2, i, i + 2, i + 3);
    for (let k = 0; k < 4; k++) {
      shapes.push(a, b, radius, alpha);
      legs.push(legX, legY);
    }
  }
  function base(x: number, y: number, h: number, heading: number, halfL: number, halfW: number, radius: number, alpha: number, legX = 0, legY = 0): void {
    const c = Math.cos(heading), s = Math.sin(heading);
    const a = halfL + REACH, b = halfW + REACH;
    const corner = (u: number, v: number) => vertex(x + c * u - s * v, y + s * u + c * v, h, u, v);
    corner(-a, -b); corner(a, -b); corner(a, b); corner(-a, b);
    quad(halfL - radius, halfW - radius, radius, alpha, legX, legY);
  }
  // Each bank of four seats stands on two trestles. The armchairs have feet
  // slightly forward of their centre, and are scaled down in gate seating.
  function beam(x: number, y: number, h: number, heading: number): void {
    // The front and rear pads are 223 mm forward and 258 mm aft of the origin.
    base(x - 0.0175 * Math.sin(heading), y + 0.0175 * Math.cos(heading), h, heading, 1.03, 0.13, 0.13, 0.18, 0.85, 0.24);
  }
  const seats = fittings.seats;
  for (const g of fittings.groups) {
    if (!here(g.floor) || g.kind === 'food') continue;
    const h = plan.heightAt(g.floor, seats[3 * g.first], seats[3 * g.first + 1]);
    const armchairs = g.kind === 'lounge' || gateArmchairs(t, g);
    for (let k = 0; k < g.count; k += armchairs ? 1 : 4) {
      const i = 3 * (g.first + k), x = seats[i], y = seats[i + 1], facing = seats[i + 2];
      if (armchairs) {
        const sx = g.kind === 'lounge' ? 1 : 0.78, sz = g.kind === 'lounge' ? 1 : 0.8;
        base(x + 0.045 * sz * Math.cos(facing), y + 0.045 * sz * Math.sin(facing), h, facing + Math.PI / 2,
          0.24 * sx, 0.2 * sz, 0.14, 0.2, 0.30 * sx, 0.23 * sz);
      } else if (k + 3 < g.count) {
        beam((x + seats[i + 9]) / 2, (y + seats[i + 10]) / 2, h, facing + Math.PI / 2);
      }
    }
  }
  for (const f of fittings.items) {
    if (!here(f.floor) || f.kind === 'dryer') continue; // Mounted on the wall.
    const { x, y, heading } = f;
    const h = plan.heightAt(f.floor, x, y), a = f.length / 2, b = f.width / 2;
    const c = Math.cos(heading), s = Math.sin(heading);
    if (f.kind === 'table') {
      // The café mesh includes a third chair, facing the table from the front,
      // as well as the two places at its ends. The end chairs turn in by 7°.
      base(x, y, h, heading, 0.2, 0.2, 0.2, 0.3);
      for (const side of [-1, 1]) {
        base(x + side * c * 0.59, y + side * s * 0.59, h, heading + side * 0.122, 0.14, 0.14, 0.12, 0.16, 0.178, 0.178);
      }
      base(x + s * 0.59, y - c * 0.59, h, heading, 0.14, 0.14, 0.12, 0.16, 0.178, 0.178);
    } else if (f.kind === 'waitingSeats') {
      beam(x, y, h, heading);
    } else if (f.kind === 'lowtable' || f.kind === 'plant' || f.kind === 'bin') {
      const r = f.kind === 'lowtable' ? 0.2 : f.kind === 'plant' ? 0.12 : 0.28;
      base(x, y, h, heading, r, r, r, 0.3);
    } else if (f.kind === 'stall') {
      const back = b - TOILET.off - TOILET.depth / 2;
      base(x - s * back, y + c * back, h, heading, TOILET.width / 2, TOILET.depth / 2, 0.18, 0.23);
    } else if (f.kind === 'arch' || f.kind === 'scanner') {
      // Leave the walk-through space between the two side panels clear.
      const panel = f.kind === 'arch' ? 0.225 : 0.19;
      for (const side of [-1, 1]) base(x + side * c * (a - panel), y + side * s * (a - panel), h, heading, panel, b, 0.05, 0.28);
    } else if (f.kind === 'bench') {
      base(x, y, h, heading, a - 0.1, b - 0.1, 0.08, 0.16, a - 0.05, b - 0.05);
    } else {
      const open = f.kind === 'desk' || f.kind === 'packingTable' || f.kind === 'workstation' || f.kind === 'xray' || f.kind === 'trolleys';
      const inset = f.kind === 'counter' ? 0.062 : Math.min(0.04, a / 4, b / 4);
      base(x, y, h, heading, a - inset, b - inset, Math.min(0.07, a / 2, b / 2), open ? 0.16 : 0.3);
    }
  }
  for (const belt of fittings.carousels) {
    if (!here(belt.floor)) continue;
    // The metal skirt is 5 cm behind the lip. Surveyed belts are irregular,
    // so carry the same distance to that skirt along each mitred edge.
    const inset = 0.05;
    if (belt.track) {
      const inner = offsetClaimRing(belt.track.outline, inset);
      const outer = offsetClaimRing(belt.track.outline, inset - REACH);
      for (let i = 0; i < inner.length; i += 2) {
        const j = (i + 2) % inner.length;
        vertex(inner[i], inner[i + 1], belt.level, 0, 0);
        vertex(outer[i], outer[i + 1], belt.level, REACH, 0);
        vertex(outer[j], outer[j + 1], belt.level, REACH, 0);
        vertex(inner[j], inner[j + 1], belt.level, 0, 0);
        quad(0, 0, 0, 0.36);
      }
    } else {
      const r = belt.width / 2 - inset;
      base(belt.x, belt.y, belt.level, belt.heading, belt.length / 2 - inset, r, r, 0.36);
    }
  }
  if (!indices.length) return null;
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geometry.setAttribute('shape', new THREE.Float32BufferAttribute(shapes, 4));
  geometry.setAttribute('legs', new THREE.Float32BufferAttribute(legs, 2));
  geometry.setIndex(indices);
  const material = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false,
    uniforms: { reach: { value: REACH } },
    vertexShader: `
      attribute vec4 shape;
      attribute vec2 legs;
      varying vec2 point, foot;
      varying vec4 base;
      void main() {
        point = uv;
        foot = legs;
        base = shape;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
      }`,
    fragmentShader: `
      uniform float reach;
      varying vec2 point, foot;
      varying vec4 base;
      void main() {
        vec2 p = abs(point);
        float d = length(max(p - base.xy, vec2(0.))) - base.z;
        float fade = 1. - smoothstep(0., reach, d);
        float shade = base.w * fade * fade;
        if (foot.x > 0.) shade += .28 * (1. - smoothstep(.0, .12, length(p - foot)));
        gl_FragColor = vec4(0., 0., 0., shade);
      }`,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = `interior-${lv}-fixture-shade`;
  mesh.matrixAutoUpdate = false;
  return mesh;
}
