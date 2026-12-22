// Near-field occlusion on the apron. The sun already casts a directional
// shadow. This batch only attenuates diffuse light under low equipment and
// the narrow band where a rubber tread cuts off the remaining sky.
import * as THREE from 'three';
import { uploadInstances } from '../models/library.ts';
import { ofTheGround, ORDER } from '../static/common.ts';
import type { AircraftType } from '../../sim/fleet.ts';
import type { AircraftRig } from '../models/aircraft-rig.ts';

const vertexShader = `
  #include <fog_pars_vertex>
  attribute vec2 density;
  varying vec2 shade, patchPoint;
  void main() {
    vec4 mvPosition = modelViewMatrix * instanceMatrix * vec4(position, 1.);
    #include <fog_vertex>
    // At overview distances rely on the scene shadow instead of leaving
    // flickering sub-pixel marks on the taxiway.
    float fade = 1. - smoothstep(170., 525., -mvPosition.z);
    shade = fade * density;
    patchPoint = position.xz;
    gl_Position = projectionMatrix * mvPosition;
  }`;
const fragmentShader = `
  #include <fog_pars_fragment>
  varying vec2 shade, patchPoint;
  void main() {
    vec2 q = patchPoint * patchPoint;
    float d = q.x + q.y;
    float ambient = exp2(-6.5 * d) * (1. - smoothstep(.66, 1., d));
    float rubber = exp2(-dot(q, vec2(35., 24.)));
    float amount = dot(shade, vec2(ambient, rubber));
    // Occlusion is at ground level. Light scattered by the air in front
    // of the surface is not blocked by the tread.
    #ifdef USE_FOG
      #ifdef FOG_EXP2
        amount *= exp(-fogDensity * fogDensity * vFogDepth * vFogDepth);
      #else
        amount *= 1. - smoothstep(fogNear, fogFar, vFogDepth);
      #endif
    #endif
    gl_FragColor = vec4(0., 0., 0., amount);
  }`;

export class AircraftGroundShade extends THREE.InstancedMesh<THREE.PlaneGeometry, THREE.ShaderMaterial> {
  private readonly density: THREE.InstancedBufferAttribute;
  private readonly patch = new THREE.Matrix4();

  constructor(name: string, capacity: number) {
    // Rotate onto XZ with exact zero heights, like the runway triangles.
    const geometry = new THREE.PlaneGeometry(2, 2).applyMatrix4(new THREE.Matrix4().set(
      1, 0, 0, 0, 0, 0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1));
    const material = ofTheGround(new THREE.ShaderMaterial({
      vertexShader, fragmentShader, transparent: true, depthWrite: false,
      fog: true, uniforms: THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
      polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2,
    }));
    super(geometry, material, capacity);
    this.name = name;
    this.count = 0;
    this.frustumCulled = false;
    this.renderOrder = ORDER.paintText + 1;
    this.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.density = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 2), 2).setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute('density', this.density);
  }

  // A ground decal must never claim an aircraft or equipment click.
  override raycast() {}

  begin() { this.count = 0; }
  end() {
    this.visible = this.count > 0;
    uploadInstances(this.instanceMatrix, this.count);
    uploadInstances(this.density, this.count);
  }

  /** A footprint on the pavement, centred under (x,z) of the model.
   * The first axis follows +X on an aircraft and +Z on equipment. */
  private stamp(m: THREE.Matrix4, x: number, z: number, along: number, across: number,
    diffuse: number, rubber = 0, vehicle = false) {
    const e = m.elements;
    const u = e[vehicle ? 8 : 0], v = e[vehicle ? 10 : 2];
    const r = Math.sqrt(u * u + v * v);
    if (r < 1e-5) return;
    const tx = e[12] + e[0] * x + e[8] * z, tz = e[14] + e[2] * x + e[10] * z;
    const a = along / r, b = across / r;
    this.patch.set(u * a, 0, -v * b, tx, 0, 1, 0, 0, v * a, 0, u * b, tz, 0, 0, 0, 1);
    this.density.setXY(this.count, diffuse, rubber);
    this.setMatrixAt(this.count++, this.patch);
  }

  /** The complete wheel transform includes steering, pitch and bogie
   * tilt. As a tyre lifts the patch softens and widens before it fades. */
  wheel(m: THREE.Matrix4, radius: number, width: number) {
    const gap = Math.max(0, m.elements[13] - radius - .002);
    if (gap >= radius * 1.5) return;
    const f = 1 - gap / (radius * 1.5);
    this.stamp(m, 0, 0, radius * 2 + gap, width * 2.5 + gap, .235 * f * f, .48 * f ** 5);
  }

  /** Broad, faint falloff under the belly and each nacelle. */
  body(m: THREE.Matrix4, type: AircraftType, rig: AircraftRig) {
    const e = m.elements;
    if (e[13] >= 8) return;
    const f = 1 - Math.min(1, Math.max(0, e[13]) / 5);
    if (f) this.stamp(m, 0, 0, type.length * .66, type.span * .17, .10 * f * f);
    for (const rotor of rig.rotors) {
      const r = rotor.radius / .866;
      const x = rotor.x - rotor.depth * .8;
      const h = e[13] + x * e[1] + rotor.y * e[5] + rotor.z * e[9];
      const shade = 1 - Math.min(1, Math.max(0, h - r) / (r * 2.6));
      if (shade) this.stamp(m, x, rotor.z, r * 3.2, r * 2.2, .14 * shade * shade);
    }
  }

  /** Tyre contact strips measured on the two registered tug meshes.
   * A towbar hangs above the ground. Its handling wheels are raised. */
  tow(m: THREE.Matrix4, kind: 'pushback' | 'towbarless' | 'towbar') {
    if (kind === 'towbar') {
      const e = m.elements;
      this.stamp(m, 0, 0, .68 * Math.hypot(e[8], e[10]), .50, .13, 0, true);
      this.stamp(m, 0, 0, .58, .82, .15, 0, true);
      return;
    }
    const wide = kind === 'towbarless';
    const track = wide ? 1.8825 : 1.03;
    this.stamp(m, 0, 0, wide ? 6.3 : 4.8, wide ? 3.55 : 2.3, .30, 0, true);
    for (const x of [-track, track]) for (const z of wide ? [1.45, -3] : [.40, -1.9]) {
      this.stamp(m, x, z, wide ? .83 : .96, wide ? .81 : .73, .21, .44, true);
    }
  }
}
