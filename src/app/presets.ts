// Named camera views. The number keys 1 to 9 go to the first nine in this order.

import type { Transit } from '../sim/transit/trains.ts';
import type { CameraView } from '../render/camera.ts';

export interface Preset {
  id: string;
  label: string;
  view: CameraView;
}

export const PRESETS: Preset[] = [
  { id: 'overview', label: 'Overview', view: { x: -205, y: -40, distance: 4230, bearing: 349, tilt: 44 } },
  { id: 'terminals', label: 'Terminals', view: { x: -1130, y: -410, distance: 1750, bearing: 28, tilt: 50 } },
  { id: 'international', label: 'International', view: { x: -1420, y: -400, distance: 720, bearing: 78, tilt: 56 } },
  { id: 'arrivals', label: '28 arrivals', view: { x: 1250, y: -690, distance: 1500, bearing: 298, tilt: 74 } },
  { id: 'departures', label: '01 departures', view: { x: -520, y: -1180, distance: 1150, bearing: 28, tilt: 70 } },
  { id: 'crossing', label: 'Runway crossing', view: { x: 70, y: 40, distance: 1500, bearing: 345, tilt: 55 } },
  { id: 'tower', label: 'Tower', view: { x: -780.7, y: -342.1, h: 43.5, distance: 104, bearing: 134, tilt: 80 } },
  { id: 'highway', label: 'US-101', view: { x: -1950, y: -700, distance: 950, bearing: 335, tilt: 62 } },
  { id: 'interchange', label: 'I-380', view: { x: -2250, y: 1650, distance: 1500, bearing: 10, tilt: 52 } },
  { id: 'gates', label: 'Gates', view: { x: -1270, y: 160, distance: 300, bearing: 110, tilt: 58 } },
  { id: 'airtrain', label: 'AirTrain', view: { x: -842, y: -235, h: 21.5, distance: 40, bearing: 245, tilt: 80 } },
  { id: 'longhaul', label: 'Long-haul', view: { x: -1560, y: -40, distance: 460, bearing: 240, tilt: 56 } },
  { id: 'cabin', label: 'Cabins', view: { x: -1270, y: 160, distance: 300, bearing: 110, tilt: 58 } },
];

/** Keep both 28 thresholds clear of the minimap on a narrower desktop. */
export function overviewView(view: CameraView, aspect: number): CameraView {
  return { ...view, distance: view.distance * Math.max(1, 1.6 / aspect) };
}

/** Frame a live AirTrain beside the platform, preferring a loaded train with time to board.
 * A fixed view of the closed Terminal 3 stop could sit empty for minutes. */
export function airTrainView(transit: Transit, now: number, fallback: CameraView): CameraView {
  let best = -Infinity, view = fallback;
  for (const train of transit.trains) {
    const route = transit.routes[train.route];
    if (route.kind !== 'airtrain' || train.awayUntil >= 0) continue;
    const pose = { x: 0, y: 0, z: 0, heading: 0, visible: false };
    transit.carPose(train, Math.floor(route.cars / 2), pose);
    if (!pose.visible) continue;
    const stopped = train.doorsUntil - now > 3;
    const score = (stopped ? 100 : 0) + (train.load ? 50 : 0) + Math.min(train.load, 30) + (stopped ? train.doorsUntil - now : -train.v);
    if (score <= best) continue;
    best = score;
    const offset = route.cars % 2 ? 0 : route.carLength / 2;
    view = {
      x: pose.x + Math.cos(pose.heading) * offset, y: pose.y + Math.sin(pose.heading) * offset,
      h: pose.z + 1.5, bearing: -pose.heading * 180 / Math.PI - 8,
      distance: fallback.distance, tilt: stopped ? fallback.tilt : 67,
    };
  }
  return view;
}

export function presetById(id: string): Preset | undefined {
  return PRESETS.find((p) => p.id === id);
}
