// One batch each for stop bars, steelwork and illuminated lenses. Only a change in a simulated
// signal updates the lens colours. The housing faces the driver, not the camera.
import * as THREE from 'three';
import type { Roads } from '../../shared/layout.ts';
import type { PierColumn } from '../../shared/piers.ts';
import { AMBER, GREEN, RED } from '../../sim/behaviour/driving/signals.ts';
import type { RoadNet } from '../../sim/roads/net.ts';
import type { Signals } from '../../sim/roads/signals.ts';
import { MeshBuilder, box, rgb, type RGB } from '../builder.ts';
import { mastTop, signalSites, type Mast, type SignalSite } from '../road-signal-sites.ts';
import { ORDER, decalMaterial, decalMesh, solidMesh } from '../static/common.ts';
import type { CutAway } from '../static/cut-away.ts';

const STEEL = rgb(0x919899), COLLAR = rgb(0x555f63), BACK = rgb(0x24282b), HOOD = rgb(0x141a1e);
const STRIPE = rgb(0xf3f1e8), BORDER = rgb(0xe3ad40);
// California MUTCD 4E.02, 12-inch circular indications. Consecutive rings follow the order of
// the simulation's green, amber and red, from bottom to top.
const RADIUS = 0.1524;
const SIDES = 12;
const ACTIVE = [rgb(0x13ff92), rgb(0xffbe10), rgb(0xff2922)];
const IDLE = [rgb(0x0a241e), rgb(0x2f2416), rgb(0x361518)];

type XYZ = [number, number, number];

/** A tapered steel tube between two points, with a closed tip. */
function tube(b: MeshBuilder, start: XYZ, end: XYZ, r0: number, r1: number, colour: RGB): void {
  const axis = new THREE.Vector3(...end).sub(new THREE.Vector3(...start)).normalize();
  const a = new THREE.Vector3(0, 0, 1);
  if (Math.abs(axis.z) > 0.9) a.set(1, 0, 0);
  const u = a.cross(axis).normalize();
  const v = new THREE.Vector3().crossVectors(axis, u);
  const ring = (point: XYZ, radius: number) => {
    const out: number[] = [];
    for (let i = 0; i < 8; i += 1) {
      const t = i * Math.PI / 4, c = Math.cos(t), s = Math.sin(t);
      const x = u.x * c + v.x * s, y = u.y * c + v.y * s, z = u.z * c + v.z * s;
      out.push(b.vertex(point[0] + x * radius, point[1] + y * radius, point[2] + z * radius, x, y, z, colour));
    }
    return out;
  };
  const bottom = ring(start, r0), top = ring(end, r1);
  for (let i = 0; i < top.length; i += 1) {
    const k = (i + 1) % top.length;
    b.quad(bottom[i], bottom[k], top[k], top[i]);
    if (i > 0 && k) b.tri(top[0], top[i], top[k]);
  }
}

function hardware(b: MeshBuilder, lenses: MeshBuilder, mast: Mast): void {
  const { foot, rx, ry, heads, bottom } = mast;
  const { x, y, h } = foot;
  const heading = Math.atan2(rx, -ry);
  const arm = bottom + 0.87;
  const reach = heads[heads.length - 1] + 0.32;
  tube(b, [x, y, h - 0.04], [x, y, h + 0.23], 0.183, 0.158, COLLAR);
  tube(b, [x, y, h + 0.2], [x, y, mastTop(mast)], 0.136, 0.089, STEEL);
  tube(b, [x, y, arm - 0.16], [x, y, arm + 0.16], 0.15, 0.15, COLLAR);
  if (!mast.roadside) tube(b, [x, y, arm], [x - rx * reach, y - ry * reach, arm], 0.111, 0.058, STEEL);
  for (const d of heads) {
    // Backplate with a reflective border and the three-section housing in front of the beam.
    const px = x - rx * d, py = y - ry * d;
    box(b, px + ry * 0.10, py - rx * 0.10, bottom, bottom + 1.36, 0.06, 0.30, heading, BORDER, BORDER);
    box(b, px + ry * 0.19, py - rx * 0.19, bottom + 0.035, bottom + 1.325, 0.06, 0.265, heading, BACK, BACK);
    box(b, px + ry * 0.29, py - rx * 0.29, bottom + 0.075, bottom + 1.285, 0.117, 0.205, heading, HOOD, BACK);
    for (const light of [GREEN, AMBER, RED]) {
      const z = bottom + 0.28 + 0.4 * light;
      const cx = px + ry * 0.413, cy = py - rx * 0.413;
      const centre = lenses.vertex(cx, cy, z, ry, -rx, 0, IDLE[light]);
      let inner = -1, outer = -1;
      for (let i = 0; i < SIDES; i += 1) {
        const t = i * 2 * Math.PI / SIDES, c = Math.cos(t), s = Math.sin(t);
        const r = lenses.vertex(cx + rx * c * RADIUS, cy + ry * c * RADIUS, z + s * RADIUS, ry, -rx, 0, IDLE[light]);
        lenses.tri(centre, r, i === SIDES - 1 ? centre + 1 : r + 1);
        // A short visor shields the upper half without hiding the light at driver eye height.
        if (i > SIDES / 2) continue;
        const rim = (depth: number) => b.vertex(cx + rx * c * 0.179 + ry * depth, cy + ry * c * 0.179 - rx * depth, z + s * 0.179, rx * c, ry * c, s, BACK);
        const a = rim(-0.015), q = rim(0.16);
        if (i) b.quad(inner, a, q, outer);
        inner = a;
        outer = q;
      }
    }
  }
}

export class RoadSignals {
  readonly group = new THREE.Group();
  readonly sites: SignalSite[];
  private readonly lenses: THREE.BufferAttribute;
  private readonly shown: Int8Array;

  constructor(roads: Roads, net: RoadNet, cut?: CutAway, supports?: readonly PierColumn[]) {
    this.group.name = 'road-signals';
    this.sites = signalSites(roads, net, supports);
    this.shown = new Int8Array(this.sites.length).fill(-1);
    const lines = new MeshBuilder(), steel = new MeshBuilder(), lenses = new MeshBuilder();
    for (const { link, segment, line, mast } of this.sites) {
      lines.mark = cut?.over.segments.get(link.edge)?.[segment] ?? 0;
      for (const [k, { points }] of line.entries()) {
        for (const [i, p] of points.entries()) {
          const v = lines.vertex(p.x, p.y, p.h + 0.008, 0, 0, 1, STRIPE);
          if (k && i) lines.quad(v - points.length, v, v - 1, v - points.length - 1);
        }
      }
      if (!mast) continue;
      steel.mark = lenses.mark = cut?.over.segments.get(mast.edge)?.[mast.segment] ?? 0;
      hardware(steel, lenses, mast);
    }
    const bars = decalMesh(lines, ORDER.paint, decalMaterial(), 'road-stop-bars');
    const masts = solidMesh(steel, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.65, metalness: 0.22, side: THREE.DoubleSide }), 'road-signal-masts');
    const faces = solidMesh(lenses, new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false }), 'road-signal-lenses', false);
    this.lenses = faces.geometry.getAttribute('color') as THREE.BufferAttribute;
    this.lenses.setUsage(THREE.DynamicDrawUsage);
    this.group.add(bars, masts, faces);
    cut?.twin(bars, lines);
    cut?.twin(masts, steel);
    cut?.twin(faces, lenses);
  }

  /** A reset replaces the simulation and its signal cycles. The map's links stay in the same order. */
  update(signals: Signals, cameraDistance: number): void {
    this.group.visible = cameraDistance <= 2400;
    if (!this.group.visible) return;
    let first = 0, changed = false;
    for (let i = 0; i < this.sites.length; i += 1) {
      const { link, mast } = this.sites[i];
      if (!mast) continue;
      const light = signals.light(link);
      const end = first + mast.heads.length * 3 * (SIDES + 1);
      if (this.shown[i] !== light) {
        this.shown[i] = light;
        changed = true;
        for (let k = first; k < end; k += SIDES + 1) {
          const lamp = ((k - first) / (SIDES + 1)) % 3;
          const c = lamp === light ? ACTIVE[lamp] : IDLE[lamp];
          for (let v = k; v <= k + SIDES; v += 1) this.lenses.setXYZ(v, c[0], c[1], c[2]);
        }
      }
      first = end;
    }
    if (changed) this.lenses.needsUpdate = true;
  }
}
