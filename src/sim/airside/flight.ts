// The path an aircraft flies near the ground, as heights and attitudes that follow from one
// another: down the glide path to the painted aiming point, a flare that carries the wheels past
// it and sets them down gently, and a climb whose attitude is the path's angle plus the wing's.
//
// The flare is the path that flattens at a steady rate from the glide slope to the slope the
// wheels touch at, which is what holding a little more than one g does. With the aiming point and
// the touchdown point both fixed on the runway, that one condition fixes where the flare begins:
// about 290 m and four seconds out, with the wheels near 9 m up.

import { CONFIG } from '../config.ts';
import type { AircraftType } from '../fleet.ts';
import type { Wind } from '../weather.ts';

/**
 * Heading offset to hold a ground track. In the track frame, subtract the wind velocity from
 * the scheduled horizontal velocity to get the direction through the air. A positive offset
 * points the nose left. Fade the correction during the flare and just after lift-off.
 */
export function crabAngle(track: number, groundSpeed: number, wind: Wind, fraction = 1): number {
  const speed = wind.knots * (1852 / 3600);
  const angle = wind.direction - track;
  const correction = Math.atan2(-speed * Math.sin(angle), groundSpeed - speed * Math.cos(angle));
  return correction * fraction * fraction * (3 - 2 * fraction);
}

const TAN_GLIDE = Math.tan(CONFIG.approach.glideSlope);
const TOUCH_SLOPE = CONFIG.approach.touchdownSlope;
/** The aiming point's distance short of where the wheels touch. */
const AIM_SHORT = CONFIG.approach.touchdownBeyondThreshold - CONFIG.approach.aimBeyondThreshold;
/** Distance before touchdown at which the flare begins. */
export const FLARE_DISTANCE = (2 * AIM_SHORT * TAN_GLIDE) / (TAN_GLIDE - TOUCH_SLOPE);
const FLARE_CURVE = (TAN_GLIDE - TOUCH_SLOPE) / (2 * FLARE_DISTANCE);

/** Slope of the approach path, metres down per metre forward, `distance` metres before the touchdown point. */
export function approachSlope(distance: number): number {
  return distance >= FLARE_DISTANCE ? TAN_GLIDE : TOUCH_SLOPE + 2 * FLARE_CURVE * Math.max(0, distance);
}

/** Height of the wheels on the approach path `distance` metres before the touchdown point. */
export function approachHeight(distance: number): number {
  if (distance >= FLARE_DISTANCE) return (distance - AIM_SHORT) * TAN_GLIDE;
  const d = Math.max(0, distance);
  return TOUCH_SLOPE * d + FLARE_CURVE * d * d;
}

/** How far through the flare an approach is `distance` metres before the touchdown point: 0 on the glide path, 1 as the wheels touch. */
export function flareProgress(distance: number): number {
  return distance >= FLARE_DISTANCE ? 0 : 1 - Math.max(0, distance) / FLARE_DISTANCE;
}

/**
 * Nose-up attitude on the approach, radians: steady down the glide path, then up by as much as
 * the path flattens and a little more for the speed that comes off.
 */
export function approachPitch(distance: number): number {
  return CONFIG.approach.pitch + (Math.atan(TAN_GLIDE) - Math.atan(approachSlope(distance))) + CONFIG.approach.flareNoseUp * flareProgress(distance);
}

/** The height at which an arrival on the glide path crosses the landing threshold. */
export const THRESHOLD_HEIGHT = approachHeight(CONFIG.approach.touchdownBeyondThreshold);

/** Speed at which the wheels touch, m/s: the approach speed less what the flare takes off. */
export function touchdownSpeed(vApp: number): number {
  return vApp - CONFIG.approach.flareBleed;
}

/** Speed a type climbs away at once it has it, m/s: a margin over the speed it rotated at. */
export function climbSpeed(type: AircraftType): number {
  return type.vRot + CONFIG.climb.speedOverRotation;
}

/**
 * Nose-up attitude in a climb, radians: the angle of the path flown plus the angle the wing meets
 * the air at, which falls off as the square of the speed gained since the wheels left the ground.
 */
export function climbPitch(type: AircraftType, speed: number, climb: number): number {
  const liftOff = type.vRot + CONFIG.climb.liftOffOverRotation;
  const path = Math.asin(Math.max(-1, Math.min(1, climb / Math.max(1, speed))));
  const wing = CONFIG.climb.liftOffAttitude * Math.min(1, (liftOff * liftOff) / Math.max(1, speed * speed));
  return path + wing;
}

/** `value` moved towards `target` by no more than `most`. */
export function towards(value: number, target: number, most: number): number {
  return value + Math.max(-most, Math.min(most, target - value));
}
