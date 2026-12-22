import { Matrix4 } from 'three';
import { expect, it } from 'vitest';
import { binLift } from '../src/render/models/bin-lift.ts';
import { binPhase, BIN_ACTION } from '../src/render/models/bin-timing.ts';
import { overheads } from '../src/render/models/cabin-bin.ts';
import { CHECKED_STYLES, personalStyle, travelModel } from '../src/render/models/luggage.ts';
import { cabinOf } from '../src/shared/cabin.ts';
import { CONFIG } from '../src/sim/config.ts';
import { AIRCRAFT } from '../src/sim/fleet.ts';
import { loadModelsFromDisk } from './helpers/models.ts';

const cfg = CONFIG.turnaround.cabin;

it('gives every lift its reserved space and never stretches one across a long wait', () => {
  for (const duration of [cfg.retrieve[0], ...cfg.quickStow, 7.81, ...cfg.unhurried, 14, 35, 56.9]) {
    expect(binPhase(0, duration)).toBe(0);
    expect(binPhase(duration, duration)).toBe(1);
    expect(binPhase(duration * cfg.stowing.doorLead, duration)).toBeLessThan(0.072);
    expect(binPhase(duration * cfg.stowing.reachLead, duration)).toBeLessThan(0.22);
    const wait = Math.max(0, duration - BIN_ACTION);
    expect(binPhase(wait, duration)).toBe(0);
    let previous = 0;
    for (let i = 1; i <= 600; i++) {
      const phase = binPhase(wait + (duration - wait) * i / 600, duration);
      expect(phase).toBeGreaterThan(previous);
      expect(phase - previous).toBeLessThan(0.004);
      previous = phase;
    }
  }
});

it.each(['both', 'raise', 'none'] as const)('limits roller speed, vertical acceleration and door speed with lid stroke %s', lid => {
  const cabin = cabinOf(AIRCRAFT.A320), bays = overheads(cabin, 0).bySeat;
  const models = loadModelsFromDisk(CHECKED_STYLES);
  const styles = new Set(Array.from({ length: 64 }, (_, i) => personalStyle(-1 - i)));
  const matrix = new Matrix4(), count = 1200;
  const inbound = lid !== 'both';
  // Check both fitted curves and interpolation between them. Include
  // the fastest possible curve with the stow stroke as a stress case.
  const durations = [cfg.retrieve[0], cfg.quickStow[0], 4.6, cfg.quickStow[1]];
  let speed = 0, accel = 0, angle = 0;
  for (const duration of durations) for (const seat of cabin.seats.slice(0, 6)) for (const style of styles) {
    const dt = duration / count;
    const model = travelModel(models, style, -1)!;
    const lift = (i: number) => binLift(matrix, model, bays.get(seat)!, seat.x + cfg.rowOffset, inbound,
      binPhase(inbound ? duration - dt * i : dt * i, duration, lid), 0, lid);
    let a = lift(0), b = lift(1);
    expect(a.open).toBe(lid === 'none' ? 1 : 0);
    for (let i = 2; i <= count; i++) {
      const c = lift(i);
      speed = Math.max(speed, b.centre.distanceTo(c.centre) / dt);
      accel = Math.max(accel, Math.abs(c.centre.y - 2 * b.centre.y + a.centre.y) / (dt * dt));
      angle = Math.max(angle, 90 * Math.abs(c.open - b.open) / dt);
      a = b;
      b = c;
    }
    expect(b.open).toBe(inbound ? 1 : 0);
  }
  expect(styles.size).toBe(3);
  expect(speed).toBeGreaterThan(1);
  expect(speed).toBeLessThan(2.7);
  expect(accel).toBeLessThan(21);
  expect(angle).toBeLessThan(440);
  if (lid === 'none') expect(angle).toBe(0);
  else expect(angle).toBeGreaterThan(90);
});
