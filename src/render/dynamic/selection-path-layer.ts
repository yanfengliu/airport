// Dynamic 3D overlay that draws the selected entity's planned route ribbon, directional chevrons
// (driven strictly by simulation `poseTime` so 0 pixels drift while paused), and destination beacon.

import * as THREE from 'three';
import type { EntityPlannedPath } from '../../sim/planned-path.ts';

const MAX_RIBBON_SEGS = 480;
const MAX_CHEVRONS = 48;

export class SelectionPathLayer {
  readonly group = new THREE.Group();
  private readonly coreGeo: THREE.BufferGeometry;
  private readonly coreMat: THREE.MeshBasicMaterial;
  private readonly coreMesh: THREE.Mesh;
  private readonly haloGeo: THREE.BufferGeometry;
  private readonly haloMat: THREE.MeshBasicMaterial;
  private readonly haloMesh: THREE.Mesh;
  private readonly chevronGeo: THREE.BufferGeometry;
  private readonly chevronMat: THREE.MeshBasicMaterial;
  private readonly chevrons: THREE.InstancedMesh;
  private readonly ringMesh: THREE.Mesh;
  private readonly ringMat: THREE.MeshBasicMaterial;
  private readonly pinStem: THREE.Mesh;
  private readonly pinHead: THREE.Mesh;
  private readonly pinMat: THREE.MeshBasicMaterial;
  private readonly corePos = new Float32Array((MAX_RIBBON_SEGS + 1) * 2 * 3);
  private readonly haloPos = new Float32Array((MAX_RIBBON_SEGS + 1) * 2 * 3);
  private readonly dummy = new THREE.Object3D();
  private readonly cum: number[] = [];

  constructor() {
    this.group.name = 'selection-planned-path';
    this.group.visible = false;

    const indices = new Uint16Array(MAX_RIBBON_SEGS * 6);
    for (let i = 0; i < MAX_RIBBON_SEGS; i += 1) {
      const v = i * 2;
      const o = i * 6;
      indices[o] = v;
      indices[o + 1] = v + 1;
      indices[o + 2] = v + 2;
      indices[o + 3] = v + 1;
      indices[o + 4] = v + 3;
      indices[o + 5] = v + 2;
    }

    this.haloGeo = new THREE.BufferGeometry();
    this.haloGeo.setAttribute('position', new THREE.BufferAttribute(this.haloPos, 3).setUsage(THREE.DynamicDrawUsage));
    this.haloGeo.setIndex(new THREE.BufferAttribute(indices, 1));
    this.haloMat = new THREE.MeshBasicMaterial({
      color: 0xf59e0b,
      transparent: true,
      opacity: 0.28,
      side: THREE.DoubleSide,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    this.haloMesh = new THREE.Mesh(this.haloGeo, this.haloMat);
    this.haloMesh.frustumCulled = false;
    this.haloMesh.renderOrder = 32;

    this.coreGeo = new THREE.BufferGeometry();
    this.coreGeo.setAttribute('position', new THREE.BufferAttribute(this.corePos, 3).setUsage(THREE.DynamicDrawUsage));
    this.coreGeo.setIndex(new THREE.BufferAttribute(indices, 1));
    this.coreMat = new THREE.MeshBasicMaterial({
      color: 0xf59e0b,
      transparent: true,
      opacity: 0.92,
      side: THREE.DoubleSide,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -4,
      polygonOffsetUnits: -4,
    });
    this.coreMesh = new THREE.Mesh(this.coreGeo, this.coreMat);
    this.coreMesh.frustumCulled = false;
    this.coreMesh.renderOrder = 33;

    // Flat forward-pointing chevron arrow laid in the XZ plane (+Z forward in local space -> rotated to heading)
    const shape = new THREE.Shape();
    shape.moveTo(0, 0.72);
    shape.lineTo(0.55, -0.28);
    shape.lineTo(0.24, -0.28);
    shape.lineTo(0, 0.16);
    shape.lineTo(-0.24, -0.28);
    shape.lineTo(-0.55, -0.28);
    shape.closePath();
    this.chevronGeo = new THREE.ShapeGeometry(shape);
    this.chevronGeo.rotateX(-Math.PI / 2);
    this.chevronMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.94,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.chevrons = new THREE.InstancedMesh(this.chevronGeo, this.chevronMat, MAX_CHEVRONS);
    this.chevrons.count = 0;
    this.chevrons.frustumCulled = false;
    this.chevrons.renderOrder = 34;

    // Destination ring + vertical beacon pin
    const ringGeo = new THREE.RingGeometry(0.65, 1.0, 32);
    ringGeo.rotateX(-Math.PI / 2);
    this.ringMat = new THREE.MeshBasicMaterial({
      color: 0xf59e0b,
      transparent: true,
      opacity: 0.9,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.ringMesh = new THREE.Mesh(ringGeo, this.ringMat);
    this.ringMesh.frustumCulled = false;
    this.ringMesh.renderOrder = 35;

    this.pinMat = new THREE.MeshBasicMaterial({
      color: 0xf59e0b,
      transparent: true,
      opacity: 0.95,
      depthWrite: false,
    });
    const stemGeo = new THREE.CylinderGeometry(0.11, 0.04, 2.0, 10);
    stemGeo.translate(0, 1.0, 0);
    this.pinStem = new THREE.Mesh(stemGeo, this.pinMat);
    this.pinStem.frustumCulled = false;
    this.pinStem.renderOrder = 35;

    const headGeo = new THREE.OctahedronGeometry(0.52, 0);
    headGeo.translate(0, 2.35, 0);
    this.pinHead = new THREE.Mesh(headGeo, this.pinMat);
    this.pinHead.frustumCulled = false;
    this.pinHead.renderOrder = 36;

    this.group.add(this.haloMesh, this.coreMesh, this.chevrons, this.ringMesh, this.pinStem, this.pinHead);
  }

  /** Update 3D planned-path ribbon, chevrons and destination beacon from live simulation state. */
  update(path: EntityPlannedPath | null, cameraDistance: number, poseTime: number): void {
    if (!path || (!path.active && !path.destination)) {
      this.group.visible = false;
      return;
    }
    this.group.visible = true;
    this.coreMat.color.setHex(path.color);
    this.haloMat.color.setHex(path.color);
    this.ringMat.color.setHex(path.color);
    this.pinMat.color.setHex(path.color);

    // Keep the walking route between the shoes. At street level a ribbon lifted
    // for the overview used to cut through the shins of everyone crossing it.
    const near = path.walker !== undefined ? Math.max(0, Math.min(1, (150 - cameraDistance) / 120)) : 0;
    const lift = 1 - 0.92 * near;
    const distScale = Math.max(0.65 - 0.26 * near, Math.min(7.5, cameraDistance * 0.0042));
    const coreHalfW = 0.24 * distScale;
    const haloHalfW = 0.62 * distScale;

    // 1. Build ribbon geometry from `path.points`
    const src = path.points;
    const stride = src.length > MAX_RIBBON_SEGS + 1 ? Math.ceil((src.length - 1) / MAX_RIBBON_SEGS) : 1;
    const sampled: { x: number; y: number; h: number }[] = [];
    for (let i = 0; i < src.length; i += stride) sampled.push(src[i]);
    if (src.length >= 2 && sampled[sampled.length - 1] !== src[src.length - 1]) {
      sampled.push(src[src.length - 1]);
    }
    const n = Math.min(MAX_RIBBON_SEGS + 1, sampled.length);

    if (n >= 2) {
      this.cum.length = n;
      this.cum[0] = 0;
      for (let i = 1; i < n; i += 1) {
        this.cum[i] = this.cum[i - 1] + Math.hypot(sampled[i].x - sampled[i - 1].x, sampled[i].y - sampled[i - 1].y, sampled[i].h - sampled[i - 1].h);
      }
      for (let i = 0; i < n; i += 1) {
        const p = sampled[i];
        const prev = sampled[Math.max(0, i - 1)];
        const next = sampled[Math.min(n - 1, i + 1)];
        const tx = next.x - prev.x;
        const ty = next.y - prev.y;
        const len = Math.hypot(tx, ty);
        const rx = len > 1e-4 ? ty / len : 0;
        const ry = len > 1e-4 ? -tx / len : 1;
        const o = i * 6;
        // World (x, y, h) -> Three.js (x, h, -y)
        this.corePos[o] = p.x - rx * coreHalfW;
        this.corePos[o + 1] = p.h + 0.04 * lift;
        this.corePos[o + 2] = -(p.y - ry * coreHalfW);
        this.corePos[o + 3] = p.x + rx * coreHalfW;
        this.corePos[o + 4] = p.h + 0.04 * lift;
        this.corePos[o + 5] = -(p.y + ry * coreHalfW);

        this.haloPos[o] = p.x - rx * haloHalfW;
        this.haloPos[o + 1] = p.h + 0.01 * lift;
        this.haloPos[o + 2] = -(p.y - ry * haloHalfW);
        this.haloPos[o + 3] = p.x + rx * haloHalfW;
        this.haloPos[o + 4] = p.h + 0.01 * lift;
        this.haloPos[o + 5] = -(p.y + ry * haloHalfW);
      }
      this.coreGeo.setDrawRange(0, (n - 1) * 6);
      this.haloGeo.setDrawRange(0, (n - 1) * 6);
      (this.coreGeo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
      (this.haloGeo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
      this.coreMesh.visible = true;
      this.haloMesh.visible = true;

      // 2. Place marching directional chevrons strictly driven by simulation `poseTime` (0 drift while paused!)
      const total = this.cum[n - 1];
      const spacing = Math.max(4.5, Math.min(85, total / 18, 9.0 * distScale));
      const speed = spacing * 0.45;
      const offset = (((poseTime * speed) % spacing) + spacing) % spacing;
      let count = 0;
      const chevScale = Math.max(0.55 - 0.22 * near, distScale * 0.72);
      for (let d = offset + spacing * 0.3; d < total - spacing * 0.25 && count < MAX_CHEVRONS; d += spacing) {
        let lo = 0;
        let hi = n - 2;
        while (lo < hi) {
          const mid = (lo + hi) >> 1;
          if (this.cum[mid + 1] < d) lo = mid + 1;
          else hi = mid;
        }
        const seg = Math.max(1e-5, this.cum[lo + 1] - this.cum[lo]);
        const t = Math.max(0, Math.min(1, (d - this.cum[lo]) / seg));
        const a = sampled[lo], b = sampled[lo + 1];
        const x = a.x + (b.x - a.x) * t;
        const y = a.y + (b.y - a.y) * t;
        const h = a.h + (b.h - a.h) * t;
        const heading = Math.atan2(b.y - a.y, b.x - a.x);
        this.dummy.position.set(x, h + 0.12 * lift, -y);
        // Local chevron points toward -Z after rotateX(-PI/2); align -Z with (cos(heading), 0, -sin(heading))
        const pitch = Math.atan2(b.h - a.h, Math.hypot(b.x - a.x, b.y - a.y));
        this.dummy.rotation.set(pitch, heading - Math.PI / 2, 0, 'YXZ');
        this.dummy.scale.setScalar(chevScale);
        this.dummy.updateMatrix();
        this.chevrons.setMatrixAt(count++, this.dummy.matrix);
      }
      this.chevrons.count = count;
      this.chevrons.visible = count > 0;
      if (count > 0) this.chevrons.instanceMatrix.needsUpdate = true;
    } else {
      this.coreMesh.visible = false;
      this.haloMesh.visible = false;
      this.chevrons.count = 0;
      this.chevrons.visible = false;
    }

    // 3. Destination pulsing ring + beacon pin (pulse strictly driven by simulation `poseTime`!)
    const dest = path.destination;
    if (dest) {
      const pulse = 1 + 0.18 * Math.sin(poseTime * 3.2);
      const pinScale = Math.max(0.7, Math.min(5.5, distScale * 1.15));
      this.ringMesh.visible = true;
      this.pinStem.visible = true;
      this.pinHead.visible = true;
      this.ringMesh.position.set(dest.x, dest.h + 0.08 * lift, -dest.y);
      this.ringMesh.scale.setScalar(pinScale * 1.35 * pulse);
      this.pinStem.position.set(dest.x, dest.h + 0.08 * lift, -dest.y);
      this.pinStem.scale.setScalar(pinScale);
      this.pinHead.position.set(dest.x, dest.h + 0.08 * lift + 0.15 * Math.sin(poseTime * 2.4) * pinScale, -dest.y);
      this.pinHead.rotation.set(0, poseTime * 1.1, 0);
      this.pinHead.scale.setScalar(pinScale);
    } else {
      this.ringMesh.visible = false;
      this.pinStem.visible = false;
      this.pinHead.visible = false;
    }
  }
}
