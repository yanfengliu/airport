// Build-only encoder for the opening. Store each set of property names once.
// Typed arrays stay aligned for direct views into the downloaded buffer.
import { tag, views, type Directory } from '../../src/shared/archive.ts';
import { classes, sharedReferences } from '../../src/sim/opening.ts';
import type { Sim } from '../../src/sim/sim.ts';

export function writeOpening(sim: Sim): Uint8Array {
  return writeArchive(sim, classes, sim.checksum(), sharedReferences());
}

export function writeArchive(root: object, classes: readonly Function[], checksum: number, references: object[] = [], prepare?: (item: object) => void): Uint8Array {
  const ids = new Map(references.map((item, index) => [item, index]));
  const strings = new Map<string, number>();
  const callbacks = new Map<object, number>();
  const types = new Map<Function, number>(classes.map((c, i) => [c, i]));
  const typed = new Map<Function, number>(views.map((c, i) => [c, i]));
  const shapes: Directory['shapes'] = [];
  const byShape = new Map<string, number>();
  const weak: WeakMap<object, unknown>[] = [];
  let bytes = Buffer.alloc(8 * 1024 * 1024);
  let at = 0;
  function reserve(n: number) {
    if (at + n <= bytes.length) return;
    const next = Buffer.alloc(Math.max(at + n, bytes.length * 2));
    bytes.copy(next);
    bytes = next;
  }
  function word(n: number) {
    reserve(4);
    bytes.writeUInt32LE(n, at);
    at += 4;
  }
  // The map is mostly long lists of coordinates. Keep each list contiguous
  // without changing the JS array, its precision, or its identity on reload.
  function coordinates(list: unknown[]) {
    if (list.length < 4) return false;
    let fractional = false;
    for (let i = 0; i < list.length; i++) {
      const n = list[i];
      if (typeof n !== 'number') return false;
      if (!Number.isInteger(n)) fractional = true;
    }
    return fractional;
  }
  function writeDoubles(list: readonly number[]) {
    reserve(list.length * 8);
    for (let i = 0; i < list.length; i++) at = bytes.writeDoubleLE(list[i], at);
  }
  function put(v: unknown): void {
    if (v === null) return word(tag.nil);
    if (v === undefined) return word(tag.absent);
    if (typeof v === 'boolean') return word(v ? tag.yes : tag.no);
    if (typeof v === 'number') {
      if (Number.isInteger(v) && v >= 0 && v < 0x70000000 && !Object.is(v, -0)) return word(tag.integer + v);
      word(tag.double);
      reserve(8);
      bytes.writeDoubleLE(v, at);
      at += 8;
      return;
    }
    if (typeof v === 'string') {
      if (!strings.has(v)) strings.set(v, strings.size);
      return word(tag.string + strings.get(v)!);
    }
    if (typeof v === 'function') {
      if (!callbacks.has(v)) callbacks.set(v, callbacks.size);
      return word(tag.callback + callbacks.get(v)!);
    }
    if (typeof v !== 'object') throw new Error('Unsupported opening value');
    const existing = ids.get(v);
    if (existing !== undefined) return word(tag.ref + existing);
    ids.set(v, ids.size);
    if (ArrayBuffer.isView(v)) {
      const kind = typed.get(v.constructor);
      if (kind === undefined) throw new Error('Unknown typed array');
      word(tag.view + kind);
      word(v.byteLength / views[kind].BYTES_PER_ELEMENT);
      if (at % 8) word(0);
      reserve(v.byteLength);
      bytes.set(new Uint8Array(v.buffer, v.byteOffset, v.byteLength), at);
      at += Math.ceil(v.byteLength / 4) * 4;
    } else if (Array.isArray(v)) {
      if (coordinates(v)) {
        word(tag.numbers);
        word(v.length);
        return writeDoubles(v);
      }
      word(tag.array);
      word(v.length);
      for (let i = 0; i < v.length; i++) {
        if (i in v) put(v[i]);
        else word(tag.hole);
      }
    } else if (v instanceof Map) {
      word(tag.map);
      word(v.size);
      for (const [key, item] of v) { put(key); put(item); }
    } else if (v instanceof Set) {
      word(tag.set);
      word(v.size);
      for (const item of v) put(item);
    } else if (v instanceof WeakMap) {
      word(tag.weak);
      weak.push(v);
    } else {
      prepare?.(v);
      const kind = types.get(v.constructor);
      if (kind === undefined) throw new Error('Missing opening class ' + v.constructor?.name);
      const keys = Object.keys(v);
      if (kind === 0 && keys[0] === 'x' && keys[1] === 'y') {
        const { x, y, h } = v as { x: unknown; y: unknown; h?: unknown };
        if (typeof x === 'number' && typeof y === 'number') {
          if (keys.length === 2) {
            word(tag.point);
            return writeDoubles([x, y]);
          }
          if (keys.length === 3 && keys[2] === 'h' && typeof h === 'number') {
            word(tag.raisedPoint);
            return writeDoubles([x, y, h]);
          }
        }
      }
      const key = JSON.stringify([kind, keys]);
      let id = byShape.get(key);
      if (id === undefined) {
        id = shapes.push([kind, keys]) - 1;
        byShape.set(key, id);
      }
      word(tag.record + id);
      for (const field of keys) put((v as Record<string, unknown>)[field]);
    }
  }

  put(root);
  // Weak keys only live while reachable from the simulation, e.g. an active
  // visit. Values can introduce new keys, including for an earlier table.
  const seen: number[] = [];
  while (seen.length < weak.length || seen.some(n => n < ids.size)) {
    for (const [i, map] of weak.entries()) {
      const start = seen[i] ?? 0;
      for (const [key, id] of ids) {
        if (id < start || !map.has(key)) continue;
        word(1);
        word(i);
        word(id);
        put(map.get(key));
      }
      seen[i] = ids.size;
    }
  }
  word(0);
  const directory: Directory = { strings: [...strings.keys()], shapes, count: ids.size, checksum };
  const header = Buffer.from(JSON.stringify(directory));
  const offset = Math.ceil((header.length + 4) / 8) * 8;
  const output = Buffer.alloc(offset + at);
  output.writeUInt32LE(header.length);
  header.copy(output, 4);
  bytes.copy(output, offset, 0, at);
  return output;
}
