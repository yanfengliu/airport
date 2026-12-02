// What aircraft do near the ground is what an aircraft can do. The landings once dived at the
// flare: the sink rate rose to 5 or 6 m/s in the last 30 m against the glide path's 3.5 to 4, the
// flare lasted three seconds, and the nose dropped level in one; and a climb began with a jump
// in its rate. Nothing measured the path flown, so nothing failed. This holds every type, in every
// phase flown near the ground, to the limits a flight has: how hard the path may bend, how fast the
// nose may move, how the wheels meet the runway and where, and how each type climbs away.
// Bound: three hours of an afternoon's flights, airside alone, with one arrival sent around.

import { describe, expect, it } from 'vitest';
import { FLARE_DISTANCE, THRESHOLD_HEIGHT, approachHeight, approachPitch, approachSlope } from '../src/sim/airside/flight.ts';
import { CONFIG } from '../src/sim/config.ts';
import { AIRCRAFT } from '../src/sim/fleet.ts';
import { Sim } from '../src/sim/sim.ts';
import { goAroundMeasures, landingMeasures, limitsOf, logFlights, takeoffMeasures, type FlightLeg } from '../tools/sim/flight-log.ts';
import { loadLayoutFromDisk } from './helpers/layout.ts';
import { once } from './helpers/once.ts';

const TAN = Math.tan(CONFIG.approach.glideSlope);
const G = 9.81;

/** An afternoon in which every type lands and takes off, with the first arrival after 16:20 told to go around. */
const flown = once((): FlightLeg[] => {
  const sim = new Sim(loadLayoutFromDisk(), { seed: 3, startTime: 16 * 3600 });
  const tower = sim.airside.tower;
  const mayLand = tower.mayLand.bind(tower);
  let sent = -1;
  tower.mayLand = (aircraft, end) => {
    if (sent === -1 && sim.time > 16 * 3600 + 20 * 60) sent = aircraft;
    return aircraft === sent ? false : mayLand(aircraft, end);
  };
  return logFlights(sim, 3 * 3600);
});
const of = (kind: FlightLeg['kind']): FlightLeg[] => flown().filter((leg) => leg.kind === kind);
const name = (leg: FlightLeg): string => `${leg.flight} (${leg.type.id}, ${leg.kind} ${leg.runwayEnd})`;

describe('the approach path', () => {
  it('runs down the glide path to the aiming point and flattens onto the runway beyond it', () => {
    // On the glide path, a 3° line that meets the runway at the painted aiming point.
    const aim = CONFIG.approach.touchdownBeyondThreshold - CONFIG.approach.aimBeyondThreshold;
    expect(approachHeight(2000)).toBeCloseTo((2000 - aim) * TAN, 9);
    expect(approachSlope(2000)).toBe(TAN);
    // Over the threshold at about 50 ft, as the approach lights and the antenna beside the runway are set for.
    expect(THRESHOLD_HEIGHT).toBeGreaterThan(14);
    expect(THRESHOLD_HEIGHT).toBeLessThan(18);
    // The flare starts with the wheels about 30 ft up, leaves the glide path without a corner, and never bends back.
    const start = approachHeight(FLARE_DISTANCE);
    expect(start).toBeGreaterThan(7);
    expect(start).toBeLessThan(12);
    expect(approachHeight(FLARE_DISTANCE - 1e-6)).toBeCloseTo(start, 4);
    expect(approachSlope(FLARE_DISTANCE - 1e-6)).toBeCloseTo(TAN, 6);
    let above = start;
    for (let d = FLARE_DISTANCE; d >= 0; d -= 5) {
      expect(approachHeight(d)).toBeLessThanOrEqual(above);
      expect(approachSlope(d)).toBeLessThanOrEqual(TAN);
      // Above the straight line to the aiming point: a flare floats, it does not dive.
      expect(approachHeight(d)).toBeGreaterThanOrEqual((d - aim) * TAN - 1e-9);
      above = approachHeight(d);
    }
    // Wheels on the runway at the touchdown point, still coming down a little, nose well up but short of the tail.
    expect(approachHeight(0)).toBe(0);
    expect(approachSlope(0)).toBe(CONFIG.approach.touchdownSlope);
    expect(approachPitch(0)).toBeGreaterThan(approachPitch(2000) + 0.04);
    expect(approachPitch(0)).toBeLessThan(0.13);
  });
});

describe('aircraft near the ground', () => {
  it('fly every type in and out, and one around', () => {
    const types = Object.keys(AIRCRAFT).sort();
    expect([...new Set(of('landing').map((leg) => leg.type.id))].sort()).toEqual(types);
    expect([...new Set(of('takeoff').map((leg) => leg.type.id))].sort()).toEqual(types);
    expect(of('goAround').length).toBeGreaterThan(0);
  });

  it('never bend their path harder than a third of a g, nor move the nose faster than a rotation does', () => {
    for (const leg of flown()) {
      const limits = limitsOf(leg);
      expect(limits.verticalAccel / G, name(leg)).toBeLessThan(0.33);
      expect(limits.pitchRate, name(leg)).toBeLessThanOrEqual(CONFIG.flight.rotation + 1e-9);
      // Nor gain or lose speed faster than brakes and engines do.
      expect(limits.accel, name(leg)).toBeLessThanOrEqual(CONFIG.runway.brakingHard + 0.31);
    }
  });

  it('land without sinking faster than the glide path, flare for four seconds or so, and touch gently in the touchdown zone', () => {
    for (const leg of of('landing')) {
      const m = landingMeasures(leg);
      const who = name(leg);
      expect(m.maxSink, who).toBeLessThanOrEqual(m.glideSink * 1.01);
      expect(m.flareEases, who).toBe(true);
      expect(m.flareHeight, who).toBeGreaterThan(6);
      expect(m.flareHeight, who).toBeLessThan(13);
      expect(m.flareSeconds, who).toBeGreaterThanOrEqual(3);
      expect(m.flareSeconds, who).toBeLessThanOrEqual(6);
      // Under 1.3 m/s over the last whole step in the air, and less than half a metre left to come down in the next.
      expect(m.lastSink, who).toBeLessThan(1.3);
      expect(m.lastSink, who).toBeGreaterThan(0);
      expect(m.touchSink, who).toBeLessThan(1);
      // At the speed the roll-out is planned from, nose up 4° to 7°, beyond the aiming point and well inside the touchdown zone.
      expect(Math.abs(m.touchSpeed - (leg.type.vApp - CONFIG.approach.flareBleed)), who).toBeLessThan(0.75);
      expect(m.touchPitch, who).toBeGreaterThan(4);
      expect(m.touchPitch, who).toBeLessThan(7);
      expect(m.touchBeyondThreshold, who).toBeGreaterThan(CONFIG.approach.aimBeyondThreshold + 45);
      expect(m.touchBeyondThreshold, who).toBeLessThan(600);
      expect(Math.abs(m.thresholdHeight - THRESHOLD_HEIGHT), who).toBeLessThan(0.2);
      // The nose is lowered, not dropped; then the brakes slow it as a passenger would know.
      expect(m.noseDownSeconds, who).toBeGreaterThanOrEqual(2);
      expect(m.noseDownSeconds, who).toBeLessThanOrEqual(4.5);
      expect(m.braking, who).toBeGreaterThan(1);
      expect(m.braking, who).toBeLessThanOrEqual(CONFIG.runway.brakingHard);
    }
  });

  it('take off from standing, rotate at their speed, and climb away as their size does', () => {
    const steepest = { regional: 0, narrow: 0, wide: 0, super: 0 };
    for (const leg of of('takeoff')) {
      const m = takeoffMeasures(leg);
      const who = name(leg);
      const type = leg.type;
      // The nose stays down until the rotation speed, and the wheels on the ground a little longer.
      expect(m.rotateSpeed, who).toBeGreaterThanOrEqual(type.vRot);
      expect(m.rotateSpeed, who).toBeLessThan(type.vRot + 1.5);
      expect(m.liftOffSpeed, who).toBeGreaterThan(m.rotateSpeed + 2);
      expect(m.liftOffPitch, who).toBeGreaterThan(4);
      expect(m.liftOffPitch, who).toBeLessThan(10);
      // Off the ground the rate of climb builds from nothing, to the rate of its size and no more.
      expect(m.firstClimb, who).toBeLessThan(1.5);
      expect(m.climbRate, who).toBeCloseTo(CONFIG.climb.rate[type.body], 6);
      expect(m.climbSpeed, who).toBeCloseTo(type.vRot + CONFIG.climb.speedOverRotation, 6);
      expect(m.maxPitch, who).toBeGreaterThan(10);
      expect(m.maxPitch, who).toBeLessThan(18);
      // A roll a runway here can hold: none shorter than 700 m, none longer than 2,600 m.
      expect(m.rollMetres, who).toBeGreaterThan(700);
      expect(m.rollMetres, who).toBeLessThan(2600);
      steepest[type.body] = Math.max(steepest[type.body], m.gradient);
    }
    // The twins climb at a gradient of 12% to 20%; the four-engined giant flatter than any of them.
    for (const body of ['regional', 'narrow', 'wide'] as const) {
      expect(steepest[body], body).toBeGreaterThan(0.12);
      expect(steepest[body], body).toBeLessThan(0.2);
    }
    expect(steepest.super).toBeGreaterThan(0.08);
    expect(steepest.super).toBeLessThan(steepest.wide);
  });

  it('go around by sinking a little more, then climbing and not sinking again', () => {
    for (const leg of of('goAround')) {
      const m = goAroundMeasures(leg);
      const who = name(leg);
      expect(m.calledAt, who).toBeLessThanOrEqual(CONFIG.approach.decisionHeight);
      // Some height goes while the descent is stopped: more than none, less than a third of what there was.
      expect(m.calledAt - m.lowest, who).toBeGreaterThan(0.5);
      expect(m.calledAt - m.lowest, who).toBeLessThan(CONFIG.approach.decisionHeight / 3);
      expect(m.secondsToClimb, who).toBeLessThanOrEqual(4);
      expect(m.keepsClimbing, who).toBe(true);
    }
  });
});
