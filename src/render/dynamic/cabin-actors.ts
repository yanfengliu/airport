import { Crowd, outfitTable, type Model } from '../models/library.ts';

// A small, separate texture for passengers whose feet or hands are fixed to
// the cabin. Preserve the ordinary crowd's shared, read-only pose atlas.
export class CabinActors extends Crowd {
  constructor(model: Model, seed: number, capacity: number) {
    const poses = new Float32Array(model.info.bones! * 12 * Math.min(4, capacity));
    super({ ...model, poses }, capacity, outfitTable(model, false, seed));
  }

  draw(pose: Float32Array, x: number, y: number, h: number, face: number, outfit: number, size: number): void {
    if (this.count >= this.capacity) throw new RangeError('More cabin actors than seats');
    // A short aisle usually has only one or two wearers of any given
    // outfit. Grow the live texture with the file, not the plane size.
    let data = this.model.poses!;
    if (this.count * pose.length === data.length) {
      const height = Math.min(this.capacity, this.count * 2);
      const grown = new Float32Array(height * pose.length);
      grown.set(data);
      this.poseTexture.dispose();
      this.poseTexture.image = { data: grown, width: pose.length / 4, height };
      this.model.poses = data = grown;
    }
    data.set(pose, this.count * pose.length);
    this.add(x, y, h, face, this.count, outfit, size);
  }

  override end(): void {
    if (this.count) this.poseTexture.needsUpdate = true;
    super.end();
  }
}
