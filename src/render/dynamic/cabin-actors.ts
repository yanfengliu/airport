import { Crowd, outfitTable, type Model } from '../models/library.ts';

// A small, separate texture for passengers whose feet or hands are fixed to
// the cabin. Preserve the ordinary crowd's shared, read-only pose atlas.
export class CabinActors extends Crowd {
  constructor(model: Model, seed: number, capacity: number) {
    const poses = new Float32Array(model.info.bones! * 12 * capacity);
    super({ ...model, poses }, capacity, outfitTable(model, false, seed));
  }

  draw(pose: Float32Array, x: number, y: number, h: number, face: number, outfit: number, size: number): void {
    this.model.poses!.set(pose, this.count * pose.length);
    this.add(x, y, h, face, this.count, outfit, size);
  }

  override end(): void {
    if (this.count) this.poseTexture.needsUpdate = true;
    super.end();
  }
}
