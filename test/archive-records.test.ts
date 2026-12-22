import { expect, it } from 'vitest';
import { readArchive } from '../src/shared/archive.ts';
import { writeArchive } from '../tools/startup/encode.ts';

class Queue {
  values = new Map<Queue, number>();
  peer?: Queue;
  onMove?: () => void;

  get count() { return this.values.size; }
}

it('restores wide records with independent own slots and the original graph, prototypes and callbacks', () => {
  const onMove = () => {};
  const fieldNames = Array.from({ length: 60 }, (_, i) => 'field' + i);
  const make = (start: number) => {
    const q = new Queue();
    q.onMove = onMove;
    Object.assign(q, Object.fromEntries(fieldNames.map((k, i) => [k, i + start])));
    return q;
  };
  const a = make(0), b = make(10);
  a.peer = b;
  b.peer = a;
  a.values.set(a, -0);
  b.values.set(a, 1);
  b.values.set(b, Infinity);
  const classes = [Object, Queue];
  const bytes = Uint8Array.from(writeArchive([a, b], classes, 7)).buffer;
  const { root, callbacks } = readArchive(bytes, classes);
  const [first, second] = root as (Queue & Record<string, unknown>)[];
  expect(first).toBeInstanceOf(Queue);
  expect(first.count).toBe(1);
  expect(second.count).toBe(2);
  expect(first.peer).toBe(second);
  expect(second.peer).toBe(first);
  expect(first.values.get(first)).toBe(-0);
  expect(second.values.get(first)).toBe(1);
  expect(second.values.get(second)).toBe(Infinity);
  expect(Object.keys(first)).toEqual(Object.keys(a));
  expect(Object.keys(second)).toEqual(Object.keys(b));
  expect(fieldNames.map(k => first[k])).toEqual(fieldNames.map((_, i) => i));
  expect(fieldNames.map(k => second[k])).toEqual(fieldNames.map((_, i) => i + 10));
  first.field17 = 34;
  expect(second.field17).toBe(27);
  expect(callbacks).toHaveLength(1);
  expect(callbacks[0]).toHaveLength(2);
  for (const [item, key] of callbacks[0]) item[key] = onMove;
  expect(first.onMove).toBe(onMove);
  expect(second.onMove).toBe(onMove);
});

it('rejects prototype keys even in wide records', () => {
  const record = Object.fromEntries(Array.from({ length: 30 }, (_, i) => ['field' + i, i]));
  Object.defineProperty(record, '__proto__', { value: { injected: 1 }, enumerable: true });
  const bytes = Uint8Array.from(writeArchive(record, [Object], 1)).buffer;
  expect(() => readArchive(bytes, [Object])).toThrow('Invalid archive directory');
});

it('preserves escaped names and non-JSON values in wide plain records', () => {
  const record = Object.fromEntries(Array.from({ length: 24 }, (_, i) => ['field' + i, i]));
  Object.assign(record, { 'line\n"break': undefined, 'back\\slash': NaN, toJSON: Infinity, parent: record });
  const bytes = Uint8Array.from(writeArchive(record, [Object], 1)).buffer;
  const copy = readArchive(bytes, [Object]).root as Record<string, unknown>;
  expect(Object.getPrototypeOf(copy)).toBe(Object.prototype);
  expect(Object.keys(copy)).toEqual(Object.keys(record));
  expect(copy['line\n"break']).toBeUndefined();
  expect(copy['back\\slash']).toBeNaN();
  expect(copy.toJSON).toBe(Infinity);
  expect(copy.parent).toBe(copy);
});
