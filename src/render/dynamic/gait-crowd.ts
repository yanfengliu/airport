// Keep the original look indices for claim, crossing and seated poses.
// When close walkers need a live pose, submit one row per instance instead.
import { DataTexture, FloatType, RGBAFormat, type Material } from 'three';
import { Crowd, type Model } from '../models/library.ts';
import { ease } from '../models/cabin-rig.ts';
import { DeskMotion, type DeskVisit } from '../models/desk-motion.ts';
import { GroundMotion, GroundTracks, type GroundSample } from './gait-motion.ts';
export { GroundTracks };

export class WalkingCrowd extends Crowd {
  private motion?: GroundMotion;
  private desk?: DeskMotion;
  private readonly tracks: GroundTracks;
  private readonly privateTracks: boolean;
  private dynamic?: Model;
  private texture?: DataTexture;
  private readonly solved: number[] = [];
  private readonly width: number;
  private readonly active = { value: false };
  private readonly sampler: { value: DataTexture };

  constructor(model: Model, capacity: number, outfits: Float32Array, onBridge = true, tracks?: GroundTracks) {
    super(model, capacity, outfits, onBridge);
    this.privateTracks = !tracks;
    this.tracks = tracks ?? new GroundTracks();
    this.width = model.info.bones! * 12;
    this.sampler = { value: this.poseTexture };
    const material = this.mesh.material as Material;
    const base = material.onBeforeCompile, key = material.customProgramCacheKey();
    material.customProgramCacheKey = () => key + '-ground-gait';
    material.onBeforeCompile = (shader, renderer) => {
      base.call(material, shader, renderer);
      shader.uniforms.uPoses = this.sampler;
      shader.uniforms.uGait = this.active;
      // Both positions and portrait normals use the same per-character skin.
      shader.vertexShader = 'uniform bool uGait;\n'
        + shader.vertexShader.replaceAll('look.x', '(uGait ? float(gl_InstanceID) : look.x)');
    };
  }

  override begin() {
    super.begin();
    this.solved.length = 0;
    if (this.privateTracks) this.tracks.begin();
  }

  private reserve(rows: number) {
    if (this.dynamic && this.dynamic.poses!.length >= rows * this.width) return;
    const bound = Math.min(this.capacity, Math.max(4, 2 ** Math.ceil(Math.log2(rows))));
    const data = new Float32Array(bound * this.width);
    if (this.dynamic) {
      data.set(this.dynamic.poses!);
      this.dynamic.poses = data;
      this.texture!.dispose();
    } else this.dynamic = { ...this.model, poses: data };
    this.texture = new DataTexture(data, this.width / 4, bound, RGBAFormat, FloatType);
  }

  /** Call immediately before add(). The case uses the same matrix row as the hand. */
  gait(p: GroundSample, frame: number, weight: number, operator?: DeskVisit): Model | undefined {
    if (weight <= 0 || this.count >= this.capacity || !this.model.info.poses?.[p.clip]?.[1]) return;
    this.motion ??= new GroundMotion(this.model, this.tracks);
    let pose = this.motion.sample(p);
    if (operator) {
      const settled = this.tracks.take(p.key, this.width).settled;
      const amount = ease((p.time - settled - .23) / .76);
      if (amount) {
        this.desk ??= new DeskMotion(this.model);
        pose = this.desk.fit(pose, p.size, p.time, operator, amount);
      }
    }
    this.reserve(this.count + 1);
    const dest = this.dynamic!.poses!, offset = this.count * this.width;
    if (weight === 1) dest.set(pose, offset);
    else {
      const from = frame * this.width, atlas = this.model.poses!;
      for (let j = 0; j < this.width; j++) {
        dest[offset + j] = atlas[from + j] + (pose[j] - atlas[from + j]) * weight;
      }
    }
    this.solved.push(this.count);
    return this.dynamic;
  }

  /** Fill the static rows between moving actors before the shadow pass. */
  prepare() {
    if (this.privateTracks) this.tracks.end();
    if (!this.solved.length) {
      this.active.value = false;
      this.sampler.value = this.poseTexture;
      return;
    }
    this.reserve(this.count);
    const data = this.dynamic!.poses!, original = this.model.poses!;
    let next = 0;
    for (let i = 0; i < this.count; i++) {
      if (this.solved[next] === i) {
        next++;
        continue;
      }
      const from = this.look.getX(i) * this.width;
      data.set(original.subarray(from, from + this.width), i * this.width);
    }
    this.texture!.needsUpdate = true;
    this.active.value = true;
    this.sampler.value = this.texture!;
  }

  get liveRows() { return this.active.value ? this.dynamic : undefined; }
}
