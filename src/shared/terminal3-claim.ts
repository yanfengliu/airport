import type { PolygonData, Terminals } from './layout.ts';

// SFO public indoor map, Terminal 3, Level 1, checked 2026-11-28: https://www.flysfo.com/maps
// SFO's construction notice closes 1–3: https://www.flysfo.com/flight-info/alerts-advisories/terminal-3-construction-closures-passenger-impacts
// Local metres are registered to OSM Terminal 3 (way 23654700) in public/data/terminals.json.
// In the 1280 × 721 Level 1 capture, the curb corner on Courtyard 3 is pixel (960,675) =
// (-882.5,-148.3) m. The west corner of the E concourse tip is (1162,28) = (-818,63.6) m.
// Door labels 1, 4 and 5 independently fall within 2 m of OSM arrivals doors (-908.7,-133.9),
// (-961.4,-111.7) and (-980.2,-108.4). The building outline and door points are surveyed.
// The passenger-map silhouettes, including their dimensions and corner radii, are estimates.
const scaleX = 0.3267828729269742, scaleY = 0.00233406542696876;
const metresPerPixel = Math.hypot(scaleX,scaleY);
function toPlan(u:number, v:number) {
  const dx=u-960, dy=675-v;
  return {x:-882.5 + scaleX*dx - scaleY*dy, y:-148.3 + scaleY*dx + scaleX*dy};
}

export function hasTerminal3ClaimLayout(data: Pick<Terminals,'buildings'>): boolean {
  return data.buildings.some(b=>b.name==='Terminal 3');
}

// Trace the public side of the partition and the inside of the curved curb from the
// eastern side of the construction closure to Door 1. The northern edge at doors 5–7
// follows the OSM arrivals partition through (-994.4,-85.9). The curb edge is clipped
// inside the surveyed facade. OSM has no polygon for this ordinary claim hall.
const hallPixels = [
  [529,490],[546,487],[546,473],[565,472],[566,486],[619,483],[659,484],[697,487],[707,487],
  [714,490],[739,494],[777,507],[800,479],[814,480],[813,489],[847,505],
  [852,501],[867,509],[867,515],[925,544],[926,565],[937,574],
  [930,601],[912,619],[905,636],[875,621],[831,597],[781,575],
  [725,558],[669,547],[613,545],[563,549],[529,557],
];
export const terminal3ClaimHall: PolygonData = {outer:hallPixels.flatMap(([u,v])=>{
  const p=toPlan(u,v);return [p.x,p.y];
})};
export const terminal3ClaimEntrance = toPlan(718,532);

type Terminal3ClaimNumber = 4 | 5 | 6 | 7 | 8 | 9 | 10;
type PublicBelt = {number:Terminal3ClaimNumber; x:number; y:number; heading:number; length:number; width:number; outline:number[]};
// Each row gives the labelled island's centre in map pixels, long and short sides,
// clockwise angle on the screen and approximate corner radius, also in pixels.
const islands: readonly [Terminal3ClaimNumber,number,number,number,number,number,number][] = [
  [4,558.7,500.9,37.8,19.2,80.5,8],
  [5,628.2,494.8,65.4,38.3,178,7],
  [6,698.2,498,37.7,19.2,97.6,8],
  [7,787.2,524.2,47.5,16.8,108.4,7],
  [8,830.9,539.4,48.5,44.1,23.9,9],
  [9,868.0,558.3,44.6,16.7,117.8,7],
  [10,898.7,576.1,47.1,16.8,117.9,7],
];

export const terminal3ClaimBelts: PublicBelt[] = islands.map(([number,u,v,long,short,angle,r])=>{
  // The OSM arrivals partition behind 5 and 6 overlaps their mapped silhouettes.
  // Step those two models 4.6 m and 4.2 m toward the curb, leaving space to stand.
  const towardCurb = number===5 ? 14 : number===6 ? 13 : 0;
  const {x,y}=toPlan(u,v+towardCurb), length=long*metresPerPixel, width=short*metresPerPixel;
  const heading=Math.atan2(scaleY,scaleX)-angle*Math.PI/180;
  const radius=r*metresPerPixel, c=Math.cos(heading), s=Math.sin(heading), outline:number[]=[];
  for (let corner=0;corner<4;corner++) {
    const cx=(corner===0 || corner===3 ? 1 : -1)*(length/2-radius);
    const cy=(corner<2 ? 1 : -1)*(width/2-radius);
    for (let sample=0;sample<=3;sample++) {
      const a=(corner+sample/3)*Math.PI/2;
      const dx=cx+radius*Math.cos(a), dy=cy+radius*Math.sin(a);
      outline.push(x+c*dx-s*dy,y+s*dx+c*dy);
    }
  }
  return {number,x,y,heading,length,width,outline};
});
