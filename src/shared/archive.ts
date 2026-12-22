// Data-only build artifacts. The reader supplies the classes and any existing
// references. Large arrays remain views into the decoded, aligned buffer.
export const views = [Int8Array, Uint8Array, Int16Array, Uint16Array, Int32Array, Uint32Array, Float32Array, Float64Array];
export const tag = {
  nil: 0, absent: 1, yes: 2, no: 3, double: 4, array: 5, map: 6, set: 7, weak: 8, hole: 9,
  numbers: 10, point: 11, raisedPoint: 12,
  view: 16, record: 32, string: 0x100000, callback: 0x200000, ref: 0x400000, integer: 0x10000000,
};

export interface Directory {
  strings: string[];
  shapes: [number, string[]][];
  count: number;
  checksum: number;
}

export function readArchive(data: ArrayBuffer, classes: readonly Function[], refs: object[] = []) {
  const words = new Uint32Array(data);
  const header = new TextDecoder().decode(new Uint8Array(data, 4, words[0]));
  const { strings, shapes, count, checksum }: Directory = JSON.parse(header);
  if (!Number.isInteger(count) || count < 1 || count > words.length ||
      shapes.some(([kind, keys]) => !classes[kind] || !Array.isArray(keys) ||
        keys.some(key => typeof key !== 'string' || key === '__proto__'))) {
    throw new Error('Invalid archive directory');
  }
  // Wide records like vehicles and bags are read on every step. Adding
  // their fields one by one puts them in dictionary mode in V8. Parse
  // one blank per shape so it has space for all its fields like the
  // literals used by new arrivals, then copy it for each record. Only
  // the field names pass through JSON, never the values or references.
  const blanks = shapes.map(([, keys]): Record<string, unknown> | undefined => {
    if (keys.length < 20) return;
    return JSON.parse(JSON.stringify(Object.fromEntries(keys.map(key => [key, null]))));
  });
  const floats = new DataView(data);
  let at = Math.ceil((words[0] + 4) / 8) * 2;
  let next = refs.length;
  refs.length = count;
  const weak: WeakMap<object, unknown>[] = [];
  const callbacks: [Record<string, unknown>, string][][] = [];
  function read(): unknown {
    const n = words[at++];
    if (n >= tag.integer) return n - tag.integer;
    if (n >= tag.ref) {
      if (n - tag.ref >= next) throw new Error('Missing archive object');
      return refs[n - tag.ref];
    }
    if (n >= tag.string) {
      if (n - tag.string >= strings.length) throw new Error('Missing archive string');
      return strings[n - tag.string];
    }
    if (n >= tag.record) {
      const [kind, keys] = shapes[n - tag.record];
      const blank = blanks[n - tag.record];
      const item: Record<string, unknown> = blank ? { ...blank } : kind ? Object.create(classes[kind].prototype) : {};
      if (blank && kind) Object.setPrototypeOf(item, classes[kind].prototype);
      refs[next++] = item;
      for (const key of keys) {
        const code = words[at];
        if (code >= tag.callback && code < tag.ref) {
          at++;
          (callbacks[code - tag.callback] ??= []).push([item, key]);
          item[key] = undefined;
        } else item[key] = read();
      }
      return item;
    }
    if (n >= tag.view) {
      const length = words[at++];
      const type = views[n - tag.view];
      at += at % 2;
      const array = new type(data, at * 4, length);
      refs[next++] = array;
      at += Math.ceil(array.byteLength / 4);
      return array;
    }
    switch (n) {
      case tag.nil: return null;
      case tag.absent: return undefined;
      case tag.yes: return true;
      case tag.no: return false;
      case tag.double: at += 2; return floats.getFloat64((at - 2) * 4, true);
      case tag.point:
      case tag.raisedPoint: {
        const x = floats.getFloat64(at * 4, true);
        const y = floats.getFloat64((at + 2) * 4, true);
        at += 4;
        if (n === tag.point) return refs[next++] = { x, y };
        const h = floats.getFloat64(at * 4, true);
        at += 2;
        return refs[next++] = { x, y, h };
      }
      case tag.numbers: {
        const length = words[at++];
        if (2 * length > words.length - at) throw new Error('Invalid coordinate array');
        const a = new Array<number>(length);
        for (let i = 0; i < length; i++) a[i] = floats.getFloat64((at + 2 * i) * 4, true);
        at += 2 * length;
        return refs[next++] = a;
      }
      case tag.array: {
        const length = words[at++];
        if (length > words.length - at) throw new Error('Invalid opening array');
        const a = new Array(length);
        refs[next++] = a;
        for (let i = 0; i < length; i++) {
          if (words[at] === tag.hole) at++;
          else a[i] = read();
        }
        return a;
      }
      case tag.set: {
        const set = new Set();
        refs[next++] = set;
        for (let i = words[at++]; i; i--) set.add(read());
        return set;
      }
      case tag.map: {
        const map = new Map();
        refs[next++] = map;
        for (let i = words[at++]; i; i--) map.set(read(), read());
        return map;
      }
      case tag.weak: {
        const map = new WeakMap();
        refs[next++] = map;
        weak.push(map);
        return map;
      }
      default: throw new Error('Unknown archive record');
    }
  }

  const root = read();
  while (words[at]) {
    at++;
    // The owner and key have already been read. A value may introduce more records.
    const map = weak[words[at++]];
    const key = refs[words[at++]];
    map.set(key, read());
  }
  at++;
  if (at !== words.length || next !== count) throw new Error('Incomplete archive');
  return { root, checksum, callbacks };
}
