// A character's vertices as Crowd's vertex shader poses them: each moved by the bone matrix of its
// own bone in the frame drawn, read from the model's pose rows, as the shader reads them.

import { Matrix4, Vector3 } from 'three';
import type { Model } from '../../src/render/models/library.ts';

/**
 * Each vertex of `model` posed in `frame`, placed by `transform` (as the character's instance is),
 * with the bone it moves with; those moving with a bone in `leave` left out.
 */
export function posedVertices(model: Model, frame: number, transform: Matrix4, leave: readonly number[] = []): {at: Vector3; bone: number}[] {
  const p = model.geometry.getAttribute('position'), b = model.geometry.getAttribute('bone'), r = model.poses!, out: {at: Vector3; bone: number}[] = [];
  for (let i = 0; i < p.count; i++) {
    const bone = b.getX(i);
    if (leave.includes(bone)) continue;
    const k = (frame * model.info.bones! + bone) * 12, x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    out.push({bone, at: new Vector3(r[k]*x+r[k+1]*y+r[k+2]*z+r[k+3], r[k+4]*x+r[k+5]*y+r[k+6]*z+r[k+7], r[k+8]*x+r[k+9]*y+r[k+10]*z+r[k+11]).applyMatrix4(transform)});
  }
  return out;
}
