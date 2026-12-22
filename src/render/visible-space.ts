import { Frustum, Matrix4, Vector3 } from 'three';
import type { Stage } from './stage.ts';

/** A sphere that touches a frustum plane must be kept. The extra centimetre
 * covers float rounding in the GPU's world and projection matrices. */
function overlaps(view: Frustum, x: number, y: number, alt: number, radius: number): boolean {
  const planes = view.planes;
  const limit = -radius - 0.01;
  for (let i = 0; i < 6; i++) {
    const { normal: n, constant } = planes[i];
    if (n.x * x + n.y * alt - n.z * y + constant < limit) return false;
  }
  return true;
}

/** Current eye and sun volumes in map coordinates. Call begin after Stage.update,
 * before testing any objects. A hidden object may still cast a visible shadow. */
export class VisibleSpace {
  private readonly eye = new Frustum();
  private readonly shadow = new Frustum();
  private readonly origin = new Vector3();
  private readonly target = new Vector3();
  private readonly view = new Matrix4();
  private readonly clip = new Matrix4();

  begin({ camera, sun }: Pick<Stage, 'camera' | 'sun'>): void {
    // A pan or a camera ride may have changed the quaternion this frame.
    camera.updateWorldMatrix(true, false);
    this.clip.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    this.eye.setFromProjectionMatrix(this.clip, camera.coordinateSystem, camera.reversedDepth);

    // Three normally orients the shadow camera later in the render pass.
    // Use this frame's light position and snapped target without modifying
    // the shadow camera or borrowing a stale frustum after a time jump.
    const light = sun.shadow.camera;
    sun.getWorldPosition(this.origin);
    sun.target.getWorldPosition(this.target);
    this.view.identity().lookAt(this.origin, this.target, light.up).setPosition(this.origin).invert();
    this.clip.multiplyMatrices(light.projectionMatrix, this.view);
    this.shadow.setFromProjectionMatrix(this.clip, light.coordinateSystem, light.reversedDepth);
  }

  containsCamera(x: number, y: number, alt: number, radius: number): boolean {
    return overlaps(this.eye, x, y, alt, radius);
  }

  contains(x: number, y: number, alt: number, radius: number): boolean {
    return overlaps(this.eye, x, y, alt, radius) || overlaps(this.shadow, x, y, alt, radius);
  }
}
