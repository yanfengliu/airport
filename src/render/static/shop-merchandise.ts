// Stock every mapped shop's fixtures with retail displays matching the actual SFO concession,
// organized into spatial departments in large stores so no retailer repeats one generic shelf.
// The original simulated fitting still determines the floor footprint and customer aisle.
import { BufferGeometry, type MeshLambertMaterial } from 'three';
import type { Layout, PolygonData } from '../../shared/layout.ts';
import { insidePolygon, type Fitting } from '../../sim/terminal/fittings.ts';
import type { Place } from '../../sim/terminal/plan.ts';
import type { Model, ModelInfo } from '../models/library.ts';

const books = 'airport-book-magazine-rack';
const cooler = 'grab-and-go-cooler';
const glasses = 'sunglasses-display-tower';
const sweets = 'chocolate-confection-gondola';
const tech = 'airport-electronics-kiosk';
const beauty = 'duty-free-perfume-display';
const gifts = 'souvenir-gift-carousel';
const coffee = 'airport-coffee-condiment-bar';
const pastry = 'airport-pastry-vitrine';
const spirits = 'retail-spirits-gondola';
const vitrine = 'retail-luxury-vitrine';
const apparel = 'retail-apparel-rack';
const beautyBar = 'retail-beauty-bar';
const bookGondola = 'retail-book-gondola';
const market = 'retail-market-gondola';

interface FixtureSlot {
  f: Fitting;
  u: number;
  v: number;
  nu: number;
  nv: number;
  idx: number;
}

/** Longest outer-edge axis of a room polygon, for aligning retail zones with the shop's aisles. */
function roomAxes(room: PolygonData): [number, number, number, number] {
  const pts = room.outer;
  let bestLen = 0, ux = 1, uy = 0;
  for (let i = 0, j = pts.length - 2; i < pts.length; j = i, i += 2) {
    const dx = pts[i] - pts[j], dy = pts[i + 1] - pts[j + 1];
    const len = Math.hypot(dx, dy);
    if (len > bestLen) {
      bestLen = len;
      ux = dx / len;
      uy = dy / len;
    }
  }
  return [ux, uy, -uy, ux];
}

function projectFixtures(room: PolygonData, items: readonly Fitting[]): FixtureSlot[] {
  const [ux, uy, vx, vy] = roomAxes(room);
  const raw = items.map((f) => ({ f, u: f.x * ux + f.y * uy, v: f.x * vx + f.y * vy }));
  raw.sort((a, b) => Math.round(a.v / 1.5) - Math.round(b.v / 1.5) || a.u - b.u);
  let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity;
  for (const r of raw) {
    if (r.u < minU) minU = r.u;
    if (r.u > maxU) maxU = r.u;
    if (r.v < minV) minV = r.v;
    if (r.v > maxV) maxV = r.v;
  }
  const spanU = Math.max(1, maxU - minU);
  const spanV = Math.max(1, maxV - minV);
  return raw.map((r, idx) => ({
    f: r.f,
    u: r.u,
    v: r.v,
    nu: maxU > minU ? (r.u - minU) / spanU : 0.5,
    nv: maxV > minV ? (r.v - minV) / spanV : 0.5,
    idx,
  }));
}

function pick(list: readonly string[], index: number): string {
  return list[index % list.length];
}

/**
 * Choose a display model for one fixture inside a mapped SFO shop, or null to keep the default toy
 * shelf (Lego only). `turn` gives a list's displays in turn, each list counted on its own.
 */
function pickShopDisplay(name: string, slot: FixtureSlot, turn: (list: readonly string[]) => string): string | null {
  const { f, nu, nv, idx } = slot;
  const wall = f.kind === 'shelf';

  // Toy retailer: Lego is the only shop in SFO that uses the default toy shelf, mixed with showcase vitrines.
  if (/\blego\b/i.test(name)) {
    if (idx % 3 === 1) return vitrine;
    if (idx % 5 === 2) return gifts;
    return null;
  }

  // Sunglasses & watches boutiques (check before generic DFS duty-free).
  if (/sunglass|watches|NYS collection/i.test(name)) {
    if (f.kind === 'newsstand') return glasses;
    if (/watches/i.test(name)) return wall ? pick([vitrine, glasses], idx) : pick([vitrine, glasses, vitrine], idx);
    return pick([glasses, vitrine], idx);
  }

  // Duty-Free emporiums: four spatial departments (Beauty, Wine & Spirits, Luxury/Eyewear, Confections & SF Gifts),
  // each taking its displays in turn. (By the fixture's place in the whole shop, until 9 December, a
  // department's fixtures could take the same display each time: in a small one laid out from its
  // door, five of twelve fixtures were luxury vitrines.)
  if (/DFS/i.test(name)) {
    const east = nu >= 0.5;
    const north = nv >= 0.5;
    if (!east && !north) return wall ? turn([beautyBar, vitrine]) : turn([beautyBar, beauty, beautyBar, vitrine]);
    if (east && !north) return wall ? turn([spirits, vitrine]) : turn([spirits, spirits, vitrine]);
    if (!east && north) return wall ? turn([vitrine, apparel]) : turn([vitrine, apparel, glasses, vitrine]);
    return wall ? turn([spirits, market]) : turn([sweets, gifts, spirits, sweets]);
  }

  // Luxury fashion houses & footwear.
  if (/burberry|gucci|coach|johnston & murphy/i.test(name)) {
    return wall ? pick([vitrine, apparel], idx) : pick([apparel, vitrine, glasses, apparel, vitrine], idx);
  }

  // Cosmetics & fragrance boutiques.
  if (/jo malone|cosmetics|kiehl|occitane/i.test(name)) {
    return wall ? pick([beautyBar, vitrine], idx) : pick([beautyBar, beauty, vitrine], idx);
  }

  // Electronics & travel tech.
  if (/inmotion|istore|brookstone|triptel/i.test(name)) {
    return wall ? pick([tech, vitrine, market], idx) : pick([tech, vitrine, market], idx);
  }

  // Chocolatiers & confections.
  if (/chocolat/i.test(name)) {
    return wall ? pick([sweets, vitrine], idx) : pick([sweets, vitrine, gifts], idx);
  }

  // Dedicated bookstores & reading rooms.
  if (/book|reading room/i.test(name)) {
    return wall ? pick([books, bookGondola], idx) : pick([bookGondola, books, bookGondola, gifts], idx);
  }

  // Newsstands & travel-essentials stores (Hudson, New Stand, Skyline News + Gifts, Chronicle News, etc.).
  if (/hudson|new ?stand|news|magazine|chronicle/i.test(name)) {
    if (wall) return pick([books, cooler, market], idx);
    return pick([market, bookGondola, gifts, sweets, tech], idx);
  }

  // Airport grab-and-go markets & local food shops.
  if (/market|pronto|the scoop/i.test(name)) {
    if (wall) return pick([cooler, market, books], idx);
    return pick([market, cooler, sweets, bookGondola], idx);
  }

  // San Francisco apparel, luggage & lifestyle shops.
  if (/16th & dolores|san franpsycho|we are sfc|chalo & co|departures|pack n go/i.test(name)) {
    return wall ? pick([apparel, vitrine], idx) : pick([apparel, gifts, vitrine, market], idx);
  }

  // Travel agency.
  if (/travel agency/i.test(name)) {
    return pick([books, vitrine], idx);
  }

  // Souvenirs, SF gifts & general concessions (Mills Cargo, Fireworks, Foggy Notion, Pearl & Parcel, etc.).
  return wall ? pick([market, vitrine, gifts], idx) : pick([gifts, market, vitrine, sweets], idx);
}

export function shopMerchandise(layout: Layout, places: readonly Place[], items: readonly Fitting[]): Map<Fitting, string> {
  const result = new Map<Fitting, string>();
  const fixtures = items.filter((f) => f.kind === 'shelf' || f.kind === 'gondola' || f.kind === 'newsstand' || f.kind === 'counter');
  for (const place of places) {
    if ((place.kind !== 'shop' && place.kind !== 'food') || place.room < 0) continue;
    const cafe = place.kind === 'food';
    const room = layout.terminals.areas[place.room].poly;
    const available = fixtures.filter(
      (f) => (f.kind === 'counter') === cafe && f.floor === place.floor && !result.has(f) && insidePolygon(room, f.x, f.y),
    );
    if (!available.length) continue;
    if (cafe) {
      const stock = cafeStock(place);
      // Keep a staffed till alongside the café display in the existing bank of counters.
      if (!stock.length || available.length < 2) continue;
      for (const id of stock) {
        if (!available.length) break;
        const selected = available.reduce((a, b) =>
          Math.hypot(a.x - place.x, a.y - place.y) <= Math.hypot(b.x - place.x, b.y - place.y) ? a : b,
        );
        result.set(selected, id);
        available.splice(available.indexOf(selected), 1);
      }
      continue;
    }
    const slots = projectFixtures(room, available);
    const turns = new Map<string, number>();
    const turn = (list: readonly string[]): string => {
      const key = list.join();
      const k = turns.get(key) ?? 0;
      turns.set(key, k + 1);
      return list[k % list.length];
    };
    for (const slot of slots) {
      const id = pickShopDisplay(place.name, slot, turn);
      if (id) result.set(slot.f, id);
    }
  }
  return result;
}

function cafeStock(place: Place): readonly string[] {
  // By the map's room, not the plan's place: a café's counter keeps its stock when places
  // elsewhere in the plan come or go.
  if (/coffee|caffè|café|cafe|starbucks/i.test(place.name)) return [place.room % 2 ? pastry : coffee];
  if (/bakery|pronto|sweet maple/i.test(place.name)) return [pastry];
  return [];
}

/** Keep the model's aspect ratio, place the actual base on the floor, and center its bounds
 * on the furniture footprint. For wall fixtures +Z is the stocked side facing the aisle. */
export function merchandisePlacement(f: Fitting, model: Pick<ModelInfo, 'box' | 'size'>, floor: number) {
  const [width, height, depth] = model.size;
  const scale = Math.min(1, f.length / width, f.height / height, f.width / depth);
  const cx = (model.box[0] + width / 2) * scale,
    cz = (model.box[2] + depth / 2) * scale;
  const facing = f.heading - Math.PI / 2;
  return {
    x: f.x - cx * Math.cos(f.heading) - cz * Math.cos(facing),
    y: f.y - cx * Math.sin(f.heading) - cz * Math.sin(facing),
    h: floor - model.box[1] * scale,
    facing,
    sx: scale,
    sy: scale,
    sz: scale,
  };
}

/** Keep opaque merchandise in the depth buffer, then blend the case's authored glass over it.
 * All tiles of the same display share one reordered index and their original vertex buffers. */
export function merchandiseGlass(model: Model, solid: MeshLambertMaterial) {
  const opacity = model.info.opacity;
  const source = model.geometry;
  const index = source.index;
  if (!index || !opacity?.some((alpha) => alpha < 1)) return null;
  const slots = source.getAttribute('slot');
  const byOpacity = new Map<number, number[]>();
  for (let i = 0; i < index.count; i += 3) {
    const a = index.getX(i),
      b = index.getX(i + 1),
      c = index.getX(i + 2);
    const alpha = opacity[slots.getX(a)] ?? 1;
    let indices = byOpacity.get(alpha);
    if (!indices) {
      indices = [];
      byOpacity.set(alpha, indices);
    }
    indices.push(a, b, c);
  }
  const geometry = new BufferGeometry();
  for (const [key, attribute] of Object.entries(source.attributes)) geometry.setAttribute(key, attribute);
  const grouped = [];
  const materials = [];
  for (const [alpha, indices] of byOpacity) {
    let material = solid;
    if (alpha < 1) {
      material = solid.clone();
      material.transparent = true;
      material.opacity = alpha;
      material.depthWrite = false;
    }
    geometry.addGroup(grouped.length, indices.length, materials.length);
    materials.push(material);
    for (const i of indices) grouped.push(i);
  }
  geometry.setIndex(grouped);
  return { geometry, materials };
}
