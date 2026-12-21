import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { MeshBuilder } from '../../src/render/builder.ts';
import { prepareFleet } from '../../src/render/dynamic/aircraft-layer.ts';
import { preparePanels } from '../../src/render/dynamic/joint-walls.ts';
import { BRIDGE_PARTS, JET_BRIDGE } from '../../src/render/static/bridges.ts';
import { signalMeshes } from '../../src/render/dynamic/road-signals.ts';
import { RoadContact } from '../../src/render/dynamic/road-contact.ts';
import { modelFrom, prepareModel, type ModelInfo } from '../../src/render/models/library.ts';
import { signalSites } from '../../src/render/road-signal-sites.ts';
import { sceneryClasses, type Library, type Scenery } from '../../src/render/scenery.ts';
import { parkingPlan } from '../../src/render/static/parked-cars.ts';
import { bakeBase, bakeStreets, restoreKit } from '../../src/render/world.ts';
import { planCityLife } from '../../src/shared/city-life.ts';
import { layoutFrom } from '../../src/shared/layout-from.ts';
import { garageRoofs } from '../../src/shared/garage-decks.ts';
import { parkingLots, parkedCars } from '../../src/shared/parking.ts';
import { viaductColumns } from '../../src/shared/piers.ts';
import { planStreetPedestrians } from '../../src/shared/street-pedestrians.ts';
import { RoadNet } from '../../src/sim/roads/net.ts';
import { writeArchive } from '../startup/encode.ts';

function readModels(root: string) {
  return ['', 'foundry'].flatMap(folder => {
    const dir = join(root, 'public/models', folder);
    const index = JSON.parse(readFileSync(join(dir, 'index.json'), 'utf8')) as { models: ModelInfo[] };
    return index.models.map(info => {
      const file = readFileSync(join(dir, info.file));
      return prepareModel(info, file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength));
    });
  });
}

function inputs(root: string) {
  const layout = layoutFrom(name => JSON.parse(readFileSync(join(root, 'public/data', name + '.json'), 'utf8')));
  const files = readModels(root);
  const models = new Map(files.map(data => [data.info.id, modelFrom(data)]));
  return { layout, files, models };
}

function seal(item: object): void {
  if (item instanceof MeshBuilder) item.seal();
}

export function prepareLibrary(root: string): Uint8Array {
  const { layout, files, models } = inputs(root);
  const panels: Library['panels'] = new Map();
  for (const fixed of [true, false]) {
    const id = fixed ? BRIDGE_PARTS.rotunda : BRIDGE_PARTS.cab;
    const source = models.get(id);
    if (source) panels.set(id, preparePanels(source.geometry, fixed ? JET_BRIDGE.linkFloor : JET_BRIDGE.cabFloor,
      fixed ? JET_BRIDGE.rotunda : JET_BRIDGE.drum, fixed));
  }
  const data: Library = { models: files, fleet: prepareFleet(models), base: bakeBase(layout, models), panels };
  return writeArchive(data, sceneryClasses, files.length, [], seal);
}

export function prepareScenery(root: string): Uint8Array {
  const { layout, models } = inputs(root);
  const signals = signalSites(layout.roads, new RoadNet(layout.roads), viaductColumns(layout));
  const streets = bakeStreets(layout, models, signals);
  const kit = restoreKit(layout, streets)!;
  const spaces = [...parkingLots(layout), ...garageRoofs(layout, kit.placements, kit.replaced)];
  const cars = [...parkedCars(spaces), ...streets.residential.drivewayCars];
  const data: Scenery = {
    contact: new RoadContact(layout.roads),
    hardware: signalMeshes(signals, streets.marks.segments),
    signals: signals.map(({ link, ...site }) => ({ ...site, link: link.id })),
    parking: parkingPlan(spaces, cars), cars,
    streets,
    pedestrians: planStreetPedestrians(layout),
    city: planCityLife(streets.residential.activitySpots, streets.venues.venues),
  };
  return writeArchive(data, sceneryClasses, data.signals.length + data.cars.length, [], seal);
}
