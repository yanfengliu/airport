// Audit a flight in simulation time. Change only which bank the first
// two passengers sit on. Ticket number, bags, aircraft and door stay fixed.
import { pathToFileURL } from 'node:url';
import { cabinOf } from '../../src/shared/cabin.ts';
import { Aircraft } from '../../src/sim/airside/aircraft.ts';
import type { Visit } from '../../src/sim/airside/flights.ts';
import { CONFIG } from '../../src/sim/config.ts';
import { AIRCRAFT, AIRLINES } from '../../src/sim/fleet.ts';
import { Rng } from '../../src/sim/rng.ts';
import { BoardingCabin } from '../../src/sim/terminal/cabin-traffic.ts';
import { cabinWalk, type CabinWalker } from '../../src/sim/terminal/cabin-walk.ts';
import { People, ROLE } from '../../src/sim/terminal/people.ts';

const type = AIRCRAFT.A21N;
const seats = cabinOf(type).seats;
const { dt } = CONFIG;
const scenarios = [
  // Lower/upper deciles and centres read approximately from the blue
  // boxes in Fig. 12 of Schultz (2018), doi:10.3390/aerospace5010027.
  { bank:'AB', name:'empty path', reference:[1.6,2.4,3.3] },
  { bank:'DB', name:'aisle occupied', reference:[9.1,10,11.6] },
  { bank:'AE', name:'middle occupied', reference:[10.7,12,12.9] },
  { bank:'DE', name:'both occupied', reference:[20.4,21.8,23.1] },
];

export function observeExchange(bank: string, seed: number, fps=0, stow=0) {
  const order = [...(bank+'F')].map(letter => seats.find(s=>s.label==='26'+letter)!);
  const visit = { id: 88, stand: 'A12', rotation: { type:type.id, paxOut:3 } } as Visit;
  const plane = new Aircraft(9,visit,type,AIRLINES[0]);
  const people = new People(4,[],()=>0);
  const outbound = new BoardingCabin(visit,1,new Rng(seed),order);
  const cabin = { plane, level:0, outbound };
  outbound.seated(2,()=>people.reserveSerial());
  const id = people.add(ROLE.passenger,0,0,0,1.2,0,0,1);
  people.cabinLuggage[id] = Number(stow>0);
  outbound.admit(people,id);
  outbound.receive(people,id);
  people.remove(id);
  const passenger = outbound.passengers[2];
  passenger.bagTime = stow;
  const trace: number[][] = [];
  const start = () => passenger.atRow + passenger.bagTime;
  let released = Infinity, closest = Infinity, finalCount = 0, moving = true;
  const frames = fps * dt;
  if (!Number.isInteger(frames)) throw Error('Expected an integral number of samples per simulation step');
  for (let now=0; now<180+stow; now+=dt) {
    moving = outbound.advance(now,dt);
    if (now < start()) continue;
    if (!Number.isFinite(released) && outbound.room===Infinity) released = now-start();
    if (frames) {
      for (let i=1; i<=frames; i++) {
        const walkers: CabinWalker[] = [];
        const at = now-dt+i/fps;
        cabinWalk(cabin,people,at,i/frames,p=>walkers.push(p));
        const snapshot = [at];
        for (const p of walkers) {
          const forward = p.x+.32*(p.rise??0);
          snapshot.push(p.rider.party.serial, forward, p.y, p.face, p.rise??-1, p.belt??-1,
            Number(p.bag), Number(p.waitingForRow??false), Number(p.yieldingRow??false));
          for (const q of walkers) if (q!==p) {
            closest = Math.min(closest,Math.hypot(forward-q.x-.32*(q.rise??0), p.y-q.y));
          }
        }
        trace.push(snapshot);
        finalCount = walkers.filter(p=>p.rise===0 && p.belt===1).length;
      }
    }
    if (!moving && (!frames || finalCount===3)) break;
  }
  if (moving || !Number.isFinite(released)) throw Error('Still blocked after three minutes at '+bank+' seed '+seed);
  const obstructed = passenger.clearAt===undefined ? passenger.entryTime : passenger.clearAt-start();
  return { trace, closest, obstructed, released, settled:outbound.settled, finalCount,
    exchanges:outbound.passengers.map(p=>p.yields?.length??0), doorTime:passenger.atRow, stow,
    serial:passenger.party.serial, seat:passenger.route.seat.label, wait:passenger.yieldDelay??0,
    steps:outbound.passengers.flatMap(p=>p.yields??[]), pace:passenger.stepTime };
}

const rounded = (n:number) => Number(n.toFixed(3));
export function critiqueBoarding(count=256) {
  const findings=[];
  const limits = [
    'Rough centres and deciles, 10 to 15 observations per condition. Timing components are estimates.',
    'The spacing check samples body centres. It cannot certify garment or contact geometry.',
    'Controlled A321neo exchange. The recorded airport flight has its own bookings, bags and timing.',
  ];
  let maximumLag=0;
  for (const {bank,name,reference} of scenarios) {
    const values: number[] = [];
    for (let seed=1; seed<=count; seed++) {
      const { obstructed,released,settled } = observeExchange(bank,seed);
      if (settled!==3 || !Number.isFinite(obstructed)) throw Error('Lost occupant in '+bank+' seed '+seed);
      values.push(obstructed);
      const lag=released-obstructed;
      maximumLag=Math.max(maximumLag, Math.abs(lag));
      if (lag < -1e-6) throw Error('Released the aisle before it cleared in '+bank+' seed '+seed);
    }
    values.sort((a,b)=>a-b);
    const times = [.1,.5,.9].map(q=>rounded(values[Math.floor((count-1)*q)]));
    // The graph resolves about 0.09 s per pixel. Allow one half-second
    // step at the centre and two steps in the sparsely observed tails.
    const pass = times.every((t,i)=>Math.abs(t-reference[i]) <= (i===1 ? dt : 2*dt));
    findings.push({ check:'Aisle obstruction in seconds', location:'A21N 26F · '+name, severity:pass?'pass':'fail',
      value:times, tolerance:'10th / 50th / 90th near '+reference.join(' / ')+' s, within 1 / 0.5 / 1 s',
      suggestion:pass?'':'Check reaction, row steps, and each return reservation separately.' });
  }
  const normal = observeExchange('DE',7,30,7);
  const other = observeExchange('DE',7,60,7);
  const slow = observeExchange('DE',7,60,76);
  const deterministic = normal.trace.length*2===other.trace.length && normal.trace.every((p,i)=>{
    const sample=other.trace[2*i+1];
    return p.length===sample.length && p.every((n,j)=>Math.abs(n-sample[j])<1e-7);
  });
  const recovered = slow.finalCount===3 && Math.abs(slow.obstructed-normal.obstructed)<1e-7;
  const clearance=Math.min(normal.closest,other.closest,slow.closest);
  const tests: [string, string|number, boolean, string, string][] = [
    ['Queue release lag',rounded(maximumLag),maximumLag<=dt+1e-6,'0 to '+dt+' s','Align the queue reservation with the last crossing.'],
    ['Identical poses at 30 and 60 Hz',normal.trace.length,deterministic,'all common samples within 1e-7','Inspect the first mismatched time, seat or belt.'],
    ['Long stow and recovery',slow.finalCount,recovered,'all three belted, same obstruction after 76 s stow','Check the two returns and belt delays.'],
    ['Minimum centre separation',rounded(clearance),clearance>.42,'above 0.42 m','Check the reserved step and return order.'],
  ];
  for (const [check,value,ok,tolerance,suggestion] of tests)
    findings.push({check,location:'A21N 26F',severity:ok?'pass':'fail',value,tolerance,suggestion:ok?'':suggestion});
  const fail=findings.filter(f=>f.severity==='fail').length;
  return { summary:{ pass:findings.length-fail, fail, warn:0, unavailable:0 },findings,
    coverage:[count+' seeds per arrangement', 'Schultz 2018, fig. 12 · https://doi.org/10.3390/aerospace5010027'], limits };
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href===import.meta.url) {
  const result = critiqueBoarding();
  console.log(JSON.stringify(result,null,2));
  if (result.summary.fail) process.exitCode=1;
}
