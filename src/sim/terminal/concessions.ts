import { hourOfDay, secondsOfDay } from '../behaviour/time/day.ts';
import { CONFIG } from '../config.ts';
import type { Rng } from '../rng.ts';
import { DAY } from '../schedule.ts';
import type { Place } from './plan.ts';

type OutletKind = 'shop' | 'food';
type Category = keyof typeof CONFIG.concessions.rentBps;

interface Outlet {
  id: number;
  kind: OutletKind;
  category: Category;
  area: string;
  capacity: number;
  stock: number;
  lastDelivery: number;
}

export interface ConcessionSummary {
  outlets: number;
  /** Open and staffed, including outlets temporarily sold out. */
  open: number;
  soldOut: number;
  stock: number;
  /** Stock at the start, before any truck unloads. */
  openingStock: number;
  unitsSold: number;
  unitsDelivered: number;
  /** Concourse delivery loads received since the start. */
  deliveries: number;
  /** Gross sales in dollars. Percentage rent is included, never added on top. */
  revenue: number;
  sales: Record<Category, number>;
  estimatedRent: number;
}

const settings = CONFIG.concessions;

export function tradingHours(now: number): boolean {
  const hour = hourOfDay(now);
  return hour >= CONFIG.staff.shopsOpen[0] && hour < CONFIG.staff.shopsOpen[1];
}

/** At startup a run due exactly now is still to unload. */
function nextDelivery(now: number, starting = false): number {
  const midnight = now - secondsOfDay(now);
  for (const hour of settings.deliveryHours) {
    const at = midnight + hour * 3600;
    if (at > now || (starting && at === now)) return at;
  }
  return midnight + DAY + settings.deliveryHours[0] * 3600;
}

export class Concessions {
  private readonly outlets = new Map<number, Outlet>();
  private readonly routes = new Map<string, Outlet[]>();
  private readonly rng: Rng;
  private nextDelivery: number;
  private deliveries = 0;
  private unitsDelivered = 0;
  private unitsSold = 0;
  private readonly cents: Record<Category, number> = { food: 0, retail: 0, dutyFree: 0 };
  private openingStock = 0;

  constructor(places: readonly (Pick<Place, 'id' | 'kind' | 'area' | 'size'> & { name?: string })[], rng: Rng, now: number) {
    this.rng = rng;
    this.nextDelivery = nextDelivery(now, true);
    for (const place of places) {
      if (place.kind !== 'food' && place.kind !== 'shop') continue;
      const sizes = settings[place.kind];
      const capacity = Math.round(Math.max(sizes.minCapacity, Math.min(sizes.maxCapacity, place.size * sizes.unitsPerSquareMetre)));
      const stock = Math.round(capacity * rng.range(...settings.openingFill));
      // A retailer can also run duty-paid stores. Only classify a duty-free
      // shop as such when the mapped outlet explicitly identifies itself.
      const category = place.kind === 'food' ? 'food' : /\bduty[ -]free\b/i.test(place.name ?? '') ? 'dutyFree' : 'retail';
      const outlet: Outlet = { id: place.id, kind: place.kind, category, area: place.area, capacity, stock, lastDelivery: -Infinity };
      this.openingStock += stock;
      this.outlets.set(place.id, outlet);
      const route = this.routes.get(place.area) ?? [];
      route.push(outlet);
      this.routes.set(place.area, route);
    }
  }

  /** The receiving dock sends the least stocked outlets in each concourse their top-ups first. */
  advance(now: number): void {
    while (now >= this.nextDelivery) {
      for (const outlets of this.routes.values()) {
        // Two equally empty shops take turns, even when the first shop sells its entire delivery.
        outlets.sort((a, b) => a.stock / a.capacity - b.stock / b.capacity || a.lastDelivery - b.lastDelivery || a.id - b.id);
        let remaining: number = settings.unitsPerLoad;
        for (const outlet of outlets) {
          const units = Math.min(remaining, outlet.capacity - outlet.stock);
          outlet.stock += units;
          if (units) outlet.lastDelivery = this.nextDelivery;
          remaining -= units;
          if (!remaining) break;
        }
        const received = settings.unitsPerLoad - remaining;
        if (received) {
          this.deliveries += 1;
          this.unitsDelivered += received;
        }
      }
      this.nextDelivery = nextDelivery(this.nextDelivery);
    }
  }

  canServe(id: number, size: number, now: number, staffed: boolean): boolean {
    return staffed && tradingHours(now) && Number.isSafeInteger(size) && size > 0 && (this.outlets.get(id)?.stock ?? 0) >= size;
  }

  /** A party checks out together. Charge it only for items actually taken from a staffed shop. */
  sell(id: number, size: number, now: number, staffed: boolean): { area: string; cents: number } | null {
    if (!this.canServe(id, size, now, staffed)) return null;
    const outlet = this.outlets.get(id)!;
    const [low, high] = settings[outlet.kind].dollars;
    const cents = size * Math.round(this.rng.range(low, high) * 100);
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
    const { food, retail, dutyFree } = this.cents;
    const rent = settings.rentBps;
    // Round once at the end of the period. Rounding each coffee separately
    // biases what the lease earns over thousands of sales.
    const rentCents = Math.round((food * rent.food + retail * rent.retail + dutyFree * rent.dutyFree) / 10_000);
    return {
      outlets: this.outlets.size, open, soldOut, stock, openingStock: this.openingStock,
      unitsSold: this.unitsSold, unitsDelivered: this.unitsDelivered, deliveries: this.deliveries,
      revenue: (food + retail + dutyFree) / 100, estimatedRent: rentCents / 100,
      sales: { food: food / 100, retail: retail / 100, dutyFree: dutyFree / 100 },
    };
  }
}
