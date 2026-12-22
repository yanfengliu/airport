// Small, shared solids for the fitted fleet. Body axes are +X forward, +Y up,
// +Z starboard. In particular the axle is along Z and the fan shaft along X.
import { BufferGeometry, Color, Float32BufferAttribute } from 'three';

const tau = Math.PI * 2;
export const TREAD_FACETS = 32;

class Part {
  private positions: number[] = [];
  private colours: number[] = [];
  private indices: number[] = [];
  private shade = new Color();

  vertex(x: number, y: number, z: number, colour: number) {
    this.shade.setHex(colour);
    this.colours.push(this.shade.r, this.shade.g, this.shade.b);
    this.positions.push(x, y, z);
    return this.positions.length / 3 - 1;
  }

  quad(a: number, b: number, c: number, d: number) {
    this.indices.push(a,b,c, a,c,d);
  }

  face(a: number, b: number, c: number) { this.indices.push(a,b,c); }

  /** Rings in the XY plane, wound from the back towards the face of the wheel. */
  lathe(n: number, profile: readonly [radius: number, z: number, paint: number][]) {
    let previous = -1;
    for (const [r,z,c] of profile) {
      const start = this.positions.length / 3;
      for (let k = 0; k < n; k++) {
        const t = tau * k / n;
        this.vertex(Math.cos(t)*r, Math.sin(t)*r, z, c);
      }
      if (previous >= 0) for (let k = 0; k < n; k++) {
        const j = (k+1) % n;
        this.quad(previous+k, previous+j, start+j, start+k);
      }
      previous = start;
    }
  }

  /** An extrusion of the XY outline. */
  prism(points: [number, number][], left: number, right: number, top: number, edge: number) {
    const ends = [left,right].map(z => points.map(([x,y]) => this.vertex(x,y,z, edge)));
    const n = points.length;
    for (let i = 0; i < n; i++) {
      const j = (i+1) % n;
      const [x,y] = points[i], [u,v] = points[j];
      const c = u < x ? top : edge;
      const a = this.vertex(x,y,left,c), b = this.vertex(u,v,left,c);
      this.quad(a,b,this.vertex(u,v,right,c),this.vertex(x,y,right,c));
    }
    for (let j = 2; j < n; j++) {
      this.indices.push(ends[0][0],ends[0][j],ends[0][j-1], ends[1][0],ends[1][j-1],ends[1][j]);
    }
  }

  geometry(smooth=false) {
    const g = new BufferGeometry();
    g.setAttribute('position', new Float32BufferAttribute(this.positions, 3));
    g.setAttribute('color', new Float32BufferAttribute(this.colours, 3));
    g.setIndex(this.indices);
    if (smooth) g.computeVertexNormals();
    g.computeBoundingSphere();
    return g;
  }
}

/** Axisymmetric shoulders and tread. Use this exact mesh to measure contact,
 * leaving the smooth rubber invariant while the asymmetric rim rolls. */
function tyre() {
  const p = new Part();
  p.lathe(TREAD_FACETS, [
    [.01,-.43,0x26292f], [.70,-.50,0x373c42], [.95,-.41,0x25292f], [1,-.29,0x33353a],
    [1,-.18,0x34363a], [.983,-.15,0x171a1f], [1,-.12,0x33373c],
    [1,.12,0x33373c], [.983,.15,0x171a1f], [1,.18,0x34363a],
    [1,.29,0x33353a], [.95,.41,0x252a2f], [.81,.487,0x32343a], [.76,.49,0x373c43],
    [.74,.497,0x47494c], [.72,.498,0x303238], [.59,.478,0x24272d], [.01,.43,0x21262c],
  ]);
  return p.geometry();
}

export const tyreMesh = tyre();

function rim() {
  const p = new Part();
  p.lathe(24, [[.552,-.05,0x46525d],[.552,.018,0x939fa9],[.529,.03,0xe4e6df],[.501,.018,0xebedea],
    [.489,.001,0x737e85],[.454,.009,0xbac2c5],[.296,.009,0xb9bfc4],[.284,.028,0xe4e4dc],
    [.217,.03,0x969fa4],[.19,.046,0x666e72],[.152,.082,0xa8b4bb],[.115,.09,0xd5d9d9],[.004,.09,0xb5b8b8]]);
  // Radiused vent surrounds, wheel bolts, a capped hub and one tyre valve.
  const inset = (t: number,r0: number, dr: number, da: number, z: number, paint: number, n: number) => {
    const at = (r: number, a: number, h: number, c: number) => p.vertex(r*Math.cos(a),r*Math.sin(a),h,c);
    const ring = (j: number,k: number) => {
      const f = tau*j/n, scale = k ? .81 : 1;
      return at(r0+dr*Math.cos(f)*scale,t+da*Math.sin(f)*scale,z+k*.006,k ? paint : 0x74818a);
    };
    const centre = at(r0,t,z+.006,paint);
    for (let j=0;j<n;j++) {
      const a = ring(j,1), b = ring(j+1,1);
      p.quad(ring(j,0),ring(j+1,0),b,a);
      p.face(centre,a,b);
    }
  };
  for (let j=0;j<10;j++) {
    const t = tau*j/10;
    inset(t,.38,.064,.172,.011,0x253039,8);
    inset(t+.31,.247,.023,.098,.035,0xd4d9da,6);
  }
  inset(.31,.484,.023,.07,.027,0xd45624,6);
  return p.geometry();
}

function leg() {
  const p = new Part();
  // Stepped outer cylinder and the exposed chrome of the oleo.
  p.lathe(8, [[.95,0,0x606976],[.95,.08,0x909da8],[.68,.10,0x788691],[.68,.36,0xd4dbe0],
    [1.1,.37,0x8c9699],[1.1,.42,0x656c75],[.88,.43,0x949fa7],[.88,.88,0xa6afb6],[1.22,.89,0x65717e],[1.22,1,0x616d78]]);
  return p.geometry().rotateX(-Math.PI/2);
}

function beam() {
  const p = new Part();
  p.prism([[-.5,-.32],[-.37,-.5],[.37,-.5],[.5,-.32],[.5,.38],[.38,.5],[-.38,.5],[-.5,.38]],
    -.5, .5, 0x929da5,0x555f69);
  return p.geometry();
}

/** Tapered rotating blades with a swept tip, a shallow conical spinner and a
 * painted spiral. The inlet tunnel and lip remain fixed to the nacelle. */
function turbine() {
  const p = new Part();
  const disk = (radius: number, a: number, x: number, paint: number) =>
    p.vertex(x, radius * Math.cos(a), radius * Math.sin(a), paint);
  for (let i=0;i<20;i++) {
    const a = tau*i/20;
    // Chord and twist vary along each blade. A narrow metal leading
    // edge catches light even when the swept suction side is in shade.
    let previous:number[]=[];
    for (const [r,shift,x,width,twist] of [[.19,0,.033,.29,.10],[.34,.075,.045,.284,.11],
      [.53,.127,.038,.27,.123],[.75,.132,.019,.26,.11],[.91,.087,.021,.242,.084],[.994,.04,.028,.226,.072]]) {
      const row=[disk(r,a+shift,x,0xb1b3b1),disk(r,a+shift+.014,x+.002,0x7a898e),
        disk(r,a+shift+width*.53,x-twist*.26,0x4a565d),disk(r,a+shift+width,x-twist,0x29363e)];
      if (previous.length) for (let j=0;j<3;j++) p.quad(previous[j],row[j],row[j+1],previous[j+1]);
      previous=row;
    }
    const next = a + tau/20;
    const metal = 0x28323b;
    p.quad(disk(.25,a,0,metal),disk(.25,next,0,metal),disk(.13,next,.28,0x1d252c),disk(.13,a,.28,0x1d252c));
    p.quad(disk(.13,a,.28,metal),disk(.13,next,.28,metal),disk(.002,next,.33,0x151d23),disk(.002,a,.33,0x151d23));
  }
  const spiral = (i: number, width: number) => {
    const r = .022 + i * .011 + width;
    const x = r < .13 ? .334 - r*.39 : .285 - (r-.13)*2.30;
    return disk(r, i * .355, x + .01, 0xe6dfc8);
  };
  for (let i=0;i<17;i++) p.quad(spiral(i,0),spiral(i,.019),spiral(i+1,.019),spiral(i+1,0));
  return p.geometry(true);
}

function throat() {
  const p = new Part();
  // Axis initially Z, then +X. A dark backing eliminates daylight through the fan.
  p.lathe(48, [[.004,-.30,0x0c1216],[1.012,-.30,0x12191f],[1.012,-.17,0x171c21],
    [1.012,.10,0x222a31],[1.016,.13,0x323b41],[1.019,.70,0x505961],[1.020,.72,0x323e46],
    [1.024,.81,0x737e85],[1.044,.923,0xa5aeb5],[1.076,.980,0xced6d6],
    [1.118,.995,0xced5d5],[1.153,.972,0x90989c],[1.194,.82,0x586168]]);
  return p.geometry(true).rotateY(Math.PI/2);
}

// A few pixels across. Preserve every wheel and engine, replacing the tiny
// rotating detail by its mean tone and keeping a closed silhouette.
function distantWheel() {
  const p = new Part();
  p.lathe(8, [[.004,-.49,0x70757a],[1,-.41,0x161a20],[1,.41,0x161a20],[.004,.49,0x70757a]]);
  return p.geometry();
}

function distantIntake() {
  const p = new Part();
  p.lathe(12, [[.004,.19,0x1d2832],[1,.19,0x29333a],[1.08,.95,0x4c5661],[1.16,.98,0x9aa7b1]]);
  return p.geometry().rotateY(Math.PI/2);
}

function panel(spoiler: boolean) {
  const p = new Part();
  if (spoiler) p.prism([[-1,-.35],[0,-.5],[0,.5],[-1,.35]],-.5,.5,0xbac2ca,0x737e88);
  else p.prism([[-1,-.11],[-.19,-.48],[-.05,-.37],[0,0],[-.05,.4],[-.28,.5],[-1,.11]],
    -.5,.5,0xb2bdc6,0x697989);
  return p.geometry();
}

function cover(door = false) {
  const p = new Part();
  const pale = 0xc5cbd1, trim = 0x87929a;
  if (door) p.prism([[-.5,0],[.5,0],[.5,1],[-.5,1]], -.5,.5,trim,pale);
  else p.prism([[-.32,0],[.25,0],[.46,.19],[.5,1],[-.5,1],[-.44,.09]], -.5,.5,trim,pale);
  for (const side of [-1,1]) {
    const tab = (x: number,y: number,w: number,h: number,paint: number,offset=.54) => {
      const z = side*offset;
      const a=p.vertex(x,y,z,paint), b=p.vertex(x+w,y,z,paint);
      const c=p.vertex(x+w,y+h,z,paint), d=p.vertex(x,y+h,z,paint);
      if(side>0)p.quad(a,b,c,d);else p.quad(a,d,c,b);
    };
    tab(-.36,.23,.72,.012,0x8d99a1);
    tab(-.45,.86,.9,.014,0x828d97);
    for(const x of [-.38,.35]) for(const y of [.18,.27,.48,.69,.89]) tab(x,y,.017,.014,0x6a7682);
    tab(-.15,.072,.30,.057,0x626e77);
    tab(-.128,.079,.257,.037,0x9fa9b1,.59);
  }
  return p.geometry();
}

export const aircraftHardware = {
  tyre: tyreMesh, rim: rim(), leg: leg(), beam: beam(), cover: cover(), door: cover(true),
  fan: turbine(), inlet: throat(), flap: panel(false), spoiler: panel(true),
  wheelFar: distantWheel(), inletFar: distantIntake(),
};
