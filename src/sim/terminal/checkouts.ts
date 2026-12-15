import { CONFIG } from '../config.ts';
import type { Rng } from '../rng.ts';
import { tradingHours, type Concessions } from './concessions.ts';

const service = CONFIG.concessions.checkout;
const weights = service.payment.map(p => p.weight);
type Method = (typeof service.payment)[number]['method'];

interface Request {
  shop: number;
  kind: 'food' | 'shop';
  /** Total number of positions including the one at the till. */
  places: number;
  person: number;
  serial: number;
  size: number;
  /** Last possible departure for the walk to the gate. */
  latest: number;
}

export interface Order extends Request {
  joined: number;
  giveUp: number;
  handling: number;
  payment: number;
  method: Method;
  /** Walking up to the counter and standing in line both precede service. */
  started: number | null;
}

export interface CheckoutSummary {
  transactions: number;
  waiting: number;
  serving: number;
  /** Rejected and cancelled attempts at the till. Excludes visitors who never tried to order. */
  leftWithoutBuying: number;
  meanWait: number;
  meanService: number;
}

/** One cashier per staffed shop. The line includes the party stepping up to the
 * register, and cannot extend beyond its physical standing places. A confirmed
 * order holds stock for the whole party but moves no goods or cash until paid. */
export class Checkouts {
  private readonly shops: Concessions;
  private readonly rng: Rng;
  private readonly lines = new Map<number, Order[]>();
  private readonly active = new Map<number, Order>();
  private transactions = 0;
  private leftWithoutBuying = 0;
  private waited = 0;
  private served = 0;

  constructor(shops: Concessions, rng: Rng) {
    this.shops = shops;
    this.rng = rng;
  }

  order(person: number, serial: number): Order | undefined {
    const order = this.active.get(person);
    return order?.serial === serial ? order : undefined;
  }

  pending(): Iterable<Order> {
    return this.active.values();
  }

  line(shop: number): readonly Order[] {
    return this.lines.get(shop) ?? [];
  }

  /** How the line looks to a party weighing up its options. */
  canJoin(shop: number, size: number, places: number, now: number, staffed: boolean): boolean {
    const line = this.line(shop);
    return size > 0 && line.length < places && this.shops.canServe(shop, size + line.reduce((n, o) => n + o.size, 0), now, staffed);
  }

  join(request: Request, now: number, staffed: boolean): Order | null {
    const { shop, kind, places, person, size, latest } = request;
    if (this.active.has(person)) return null;
    const line = this.lines.get(shop) ?? [];
    if (this.canJoin(shop, size, places, now, staffed)) {
      const { base, each } = service[kind];
      const [low, high] = service.handlingFactor;
      const handling = Math.round((base + each * size) * (low + (high - low) * this.rng.next() ** 2));
      const tender = service.payment[this.rng.weightedIndex(weights)];
      const payment = Math.round(this.rng.range(tender.seconds[0], tender.seconds[1]));
      const giveUp = Math.min(now + this.rng.range(...service.patience), latest - handling - payment);
      let turn = now;
      for (const o of line) turn = Math.max(turn, (o.started ?? turn) + o.handling + o.payment);
      if (turn <= giveUp && tradingHours(turn + handling + payment)) {
        const order = { ...request, joined: now, giveUp, handling, payment, method: tender.method, started: null };
        line.push(order);
        this.lines.set(shop, line);
        this.active.set(person, order);
        return order;
      }
    }
    this.leftWithoutBuying++;
    return null;
  }

  /** Called on physical arrival, never while the party is still walking to the till. */
  start(order: Order, now: number, staffed: boolean): boolean {
    if (this.line(order.shop)[0] !== order || order.started !== null || now > order.giveUp) return false;
    if (!this.shops.canServe(order.shop, order.size, now, staffed) || !tradingHours(now + order.handling + order.payment)) return false;
    order.started = now;
    return true;
  }

  pay(order: Order, now: number, staffed: boolean): { area: string; cents: number } | null {
    if (this.line(order.shop)[0] !== order || order.started === null || now > order.latest || now < order.started + order.handling + order.payment) return null;
    const sale = this.shops.sell(order.shop, order.size, now, staffed);
    if (!sale) return null;
    this.transactions++;
    this.waited += order.started - order.joined;
    this.served += now - order.started;
    this.remove(order);
    return sale;
  }

  /** A party gives up, including one called away for a flight. */
  cancel(order: Order): void {
    if (this.active.get(order.person) !== order) return;
    this.leftWithoutBuying++;
    this.remove(order);
  }

  private remove(order: Order): void {
    const line = this.lines.get(order.shop)!;
    line.splice(line.indexOf(order), 1);
    if (!line.length) this.lines.delete(order.shop);
    this.active.delete(order.person);
  }

  summary(): CheckoutSummary {
    let serving = 0;
    for (const o of this.active.values()) if (o.started !== null) serving++;
    return {
      transactions: this.transactions,
      waiting: this.active.size - serving,
      serving,
      leftWithoutBuying: this.leftWithoutBuying,
      meanWait: this.waited / Math.max(1, this.transactions),
      meanService: this.served / Math.max(1, this.transactions),
    };
  }
}
