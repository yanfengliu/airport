// Landing gear on the ground, in metres. The taxi path and the moving
// aircraft use the same axle stations, including both pairs of A380 trucks.
interface MainGear {
  base: number;
  track: number;
  rows: number;
  pitch: number;
  dual: number;
  diameter: number;
  width: number;
}

interface Gear extends MainGear {
  nose: number;
  noseDiameter: number;
  body?: MainGear;
}

// Ground footprints from the manufacturers' airport planning guides (landing
// gear footprint, section 7.2 or 7-2-0). Nose offsets and tyre sizes rounded
// for the fitted airframes. The 380 body trucks are behind its wing trucks.
// https://www.boeing.com/content/dam/boeing/boeingdotcom/commercial/airports/acaps/777_2lr_3er_f.pdf#page=137
// https://www.aircraft.airbus.com/sites/g/files/jlcbta126/files/2023-12/ac_a380_1223.pdf
export const gears: Readonly<Record<string, Gear>> = {
  E75L: { nose: 4.13, noseDiameter: .61, base: 11.40, track: 5.20, rows: 1, pitch: 0, dual: .71, diameter: .97, width: .33 },
  BCS3: { nose: 4.22, noseDiameter: .69, base: 14.63, track: 6.62, rows: 1, pitch: 0, dual: 1.01, diameter: 1.07, width: .38 },
  A320: { nose: 5.07, noseDiameter: .76, base: 12.64, track: 7.59, rows: 1, pitch: 0, dual: .93, diameter: 1.17, width: .43 },
  A21N: { nose: 5.07, noseDiameter: .76, base: 16.90, track: 7.59, rows: 1, pitch: 0, dual: .93, diameter: 1.17, width: .43 },
  B738: { nose: 4.09, noseDiameter: .69, base: 15.60, track: 5.72, rows: 1, pitch: 0, dual: .87, diameter: 1.12, width: .42 },
  B39M: { nose: 4.09, noseDiameter: .69, base: 17.17, track: 5.72, rows: 1, pitch: 0, dual: .87, diameter: 1.12, width: .42 },
  B752: { nose: 5.40, noseDiameter: .91, base: 18.29, track: 7.32, rows: 2, pitch: 1.32, dual: .83, diameter: 1.13, width: .40 },
  B789: { nose: 5.72, noseDiameter: 1.02, base: 25.83, track: 9.80, rows: 2, pitch: 1.51, dual: 1.52, diameter: 1.27, width: .51 },
  A359: { nose: 4.63, noseDiameter: 1.07, base: 28.66, track: 10.60, rows: 2, pitch: 1.68, dual: 1.70, diameter: 1.40, width: .53 },
  B77W: { nose: 5.46, noseDiameter: 1.09, base: 31.22, track: 10.97, rows: 3, pitch: 1.45, dual: 1.40, diameter: 1.32, width: .53 },
  A388: { nose: 4.97, noseDiameter: 1.27, base: 28.605, track: 12.456, rows: 2, pitch: 1.70, dual: 1.35, diameter: 1.40, width: .53,
    body: { base: 31.881, track: 5.264, rows: 3, pitch: 1.70, dual: 1.53, diameter: 1.40, width: .53 } },
};

/** Distance from the nose gear to the mean main-tyre contact patch. */
export function wheelbase(g: Gear): number {
  return g.body ? (g.base * g.rows + g.body.base * g.body.rows) / (g.rows + g.body.rows) : g.base;
}

/** Longitudinal station of the mean main tyre contact patch, positive forward of mid-body. */
export function mainAxle(type: { id: string; length: number }): number {
  const g = gears[type.id];
  return type.length / 2 - g.nose - wheelbase(g);
}

/** Signed roll at the main wheels between two nearby poses. Project the
 * chord onto the mean rolling direction. A longitudinal offset from the
 * axle adds only a perpendicular component. Recover arc length with the
 * small-angle series for (turn/2)/sin(turn/2). */
export function rollingDistance(dx: number, dy: number, heading: number, turn: number): number {
  const h = heading + turn / 2, q = turn * turn;
  return (dx * Math.cos(h) + dy * Math.sin(h)) * (1 + q * (1 / 24 + q * 7 / 5760));
}
