// Map-style camera: it looks at a point on the ground from a distance, a compass bearing and a
// tilt. Drag to pan, right-drag (or Ctrl/Shift-drag) to orbit, wheel to zoom towards the cursor.

import * as THREE from 'three';
import { clearTilt } from './static/relief.ts';

export interface CameraView {
  /** Ground point looked at, map metres east and north. */
  x: number;
  y: number;
  /** Height of the looked-at point above ground. */
  h?: number;
  /** Metres from the camera to that point. */
  distance: number;
  /** Compass bearing the camera faces, degrees clockwise from north. */
  bearing: number;
  /** Degrees from straight down: 0 is a plan view, 90 is level with the horizon. */
  tilt: number;
  /** Optional cap in metres for a preset with very close foreground detail. */
  nearLimit?: number;
}

export interface FollowTarget {
  x: number;
  y: number;
  h: number;
}

interface Carrier {
  x: number;
  y: number;
  alt: number;
  heading: number;
}

const DEG = Math.PI / 180;
const MIN_TILT = 2 * DEG;
const MAX_TILT = 88.5 * DEG;
// A 42° lens frames 2.3 m vertically here, enough to inspect a whole
// traveller, the bag at their feet, and the equipment they are using.
export const MIN_DISTANCE = 3;
const MAX_DISTANCE = 14_000;

export class MapCamera {
  /** Smoothed state actually applied to the camera. */
  x = 0;
  y = 0;
  h = 0;
  distance = 5000;
  bearing = 0;
  tilt = 45 * DEG;
  private appliedTilt = this.tilt;

  private goal = { x: 0, y: 0, h: 0, distance: 5000, bearing: 0, tilt: 45 * DEG };
  private nearLimit = Infinity;
  private stiffness = 9;
  private zoomToCursor = false;
  private follow: (() => FollowTarget | null) | null = null;
  private previousTarget: FollowTarget | null = null;
  private readonly keys = new Set<string>();
  private drag: { mode: 'pan' | 'orbit'; anchor: THREE.Vector3 | null; lastX: number; lastY: number; moved: number } | null = null;
  private readonly raycaster = new THREE.Raycaster();
  private readonly ground = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  private readonly correction = new THREE.Matrix4();
  private aboard = false;
  private readonly cleanup: (() => void)[] = [];
  /** World half-extent the look-at point is kept inside. */
  /** Where the point looked at may go, in metres east and north: over the mapped ground. */
  area = { west: -4200, south: -4200, east: 4200, north: 4200 };
  /** Called when the viewer clicks without dragging; receives client coordinates. */
  onClick: ((clientX: number, clientY: number) => void) | null = null;
  /** Called when the viewer pans by hand, which ends follow mode. */
  onUserPan: (() => void) | null = null;
  /** Called whenever the viewer moves the camera by hand, by any control. */
  onUserMove: (() => void) | null = null;

  readonly camera: THREE.PerspectiveCamera;
  private readonly dom: HTMLElement;

  constructor(camera: THREE.PerspectiveCamera, dom: HTMLElement) {
    this.camera = camera;
    this.dom = dom;
    this.attach();
  }

  get isFollowing(): boolean {
    return this.follow !== null;
  }

  view(): CameraView {
    return { x: this.x, y: this.y, h: this.h, distance: this.distance, bearing: ((this.bearing / DEG) % 360 + 360) % 360, tilt: this.appliedTilt / DEG };
  }

  /** Move to a view. With `immediate` the camera jumps; otherwise it eases there. */
  setView(view: Partial<CameraView>, immediate = false): void {
    this.aboard = false;
    this.nearLimit = view.nearLimit ?? Infinity;
    this.zoomToCursor = false;
    if (view.x !== undefined) this.goal.x = view.x;
    if (view.y !== undefined) this.goal.y = view.y;
    if (view.h !== undefined) this.goal.h = view.h;
    if (view.distance !== undefined) this.goal.distance = THREE.MathUtils.clamp(view.distance, MIN_DISTANCE, MAX_DISTANCE);
    if (view.tilt !== undefined) this.goal.tilt = THREE.MathUtils.clamp(view.tilt * DEG, MIN_TILT, MAX_TILT);
    if (view.bearing !== undefined) {
      // Take the short way round.
      const wanted = view.bearing * DEG;
      const delta = Math.atan2(Math.sin(wanted - this.goal.bearing), Math.cos(wanted - this.goal.bearing));
      this.goal.bearing += delta;
    }
    this.stiffness = 3.2;
    if (immediate) this.snap();
  }

  snap(): void {
    this.x = this.goal.x;
    this.y = this.goal.y;
    this.h = this.goal.h;
    this.distance = this.goal.distance;
    this.zoomToCursor = false;
    this.bearing = this.goal.bearing;
    this.tilt = this.goal.tilt;
    this.apply();
  }

  /** A shortcut and an orbit or zoom can arrive before the first ride().
   * The eye is already on the aircraft, even beyond the edge of the map. */
  setCabinView(view: CameraView): void {
    this.setView(view, true);
    this.aboard = true;
  }

  /** True once the camera has arrived at the view it was last sent to. */
  isSettled(): boolean {
    const g = this.goal;
    return (
      Math.hypot(g.x - this.x, g.y - this.y, g.h - this.h) < Math.max(0.005, this.distance * 0.0015) &&
      Math.abs(g.distance - this.distance) < this.distance * 0.003 &&
      Math.abs(g.bearing - this.bearing) < 0.002 &&
      Math.abs(g.tilt - this.tilt) < 0.002
    );
  }

  /** Keep the look-at point on a moving thing; pass null to stop. */
  setFollow(source: (() => FollowTarget | null) | null, matchMotion = false): void {
    this.follow = source;
    this.previousTarget = matchMotion && source ? source() : null;
  }

  /** Carry both ends of a manual orbit or zoom with the aircraft without
   * easing out its motion. Bearings are clockwise, headings anticlockwise. */
  carry(from: Carrier, to: Carrier): void {
    const turn = Math.atan2(Math.sin(to.heading - from.heading), Math.cos(to.heading - from.heading));
    const c = Math.cos(turn), s = Math.sin(turn);
    for (const point of [this, this.goal]) {
      const dx = point.x - from.x, dy = point.y - from.y;
      point.x = to.x + c * dx - s * dy;
      point.y = to.y + s * dx + c * dy;
      point.h += to.alt - from.alt;
      point.bearing -= turn;
    }
  }

  /** Orbit controls work in a level frame. Apply interpolation, pitch and
   * bank to the eye and focus together after the ordinary camera update. */
  ride(plane: Carrier, pose: THREE.Matrix4, focus: THREE.Vector3): void {
    this.aboard = true;
    this.correction.makeRotationY(plane.heading).setPosition(plane.x, plane.alt, -plane.y).invert().premultiply(pose);
    this.camera.applyMatrix4(this.correction);
    focus.applyMatrix4(this.correction);
  }

  update(dt: number): void {
    this.applyKeys(dt);
    this.aboard = false;
    if (this.follow) {
      const target = this.follow();
      if (target) {
        // For fast aircraft, ease out the initial offset while carrying the camera
        // with the target. Easing each new position falls far behind at high speeds.
        if (this.previousTarget) {
          this.x += target.x - this.previousTarget.x;
          this.y += target.y - this.previousTarget.y;
          this.h += target.h - this.previousTarget.h;
          this.previousTarget = target;
        }
        this.goal.x = target.x;
        this.goal.y = target.y;
        this.goal.h = target.h;
      } else {
        this.setFollow(null);
      }
    }
    const k = 1 - Math.exp(-dt * this.stiffness);
    this.x += (this.goal.x - this.x) * k;
    this.y += (this.goal.y - this.y) * k;
    this.h += (this.goal.h - this.h) * k;
    // During a wheel gesture the focus and range must ease together or a
    // small target slips out from under the mouse while the lens settles.
    if (this.zoomToCursor) {
      this.distance += (this.goal.distance - this.distance) * k;
      if (Math.abs(this.goal.distance - this.distance) < 0.00001) this.zoomToCursor = false;
    } else this.distance *= Math.exp(Math.log(this.goal.distance / this.distance) * k);
    this.bearing += (this.goal.bearing - this.bearing) * k;
    this.tilt += (this.goal.tilt - this.tilt) * k;
    if (Math.abs(this.goal.distance - this.distance) < 0.01 * this.distance && Math.hypot(this.goal.x - this.x, this.goal.y - this.y) < 0.5) this.stiffness = 9;
    this.apply();
  }

  /** Hit the horizontal plane of the current focus. Projecting through an
   * upper floor to sea level makes even a centred zoom leave the room. */
  groundAt(clientX: number, clientY: number): THREE.Vector3 | null {
    const rect = this.dom.getBoundingClientRect();
    const ndc = new THREE.Vector2(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    this.raycaster.setFromCamera(ndc, this.camera);
    const hit = new THREE.Vector3();
    this.ground.constant = -this.h;
    if (!this.raycaster.ray.intersectPlane(this.ground, hit)) return null;
    if (hit.distanceTo(this.camera.position) > 40_000) return null;
    return hit;
  }

  /** A ray through a client position, for picking. */
  rayAt(clientX: number, clientY: number): THREE.Ray {
    const rect = this.dom.getBoundingClientRect();
    const ndc = new THREE.Vector2(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    this.raycaster.setFromCamera(ndc, this.camera);
    return this.raycaster.ray.clone();
  }

  dispose(): void {
    for (const off of this.cleanup) off();
  }

  private apply(): void {
    this.appliedTilt = clearTilt(this.x, this.y, this.h, this.distance, this.bearing, this.tilt);
    const sinT = Math.sin(this.appliedTilt);
    const cosT = Math.cos(this.appliedTilt);
    const east = Math.sin(this.bearing);
    const north = Math.cos(this.bearing);
    const cx = this.x - east * this.distance * sinT;
    const cy = this.y - north * this.distance * sinT;
    const ch = this.h + this.distance * cosT;
    this.camera.position.set(cx, ch, -cy);
    // Looking straight down, "up" on screen is the bearing; otherwise it is the sky.
    if (sinT > 0.05) this.camera.up.set(0, 1, 0);
    else this.camera.up.set(east, 0, -north);
    this.camera.lookAt(this.x, this.h, -this.y);
    // At arm's length the usual 60 cm plane cuts off nearby shoulders,
    // the galley partition and the aisle seat beside the lens.
    const near = Math.min(this.nearLimit, this.distance * 0.04, THREE.MathUtils.clamp(this.distance * 0.02, 0.6, 60));
    if (Math.abs(this.camera.near - near) > near * 0.05) {
      this.camera.near = near;
      this.camera.far = 60_000;
      this.camera.updateProjectionMatrix();
    }
  }

  private clampGoal(): void {
    const area = this.area;
    // A flight can be beyond the map edge. Orbiting it must not return to the airport.
    if (!this.aboard) {
      this.goal.x = THREE.MathUtils.clamp(this.goal.x, area.west, area.east);
      this.goal.y = THREE.MathUtils.clamp(this.goal.y, area.south, area.north);
    }
    this.goal.distance = THREE.MathUtils.clamp(this.goal.distance, MIN_DISTANCE, MAX_DISTANCE);
    this.goal.tilt = THREE.MathUtils.clamp(this.goal.tilt, MIN_TILT, MAX_TILT);
  }

  private userMoved(): void {
    this.nearLimit = Infinity;
    this.onUserMove?.();
  }

  private userPanned(): void {
    this.userMoved();
    if (this.follow) {
      this.setFollow(null);
      this.onUserPan?.();
    }
  }

  private applyKeys(dt: number): void {
    if (this.keys.size === 0) return;
    const has = (...codes: string[]): boolean => codes.some((c) => this.keys.has(c));
    const move = this.goal.distance * 0.9 * dt;
    let forward = 0;
    let right = 0;
    if (has('KeyW', 'ArrowUp')) forward += 1;
    if (has('KeyS', 'ArrowDown')) forward -= 1;
    if (has('KeyD', 'ArrowRight')) right += 1;
    if (has('KeyA', 'ArrowLeft')) right -= 1;
    if (forward !== 0 || right !== 0) {
      const east = Math.sin(this.goal.bearing);
      const north = Math.cos(this.goal.bearing);
      this.goal.x += (east * forward + north * right) * move;
      this.goal.y += (north * forward - east * right) * move;
      this.userPanned();
    }
    if (has('KeyQ')) this.goal.bearing -= 1.2 * dt;
    if (has('KeyE')) this.goal.bearing += 1.2 * dt;
    // R and V tilt; F is the app's, for following an aircraft.
    if (has('KeyR')) this.goal.tilt -= 0.8 * dt;
    if (has('KeyV')) this.goal.tilt += 0.8 * dt;
    if (has('KeyZ', 'Equal', 'NumpadAdd')) this.goal.distance *= Math.exp(-1.6 * dt);
    if (has('KeyX', 'Minus', 'NumpadSubtract')) this.goal.distance *= Math.exp(1.6 * dt);
    if (has('KeyQ', 'KeyE', 'KeyR', 'KeyV', 'KeyZ', 'Equal', 'NumpadAdd', 'KeyX', 'Minus', 'NumpadSubtract')) this.userMoved();
    // A cabin shortcut may still be down on the first frame, before ride().
    // Only navigation keys can move a distant approach back inside the map.
    else if (!forward && !right) return;
    this.stiffness = 9;
    this.clampGoal();
  }

  private attach(): void {
    const dom = this.dom;
    const on = <K extends keyof HTMLElementEventMap>(target: HTMLElement | Window, type: K, handler: (e: HTMLElementEventMap[K]) => void, options?: AddEventListenerOptions): void => {
      target.addEventListener(type, handler as EventListener, options);
      this.cleanup.push(() => target.removeEventListener(type, handler as EventListener, options));
    };

    on(dom, 'contextmenu', (e) => e.preventDefault());
    on(dom, 'pointerdown', (e) => {
      if (e.button > 2) return;
      dom.setPointerCapture(e.pointerId);
      const orbit = e.button !== 0 || e.ctrlKey || e.shiftKey || e.metaKey;
      this.drag = { mode: orbit ? 'orbit' : 'pan', anchor: orbit ? null : this.groundAt(e.clientX, e.clientY), lastX: e.clientX, lastY: e.clientY, moved: 0 };
    });
    on(dom, 'pointermove', (e) => {
      const drag = this.drag;
      if (!drag) return;
      const dx = e.clientX - drag.lastX;
      const dy = e.clientY - drag.lastY;
      drag.lastX = e.clientX;
      drag.lastY = e.clientY;
      drag.moved += Math.abs(dx) + Math.abs(dy);
      if (drag.moved < 4) return;
      if (drag.mode === 'orbit') {
        this.userMoved();
        this.goal.bearing -= dx * 0.0055;
        this.goal.tilt -= dy * 0.0045;
        this.clampGoal();
        this.bearing = this.goal.bearing;
        this.tilt = this.goal.tilt;
        this.apply();
        return;
      }
      if (!drag.anchor) return;
      // Slide the world so the grabbed ground point stays under the cursor.
      const now = this.groundAt(e.clientX, e.clientY);
      if (!now) return;
      this.goal.x += drag.anchor.x - now.x;
      this.goal.y += -(drag.anchor.z - now.z);
      this.clampGoal();
      this.x = this.goal.x;
      this.y = this.goal.y;
      this.apply();
      this.userPanned();
    });
    const end = (e: PointerEvent): void => {
      const drag = this.drag;
      this.drag = null;
      if (dom.hasPointerCapture(e.pointerId)) dom.releasePointerCapture(e.pointerId);
      if (drag && drag.moved < 4 && e.button === 0 && e.type === 'pointerup') this.onClick?.(e.clientX, e.clientY);
    };
    on(dom, 'pointerup', end);
    on(dom, 'pointercancel', end);

    on(
      dom,
      'wheel',
      (e) => {
        e.preventDefault();
        this.userMoved();
        const scale = Math.exp(THREE.MathUtils.clamp(e.deltaY, -240, 240) * (e.ctrlKey ? 0.012 : 0.0016));
        const before = this.goal.distance;
        const after = THREE.MathUtils.clamp(before * scale, MIN_DISTANCE, MAX_DISTANCE);
        const point = this.follow ? null : this.groundAt(e.clientX, e.clientY);
        this.zoomToCursor = !!point;
        if (point) {
          // The ray is from the displayed view. Each wheel event can arrive
          // before the last has settled, so scale its offset per metre.
          const shift = (before - after) / this.distance;
          this.goal.x += (point.x - this.x) * shift;
          this.goal.y += (-point.z - this.y) * shift;
        }
        this.goal.distance = after;
        this.stiffness = 12;
        this.clampGoal();
      },
      { passive: false },
    );

    on(window, 'keydown', (e) => {
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      this.keys.add(e.code);
    });
    on(window, 'keyup', (e) => {
      this.keys.delete(e.code);
    });
    on(window, 'blur', () => this.keys.clear());
  }
}
