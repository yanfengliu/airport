import { hourOfDay, secondsOfDay } from '../behaviour/time/day.ts';
import { CONFIG } from '../config.ts';
import type { Rng } from '../rng.ts';
import { DAY } from '../schedule.ts';
import type { Place } from './plan.ts';

export type OutletKind = 'shop' | 'food';
export type Category = keyof typeof CONFIG.concessions.rentBps;
export type OfferTier = keyof typeof CONFIG.concessions.tiers;

interface Outlet {
  id: number;
  kind: OutletKind;
  category: Category;
  tier: OfferTier;
  area: string;
  floor: number;
  x: number;
  y: number;
  capacity: number;
  stock: number;
  lastDelivery: number;
}

interface Cart {
  ready: number;
}

interface Depot {
  key: string;
  outlets: Outlet[];
  depot: Outlet;
  carts: Cart[];
}

interface DropEvent {
  at: number;
  outlet: Outlet;
  units: number;
  dispatchedAt: number;
}

export interface ConcessionSummary {
  outlets: number;
  /** Open and staffed, including outlets temporarily sold out. */
  open: number;
  soldOut: number;
  stock: number;
  /** Stock at the start, before any cart unloads. */
  openingStock: number;
  /** Units currently loaded onto carts en route to shelves (not yet unloaded). */
  inTransit: number;
  /** Supply carts currently away from their concourse depot on a restock run. */
  activeCarts: number;
  unitsSold: number;
  unitsDelivered: number;
  /** Concourse supply-cart loads dispatched since the start. */
  deliveries: number;
  /** Gross sales in dollars. Percentage rent is included, never added on top. */
  revenue: number;
  sales: Record<Category, number>;
  estimatedRent: number;
}

const settings = CONFIG.concessions;
const restock = settings.restock;

export function tradingHours(now: number): boolean {
  const hour = hourOfDay(now);
  return hour >= CONFIG.staff.shopsOpen[0] && hour < CONFIG.staff.shopsOpen[1];
}

/** Classify a mapped concession into its accounting category and pricing/appeal tier. */
export function classifyOutlet(kind: OutletKind, name = ''): { category: Category; tier: OfferTier } {
  if (kind === 'food') {
    if (/coffee|caff|cafe|juice|pinkberry|farley|illy|ritual/i.test(name)) return { category: 'food', tier: 'drinks' };
    if (/brew|uncork|vino|pub|grill|clubhouse|cora|fillmore|bourbon|sweet maple/i.test(name)) return { category: 'food', tier: 'restaurant' };
    return { category: 'food', tier: 'counter' };
  }
  // A retailer can also run duty-paid stores. Only classify a duty-free
  // shop as such when the mapped outlet explicitly identifies itself.
  if (/\bduty[ -]free\b/i.test(name)) return { category: 'dutyFree', tier: 'duty' };
  if (/burberry|gucci|coach|johnston & murphy|watches/i.test(name)) return { category: 'retail', tier: 'luxury' };
  if (/sunglass|NYS collection|cosmetics|kiehl|occitane|inmotion|istore|brookstone|DFS|lego/i.test(name)) return { category: 'retail', tier: 'specialty' };
  if (/chocolat|book|reading room|16th & dolores|san franpsycho|we are sfc|chalo|departures|pack n go|fireworks|pearl|foggy/i.test(name)) return { category: 'retail', tier: 'gifts' };
  return { category: 'retail', tier: 'essentials' };
}

/** At startup a run due exactly now is still to dispatch. */
function nextDelivery(now: number, starting = false): number {
  const midnight = now - secondsOfDay(now);
  for (const hour of settings.deliveryHours) {
    const at = midnight + hour * 3600;
    if (at > now || (starting && at === now)) return at;
  }
  return midnight + DAY + settings.deliveryHours[0] * 3600;
}

function walkMetres(a: Outlet, b: Outlet): number {
  return restock.detourFactor * Math.hypot(a.x - b.x, a.y - b.y);
}

export class Concessions {
  private readonly outlets = new Map<number, Outlet>();
  private readonly depots: Depot[] = [];
  private readonly enroute = new Map<number, number>();
  private readonly drops: DropEvent[] = [];
  private readonly rng: Rng;
  private nextDelivery: number;
  private deliveries = 0;
  private unitsDelivered = 0;
  private inTransit = 0;
  private unitsSold = 0;
  private readonly cents: Record<Category, number> = { food: 0, retail: 0, dutyFree: 0 };
  private openingStock = 0;

  constructor(
    places: readonly (Pick<Place, 'id' | 'kind' | 'area' | 'size'> & { name?: string; floor?: number; x?: number; y?: number })[],
    rng: Rng,
    now: number,
  ) {
    this.rng = rng;
    this.nextDelivery = nextDelivery(now, true);
    const groups = new Map<string, Outlet[]>();
    for (const place of places) {
      if (place.kind !== 'food' && place.kind !== 'shop') continue;
      const sizes = settings[place.kind];
      const capacity = Math.round(Math.max(sizes.minCapacity, Math.min(sizes.maxCapacity, place.size * sizes.unitsPerSquareMetre)));
      const stock = Math.round(capacity * rng.range(...settings.openingFill));
      const { category, tier } = classifyOutlet(place.kind, place.name ?? '');
      const floor = place.floor ?? 0;
      const outlet: Outlet = {
        id: place.id,
        kind: place.kind,
        category,
        tier,
        area: place.area,
        floor,
        x: place.x ?? 0,
        y: place.y ?? 0,
        capacity,
        stock,
        lastDelivery: -Infinity,
      };
      this.openingStock += stock;
      this.outlets.set(place.id, outlet);
      const key = `${place.area}:${floor}`;
      const list = groups.get(key) ?? [];
      list.push(outlet);
      groups.set(key, list);
    }
    for (const [key, group] of groups) {
      // Depot medoid: the outlet minimizing total walking distance to the rest of its concourse floor.
      const score = (o: Outlet) => group.reduce((s, other) => s + walkMetres(o, other), 0);
      const depot = [...group].sort((a, b) => score(a) - score(b) || a.id - b.id)[0];
      const carts = Array.from({ length: Math.ceil(group.length / restock.shopsPerCart) }, () => ({ ready: -Infinity }));
      this.depots.push({ key, outlets: group, depot, carts });
    }
  }

  hasOutlet(id: number): boolean {
    return this.outlets.has(id);
  }

  tierOf(id: number): OfferTier | undefined {
    return this.outlets.get(id)?.tier;
  }

  categoryOf(id: number): Category | undefined {
    return this.outlets.get(id)?.category;
  }

  /**
   * Process scheduled hourly cart dispatches and individual stop unloadings in strict chronological
   * order, including across coarse clock jumps and midnight boundaries.
   */
  advance(now: number): void {
    for (;;) {
      const nextDropAt = this.drops.length ? this.drops[0].at : Infinity;
      const nextEvent = Math.min(nextDropAt, this.nextDelivery);
      if (nextEvent > now) break;
      if (nextDropAt <= this.nextDelivery) {
        const drop = this.drops.shift()!;
        const reserved = this.enroute.get(drop.outlet.id) ?? 0;
        if (reserved > 0) {
          this.enroute.delete(drop.outlet.id);
          const units = Math.min(drop.units, drop.outlet.capacity - drop.outlet.stock);
          drop.outlet.stock += units;
          drop.outlet.lastDelivery = drop.dispatchedAt;
          this.unitsDelivered += units;
          this.inTransit -= drop.units;
        }
      } else {
        const at = this.nextDelivery;
        this.dispatchWave(at);
        this.nextDelivery = nextDelivery(at);
      }
    }
  }

  private dispatchWave(at: number): void {
    const maxCart = settings.unitsPerLoad;
    for (const { outlets, depot, carts } of this.depots) {
      // Reserve each shop at most once across active carts; skip trivial top-ups below minDrop.
      const avail = outlets.filter((o) => !this.enroute.has(o.id) && o.capacity - o.stock >= restock.minDrop);
      if (!avail.length) continue;
      avail.sort((a, b) => a.stock / a.capacity - b.stock / b.capacity || a.lastDelivery - b.lastDelivery || a.id - b.id);
      for (const cart of carts) {
        if (cart.ready > at || !avail.length) continue;
        let units = 0;
        const assigned: { outlet: Outlet; units: number }[] = [];
        for (let i = 0; i < avail.length && assigned.length < restock.maxStops; i += 1) {
          const o = avail[i];
          const n = Math.min(maxCart, o.capacity - o.stock);
          if (units > 0 && units + n > maxCart) continue;
          units += n;
          assigned.push({ outlet: o, units: n });
          avail.splice(i, 1);
          i -= 1;
          if (units === maxCart) break;
        }
        if (!assigned.length) continue;
        // Visit stops nearest-first from the depot medoid, tie-breaking by outlet id.
        let cur = depot;
        let elapsed = restock.prepSeconds;
        const pending = assigned.slice();
        while (pending.length) {
          pending.sort((a, b) => walkMetres(cur, a.outlet) - walkMetres(cur, b.outlet) || a.outlet.id - b.outlet.id);
          const stop = pending.shift()!;
          elapsed += Math.round(walkMetres(cur, stop.outlet) / restock.walkSpeed) + restock.stopOverheadSeconds + stop.units * restock.secondsPerUnit;
          cur = stop.outlet;
          this.enroute.set(stop.outlet.id, stop.units);
          this.inTransit += stop.units;
          this.insertDrop({ at: at + elapsed, outlet: stop.outlet, units: stop.units, dispatchedAt: at });
        }
        this.deliveries += 1;
        cart.ready = at + elapsed + Math.round(walkMetres(cur, depot) / restock.walkSpeed);
      }
    }
  }

  private insertDrop(event: DropEvent): void {
    let i = this.drops.length;
    while (i > 0 && this.drops[i - 1].at > event.at) i -= 1;
    this.drops.splice(i, 0, event);
  }

  canServe(id: number, size: number, now: number, staffed: boolean): boolean {
    return staffed && tradingHours(now) && Number.isSafeInteger(size) && size > 0 && (this.outlets.get(id)?.stock ?? 0) >= size;
  }

  /** A party checks out together. Charge one item per member in whole cents from the outlet's tier. */
  sell(id: number, size: number, now: number, staffed: boolean): { area: string; cents: number } | null {
    if (!this.canServe(id, size, now, staffed)) return null;
    const outlet = this.outlets.get(id)!;
    const { dollars: [low, high], power } = settings.tiers[outlet.tier];
    let cents = 0;
    for (let i = 0; i < size; i += 1) {
      cents += Math.round(100 * (low + (high - low) * this.rng.next() ** power));
    }
    outlet.stock -= size;
    this.unitsSold += size;
    this.cents[outlet.category] += cents;
    return { area: outlet.area, cents };
  }

  summary(now: number, staffed: (id: number) => boolean): ConcessionSummary {
    let open = 0;
    let soldOut = 0;
    let stock = 0;
    const trading = tradingHours(now);
    for (const outlet of this.outlets.values()) {
      stock += outlet.stock;
      if (!trading || !staffed(outlet.id)) continue;
      open += 1;
      if (!outlet.stock) soldOut += 1;
    }
    let activeCarts = 0;
    for (const depot of this.depots) {
      for (const cart of depot.carts) {
        if (cart.ready > now) activeCarts += 1;
      }
    }
    const { food, retail, dutyFree } = this.cents;
    const rent = settings.rentBps;
    // Round once at the end of the period. Rounding each coffee separately
    // biases what the lease earns over thousands of sales.
    const rentCents = Math.round((food * rent.food + retail * rent.retail + dutyFree * rent.dutyFree) / 10_000);
    return {
      outlets: this.outlets.size,
      open,
      soldOut,
      stock,
      openingStock: this.openingStock,
      inTransit: this.inTransit,
      activeCarts,
      unitsSold: this.unitsSold,
      unitsDelivered: this.unitsDelivered,
      deliveries: this.deliveries,
      revenue: (food + retail + dutyFree) / 100,
      estimatedRent: rentCents / 100,
      sales: { food: food / 100, retail: retail / 100, dutyFree: dutyFree / 100 },
    };
  }
}
