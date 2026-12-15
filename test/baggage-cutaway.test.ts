import type { InstancedMesh } from 'three';
import { describe, expect, it } from 'vitest';
import { BaggageLogisticsLayer } from '../src/render/dynamic/baggage-logistics-layer.ts';
import { arrivalsFootprint } from '../src/render/static/arrivals-floor.ts';
import { CONFIG } from '../src/sim/config.ts';
import { Rng } from '../src/sim/rng.ts';
import { Sim } from '../src/sim/sim.ts';
import { BaggageLogistics } from '../src/sim/terminal/baggage-logistics.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';
import { loadModelsFromDisk } from './helpers/models.ts';

const layout = loadLayoutFromDisk();
const { plan, baggageLogistics: { network }, fittings } = new Sim(layout, { seed: 7, startTime: 12 * 3600, roads: false, people: true }).terminals!;
const models = loadModelsFromDisk(['baggage-tug-fb69f7', 'baggage-cart-b1bb82', 'ramp-baggage-handler', 'spinner-suitcase-1a55f1']);
const scene = () => new BaggageLogistics(network, new Rng(7), () => undefined, () => '', 0);

describe('baggage cutaways', () => {
  it('keeps a tug, its hitched load and driver together where the public floor cuts the train', () => {
    const log = scene();
    log.onInboundClaimBag(9214, 1, 7, 1, 200);
    log.step(1);
    log.step(1.5);
    const tug = log.tugs()[0];
    expect(tug.visible).toBe(true);
    // Measured under T1 claim B, looking past #3 at #4, noon run on seed 7.
    tug.phase = 'unloadingAtDock';
    tug.px = tug.x = -1022.41;
    tug.py = tug.y = -521.79;
    tug.pcartX = tug.cartX = -1026.11;
    tug.pcartY = tug.cartY = -521.74;
    tug.h = tug.ph = tug.cartH = tug.pcartH = 0;
    const lower = arrivalsFootprint(layout.terminals, plan);
    const floor = (x: number, y: number) => lower.contains(x, y) ? plan.levelHeightAt('arrivals', x, y) : null;
    expect(floor(tug.x, tug.y)).toBe(0.6);
    expect(floor(tug.cartX, tug.cartY)).toBe(0.6);
    const layer = new BaggageLogisticsLayer(models);
    const count = (name: string) => (layer.group.getObjectByName(name) as InstancedMesh).count;
    function check(drawn: boolean, alpha = 0.5) {
      layer.update(log, alpha, 20, 1.5);
      expect(count('logistics-tugs')).toBe(Number(drawn));
      expect(count('logistics-carts') > 0).toBe(drawn);
      expect(layer.positionOfWorker(tug.driverId) !== null).toBe(drawn);
      expect(layer.positionOfBag(9214) !== null).toBe(drawn);
    }
    layer.setInside('arrivals', floor);
    check(false);
    layer.setInside('baggage');
    check(true);
    tug.phase = 'driving';
    layer.setInside('off');
    check(true);
    layer.setInside('arrivals', () => 7.2); // Below a raised gallery
    check(true);
    layer.setInside('arrivals', () => null); // Service road opening
    check(true);
    layer.setInside('arrivals', x => x < -1025 ? 0.6 : null); // Only the trailer crosses
    check(false);
    tug.cartH = 0.6;
    check(false, 0.5);
    check(true, 1);
  });

  it('shows a case publicly only on the final conveyor segment and follows it from each private feed', () => {
    const log = scene();
    const layer = new BaggageLogisticsLayer(models);
    const feed = 200;
    expect(network.claimIntakes).toHaveLength(fittings.carousels.length);
    expect(network.claimIntakes.length).toBeGreaterThan(0);
    for (const { carousel } of network.claimIntakes) {
      log.onInboundClaimBag(100 + carousel, 1, carousel, 1, feed);
      log.onClaimFed(100 + carousel, feed);
    }
    // The same elapsed fraction can leave a bag under a hood at one belt and out in a
    // private aisle at another. Compare each transfer with the actual hood geometry.
    const duration = CONFIG.baggageLogistics.intakeBeltSeconds;
    const before = new Set<number>(), under = new Set<number>();
    for (const remaining of [3, 1, 0.75, 0.5, 0.3]) {
      const now = feed - remaining;
      log.step(now);
      layer.setInside('baggage');
      layer.update(log, 1, 20, now);
      expect(layer.drawnBags().count).toBe(network.claimIntakes.length);
      layer.setInside('arrivals', () => null);
      if (remaining === 1) {
        layer.update(log, 0, 20, now);
        expect(layer.drawnBags().count).toBe(0); // Interpolation still on the private run
      }
      layer.update(log, 1, 20, now);
      for (const { carousel, feeder } of network.claimIntakes) {
        const id = 100 + carousel;
        const rear = feeder.pts.at(-2)!, entry = feeder.pts.at(-1)!;
        const length = Math.hypot(entry.x - rear.x, entry.y - rear.y, entry.h - rear.h);
        const visible = remaining * feeder.length / duration <= length;
        expect(layer.positionOfBag(id) !== null, `belt ${carousel}, ${remaining}s`).toBe(visible);
        expect(log.plannedPathForBag(id)?.floorHint).toBe(visible ? 'arrivals' : 'baggage');
        (visible ? under : before).add(carousel);
      }
    }
    expect(before.size).toBe(fittings.carousels.length);
    expect(under.size).toBe(fittings.carousels.length);
    log.step(feed);
    layer.update(log, 1, 20, feed);
    expect(layer.drawnBags().count).toBe(0);
    for (const { carousel } of network.claimIntakes) expect(log.bag(100 + carousel)?.stage).toBe('claimHandedOff');
  });
});
