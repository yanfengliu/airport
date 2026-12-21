import { Vector3 } from 'three';
import { RunwayContact } from './dynamic/runway-contact.ts';
import type { prepareFleet } from './dynamic/aircraft-layer.ts';
import { readArchive } from '../shared/archive.ts';
import type { CityLifePlan } from '../shared/city-life.ts';
import type { ParkedCar } from '../shared/parking.ts';
import type { StreetPedestrianPlan } from '../shared/street-pedestrians.ts';
import { modelFrom, type Models, type prepareModel } from './models/library.ts';
import { MeshBuilder } from './builder.ts';
import type { signalMeshes } from './dynamic/road-signals.ts';
import { RoadContact } from './dynamic/road-contact.ts';
import type { SignalSite } from './road-signal-sites.ts';
import type { parkingPlan } from './static/parked-cars.ts';
import type { bakeBase, StreetScene } from './world.ts';

/** A signal's link belongs to the live simulation. Only its index crosses the wire. */
export interface Scenery {
  contact: RoadContact;
  hardware: ReturnType<typeof signalMeshes>;
  signals: (Omit<SignalSite, 'link'> & { link: number })[];
  parking: ReturnType<typeof parkingPlan>;
  cars: ParkedCar[];
  streets: StreetScene;
  pedestrians: StreetPedestrianPlan;
  city: CityLifePlan;
}

export const sceneryClasses = [Object, MeshBuilder, RoadContact, RunwayContact, Vector3];

export function readScenery(bytes: ArrayBuffer): Scenery {
  const { root, checksum, callbacks } = readArchive(bytes, sceneryClasses);
  const data = root as Scenery;
  if (callbacks.length || !(data.streets.roads.casing instanceof MeshBuilder) ||
      data.signals.length + data.cars.length !== checksum) throw new Error('Invalid scenery');
  return data;
}

export interface Library {
  models: ReturnType<typeof prepareModel>[];
  fleet: ReturnType<typeof prepareFleet>;
  base: ReturnType<typeof bakeBase>;
}

export function readLibrary(bytes: ArrayBuffer): { models: Models; base: Library['base']; fleet: Library['fleet'] } {
  const { root, checksum, callbacks } = readArchive(bytes, sceneryClasses);
  const { models, base, fleet } = root as Library;
  if (callbacks.length || !(fleet instanceof Map) || !checksum || models.length !== checksum || !(base.ground.solid instanceof MeshBuilder)) throw new Error('Invalid model library');
  return { models: new Map(models.map(m => [m.info.id, modelFrom(m)])), base, fleet };
}
