import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { MeshBuilder } from '../../src/render/builder.ts';
import { modelFrom, prepareModel, type ModelInfo } from '../../src/render/models/library.ts';
import { signalSites } from '../../src/render/road-signal-sites.ts';
import { sceneryClasses, type Scenery } from '../../src/render/scenery.ts';
import { parkingLines } from '../../src/render/static/parked-cars.ts';
import { bakeStreets, restoreKit } from '../../src/render/world.ts';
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

export function prepareLibrary(root: string): Uint8Array {
  const models = readModels(root);
  return writeArchive(models, [Object], models.length);
}

export function prepareScenery(root: string): Uint8Array {
  const layout = layoutFrom(name => JSON.parse(readFileSync(join(root, 'public/data', name + '.json'), 'utf8')));
  const models = new Map(readModels(root).map(data => [data.info.id, modelFrom(data)]));
  const signals = signalSites(layout.roads, new RoadNet(layout.roads), viaductColumns(layout));
  const streets = bakeStreets(layout, models, signals);
  const kit = restoreKit(layout, streets)!;
  const spaces = [...parkingLots(layout), ...garageRoofs(layout, kit.placements, kit.replaced)];
  const data: Scenery = {
    signals: signals.map(({ link, ...site }) => ({ ...site, link: link.id })),
    parking: parkingLines(spaces),
    cars: [...parkedCars(spaces), ...streets.residential.drivewayCars],
    streets,
    pedestrians: planStreetPedestrians(layout),
    city: planCityLife(streets.residential.activitySpots, streets.venues.venues),
  };
  return writeArchive(data, sceneryClasses, data.signals.length + data.cars.length, [], item => {
    if (item instanceof MeshBuilder) item.seal();
  });
}
