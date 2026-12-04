// Stock one or two of a mapped shop's actual fixtures with merchandise appropriate to the
// retailer. The original fitting still determines the floor footprint and the shopping aisle.
import { BufferGeometry, type MeshLambertMaterial } from 'three';
import type { Layout } from '../../shared/layout.ts';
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

/** The map supplies the shop name. Distinct concessions in the same hall keep their own stock. */
function merchandise(name: string): readonly string[] {
  if (/sunglass|NYS collection/i.test(name)) return [glasses];
  if (/chocolat/i.test(name)) return [sweets];
  if (/inmotion|istore|brookstone|triptel/i.test(name)) return [tech];
  if (/jo malone|cosmetics|kiehl|occitane/i.test(name)) return [beauty];
  if (/DFS/i.test(name)) return [beauty, glasses];
  if (/news.*gift/i.test(name)) return [books, gifts];
  if (/book|reading room|new ?stand|news|magazine|chronicle|hudson/i.test(name)) return [books];
  if (/market|pronto|the scoop/i.test(name)) return [cooler];
  if (/souvenir|fireworks|mills cargo|pack n go|san franpsycho|we are sfc|pearl & parcel/i.test(name)) return [gifts];
  return [];
}

export function shopMerchandise(layout: Layout, places: readonly Place[], items: readonly Fitting[]): Map<Fitting, string> {
  const result = new Map<Fitting, string>();
  const fixtures = items.filter((f) => f.kind === 'shelf' || f.kind === 'gondola' || f.kind === 'newsstand' || f.kind === 'counter');
  for (const place of places) {
    if ((place.kind !== 'shop' && place.kind !== 'food') || place.room < 0) continue;
    const cafe = place.kind === 'food';
    const stock = cafe ? cafeStock(place) : merchandise(place.name);
    if (!stock.length) continue;
    const room = layout.terminals.areas[place.room].poly;
    const available = fixtures.filter(
      (f) => (f.kind === 'counter') === cafe && f.floor === place.floor && !result.has(f) && insidePolygon(room, f.x, f.y),
    );
    // Keep a staffed till alongside the café display in the existing bank of counters.
    if (cafe && available.length < 2) continue;
    for (const id of stock) {
      if (!available.length) break;
      // News racks and open coolers face a browsing aisle. Freestanding towers use a central
      // island where the map has room. Otherwise use the existing wall module.
      const wall = id === books || id === cooler;
      const preferred = available.filter((f) => f.kind === (wall ? 'shelf' : 'gondola'));
      const candidates = preferred.length ? preferred : available;
      const selected = candidates.reduce((a, b) =>
        Math.hypot(a.x - place.x, a.y - place.y) <= Math.hypot(b.x - place.x, b.y - place.y) ? a : b,
      );
      result.set(selected, id);
      available.splice(available.indexOf(selected), 1);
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
