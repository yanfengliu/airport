// One additive pass for every runway lens. The view selects the face and beam
// of each lamp, including the PAPI glide path. No CPU loop over the field per frame.
import * as THREE from 'three';
import type { Airfield, Land } from '../shared/layout.ts';
import { addRunwayMounts } from './runway-light-mounts.ts';
import { runwayLighting, type RunwayLamp, type SlopeUnit } from './runway-lights.ts';

const vertexShader = /* glsl */ `
  attribute vec4 axis;     // east, -north, circuit, PAPI crossover in radians
  attribute vec4 optics;   // lens size, intensity, brightness off-axis, pulse index
  attribute float spread;  // angular footprint of scattered light on the sensor
  attribute vec3 toward;
  attribute vec3 away;
  uniform float uOpen[CIRCUITS];
  uniform float uPulse[PULSES];
  uniform float uNight;
  uniform float uScale;
  uniform float uFog;
  varying vec3 vEnergy;
  varying float vCore;
  void main() {
    vec4 mv = modelViewMatrix * vec4(position, 1.);
    gl_Position = projectionMatrix * mv;
    vec3 ray = cameraPosition - position;
    float range = max(1., length(ray));
    float ahead = dot(axis.xy, ray.xz);
    float axial = abs(ahead) / max(.001, length(ray.xz));
    vec3 colour = ahead > 0. ? toward : away;
    float split = axis.w;
    float pulse = uPulse[int(optics.w)];
    float gain = uOpen[int(axis.z)] * pulse;
    float elevation = atan(ray.y, max(.001, abs(ahead)));
    if (split > 0.) {
      // The baffles crop the fan on either side. The red/white transition is
      // about two arcminutes wide, well inside the spacing between adjacent units.
      float white = smoothstep(split - .00029, split + .00029, elevation);
      colour = mix(vec3(1.,.018,.006), vec3(1.,.945,.83), white);
      gain *= step(.01, ahead) * smoothstep(.966, .985, axial) *
        (1. - smoothstep(.14,.19,elevation));
    } else {
      // The main lobe is pitched up the approach. The weaker spill keeps
      // illuminated edges legible above the field without showing a false face.
      float lift = optics.w > 0. ? .14 : .055;
      float dz = (ray.y / range - lift);
      float lobe = exp(-12. * (1. - axial) - 16. * dz * dz);
      gain *= mix(optics.z, 1., lobe) * smoothstep(.0,.12,axial);
      gain *= mix(optics.w > 0. ? .37 : .055, 1., uNight);
    }
    gain *= exp(-uFog * uFog * range * range);
    float size = optics.x * uScale / max(1., -mv.z);
    // Keep a small reconstruction footprint when sub-pixel. Unresolved sources
    // lose energy with distance, and near sources resolve to their actual glass.
    // A high-intensity bar can illuminate the same patch of glass as its
    // neighbours. Preserve its scattering lobe when the gallery reduces a frame.
    float halo = spread * mix(.63, 1., uNight) * clamp(sqrt(uScale / 1875.), .76, 1.75);
    gl_PointSize = min(108., sqrt(halo * halo + 16. * size * size));
    vCore = clamp(size / gl_PointSize, min(.18, .138 + .65 / spread),.84);
    gain *= min(1., pow(size / .29, .62));
    vEnergy = colour * optics.y * gain;
    if (gain < .001 || dot(colour,colour) == 0.) gl_Position = vec4(2.,2.,2.,1.);
    // A small bias toward the eye keeps the glass in front of its own hood.
    // Shift depth only. A nearer body still hides the lamp.
    else {
      float offset = min(.02, optics.x * .46 / range);
      vec4 front = projectionMatrix * vec4(mv.xyz * (1. - offset), 1.);
      gl_Position.z = front.z * gl_Position.w / front.w;
    }
  }
`;

const fragmentShader = /* glsl */ `
  varying vec3 vEnergy;
  varying float vCore;
  void main() {
    vec2 q = gl_PointCoord * 2. - 1.;
    float r2 = dot(q,q);
    if (r2 > 1.) discard;
    float hot = 1. - smoothstep(vCore * .45, vCore * 1.36, sqrt(r2));
    float halo = (.28 * exp(-9. * r2) + .053 * exp(-2.6 * r2)) * (1. - r2);
    gl_FragColor = vec4(vEnergy * (hot + halo), 1.);
  }
`;

const filters: Record<RunwayLamp['front'], number[]> = {
  white: [1, .925, .8], red: [1, .02, .008], green: [.024, 1, .32], yellow: [1, .61, .039],
  xenon: [.77, .92, 1], off: [0, 0, 0],
};

// Lens diameter in metres, relative intensity, spill outside the main beam and
// apparent full optical footprint on a 42° vertical 1440p camera.
const lens: Record<RunwayLamp['kind'], number[]> = {
  edge: [.15, 1.55, .60, 16], centre: [.096, 1.22, .39, 12], threshold: [.14, 1.46, .42, 22],
  end: [.14, 1.52, .42, 18], approach: [.2, 1.65, .32, 23], side: [.2, 1.66, .32, 21],
  touchdown: [.115, 1.27, .35, 14], papi: [.20, 1.42, 0, 22], reil: [.22, 4.6, .22, 30], sequence: [.23, 5.2, .23, 35],
};

/** Flash response includes a short visible tail. No wall-clock time, accumulation
 * or stateful timers, so a paused or replayed approach gives the same exposure. */
export function flashIntensity(seconds: number, phase: number): number {
  // Compensate for subtracting a tiny phase from a time near the end of the day.
  const elapsed = (seconds % .5) * 2 - phase + 1e-10;
  const age = elapsed - Math.floor(elapsed);
  return age < .15 ? Math.exp(-age * 31) : 0;
}

export class RunwayLightLayer {
  readonly group = new THREE.Group();
  private readonly circuits: string[];
  private readonly open: Float32Array;
  private readonly phases: number[] = [-1];
  private readonly pulses: Float32Array;
  private readonly material: THREE.ShaderMaterial;

  constructor(airfield: Airfield, land: Land, slopes: readonly SlopeUnit[]) {
    const layout = runwayLighting(airfield, land, slopes);
    this.group.name = 'runway-lighting';
    addRunwayMounts(this.group, layout, land.piers);
    this.circuits = airfield.runways.map(r => r.id);
    this.open = new Float32Array(Math.max(1, this.circuits.length)).fill(1);
    const position: number[] = [], axis: number[] = [], optics: number[] = [], toward: number[] = [], away: number[] = [], spread: number[] = [];
    for (const l of layout.lamps) {
      let pulse = this.phases.indexOf(l.flash);
      if (pulse < 0) pulse = this.phases.push(l.flash) - 1;
      position.push(l.x, l.h, -l.y);
      axis.push(Math.cos(l.aim), -Math.sin(l.aim), this.circuits.indexOf(l.runway), l.split);
      const [diameter, intensity, spill, footprint] = lens[l.kind];
      optics.push(diameter, intensity, spill, pulse);
      spread.push(footprint);
      toward.push(...filters[l.front]);
      away.push(...filters[l.back]);
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
    geometry.setAttribute('axis', new THREE.Float32BufferAttribute(axis, 4));
    geometry.setAttribute('optics', new THREE.Float32BufferAttribute(optics, 4));
    geometry.setAttribute('spread', new THREE.Float32BufferAttribute(spread, 1));
    geometry.setAttribute('toward', new THREE.Float32BufferAttribute(toward, 3));
    geometry.setAttribute('away', new THREE.Float32BufferAttribute(away, 3));
    this.pulses = new Float32Array(this.phases.length);
    this.pulses[0] = 1;
    this.material = new THREE.ShaderMaterial({
      vertexShader, fragmentShader,
      defines: { CIRCUITS: this.open.length, PULSES: this.pulses.length },
      uniforms: {
        uOpen: { value: this.open }, uPulse: { value: this.pulses }, uNight: { value: 0 },
        uScale: { value: 800 }, uFog: { value: .00004 },
      },
      blending: THREE.AdditiveBlending, depthWrite: false, depthTest: true, transparent: true,
    });
    const lights = new THREE.Points(geometry, this.material);
    lights.name = 'runway-lenses';
    lights.renderOrder = 20;
    this.group.add(lights);
  }

  begin(closed?: ReadonlySet<string>): void {
    for (let i = 0; i < this.circuits.length; i++) this.open[i] = closed?.has(this.circuits[i]) ? 0 : 1;
  }

  end(seconds: number, night: number, scale: number, fog: number): void {
    for (let i = 1; i < this.phases.length; i++) this.pulses[i] = flashIntensity(seconds, this.phases[i]);
    const u = this.material.uniforms;
    u.uNight.value = Math.min(1, night * 2);
    u.uScale.value = scale;
    u.uFog.value = fog;
  }
}
