import { readArchive } from '../shared/archive.ts';
import type { CityLifePlan } from '../shared/city-life.ts';
import type { ParkedCar } from '../shared/parking.ts';
import type { StreetPedestrianPlan } from '../shared/street-pedestrians.ts';
import { modelFrom, type Models, type prepareModel } from './models/library.ts';
import { MeshBuilder } from './builder.ts';
import type { SignalSite } from './road-signal-sites.ts';
import type { parkingLines } from './static/parked-cars.ts';
import type { StreetScene } from './world.ts';

/** A signal's link belongs to the live simulation. Only its index crosses the wire. */
export interface Scenery {
  signals: (Omit<SignalSite, 'link'> & { link: number })[];
  parking: ReturnType<typeof parkingLines>;
  cars: ParkedCar[];
  streets: StreetScene;
  pedestrians: StreetPedestrianPlan;
  city: CityLifePlan;
}

export const sceneryClasses = [Object, MeshBuilder];

export function readScenery(bytes: ArrayBuffer): Scenery {
  const { root, checksum, callbacks } = readArchive(bytes, sceneryClasses);
  const data = root as Scenery;
  if (callbacks.length || !(data.streets.roads.casing instanceof MeshBuilder) ||
      data.signals.length + data.cars.length !== checksum) throw new Error('Invalid scenery');
  return data;
}

export function readLibrary(bytes: ArrayBuffer): Models {
  const { root, checksum, callbacks } = readArchive(bytes, [Object]);
  if (callbacks.length || !Array.isArray(root) || !checksum || root.length !== checksum) throw new Error('Invalid model library');
  return new Map(root.map((m: ReturnType<typeof prepareModel>) => [m.info.id, modelFrom(m)]));
}
