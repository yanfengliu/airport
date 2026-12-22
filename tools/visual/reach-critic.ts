// Compare the visible signal of the active passenger with the same
// person and case alone at precisely the same projection. Check a whole
// beat across angles. Looking under the other side of a locker might
// obscure a hand in a single shot without ruining the sequence.
import { carryOnKey } from '../../src/sim/terminal/inspect.ts';
import { results, type Finding } from './critic-result.ts';

interface Area {
  body: number;
  head: number;
  hands: [number,number];
  bag: number;
  residual?: number;
}

interface Signal {
  key: number;
  phase: number;
  visible: Area;
  isolated: Area;
  casePresent: boolean;
}

interface Frame {
  ms: number;
  file?: string;
  index?: number;
  row: Record<string,{ serial:number; member:number; bin?:number }>;
  reach?: Record<string,Signal | null>;
}

interface Sequence {
  target: string;
  arriving?: boolean;
  reachMasks?: boolean;
  viewport: { width:number; height:number };
  views: Record<string,{ frames:Frame[]; camera:{ anchor:{ collecting?:{ seat:string }[] } } }>;
}

function valid(signal:Signal, key:number, pixels:number):boolean {
  if (signal.key!==key || !(signal.phase>=0 && signal.phase<=1) || typeof signal.casePresent!=='boolean') return false;
  for (const area of [signal.visible,signal.isolated]) {
    if (area?.hands?.length!==2) return false;
    const noise = area.residual ?? 0;
    if (!Number.isInteger(noise) || noise<0 || noise>(signal.casePresent ? 0 : 2)) return false;
    if (![area.body,area.head,...area.hands,area.bag].every(n=>Number.isInteger(n) && n>=0 && n<=pixels)) return false;
    if (area.head+area.hands[0]+area.hands[1]>area.body+4 || (!signal.casePresent && area.bag>0)) return false;
  }
  return true;
}

function assess({visible,isolated,casePresent}:Signal, pixels:number) {
  const hands = (x:Area) => x.hands[0]+x.hands[1];
  const clear = (light:number,bare:number,minimum:number) => light>=pixels*minimum && light>=bare*.25;
  const person = clear(visible.body,isolated.body,.003);
  const face = clear(visible.head,isolated.head,.00045);
  const palm = clear(hands(visible),hands(isolated),.00004);
  const load = casePresent && clear(visible.bag,isolated.bag,.00045);
  return { person, face, palm, load };
}

export function critiqueReach(record: Sequence) {
  const findings: Finding[] = [];
  const fix = 'Record a fresh clip with --visibility and --video. Inspect the opposite row and the underside of the locker.';
  if (!record.reachMasks) return results([{ check:'Hand and case visibility', location:'Replay', severity:'unavailable',
    value:'No paired depth tests', tolerance:'Rendered hand and bag samples during the lift', suggestion:fix }],[],[]);
  const pixels = record.viewport.width * record.viewport.height;
  const beats = new Map<string,Map<number,boolean>>();
  let count = 0;
  for (const [name,view] of Object.entries(record.views)) {
    const seats = record.arriving ? view.camera.anchor.collecting?.map(p=>p.seat) ?? [] : [record.target];
    for (const seat of seats) {
      const turns = seat===record.target;
      const contact = (beat:string) => {
        const key = seat+' '+beat;
        const points = beats.get(key) ?? new Map<number,boolean>();
        beats.set(key,points);
        return points;
      };
      const action = contact('lift'), panel = turns ? contact('lid') : null;
      const label = name+' '+seat;
      const missing:number[] = [], obscured:number[] = [], faces:number[] = [], failures:string[] = [];
      const blocked:number[] = [];
      let swings=0, lifts=0, samples=0;
      for (const f of view.frames) {
        const rider = f.row[seat];
        if (rider?.bin===undefined || !(f.file || (f.index!==undefined && f.ms%200===0))) continue;
        const signal = f.reach?.[seat];
        if (!signal || !valid(signal,carryOnKey(rider.serial,rider.member),pixels)) {
          missing.push(f.ms);
          continue;
        }
        count++;
        // The lift runs from the handle exchange to the push onto
        // the shelf, traversed in reverse by arriving passengers.
        const result = assess(signal,pixels);
        samples++;
        if (!result.face) faces.push(f.ms);
        // The second owner on arrival uses the already open lid.
        const t = signal.phase;
        if (panel && ((t>=.83 && t<=.94) || (!record.arriving && t>=.072 && t<=.192))) {
          swings++;
          const shown = result.person && result.palm;
          panel.set(f.ms,shown || !!panel.get(f.ms));
          if (!shown) blocked.push(f.ms);
        }
        if (signal.phase<.4 || signal.phase>.715) continue;
        lifts++;
        const seen = result.person && result.palm && result.load;
        action.set(f.ms,seen || !!action.get(f.ms));
        if (!seen) {
          obscured.push(f.ms);
          if (!failures.length) {
            if (!result.person) failures.push('body');
            if (!result.palm) failures.push('hands');
            if (!result.load) failures.push('bag');
          }
        }
      }
      const at = (list:number[]) => label+(list.length ? ' at '+list[0]/1000+' s' : '');
      if (turns) findings.push({
        check:'Hand during the lid swing',location:at(blocked),severity:swings ? blocked.length ? 'warn':'pass' : 'unavailable',
        value:(swings-blocked.length)+'/'+swings, tolerance:'At least one hand remains visible during each sampled lid movement',
        suggestion:fix,
      });
      findings.push({
        check:'Identity masks',location:at(missing),severity:missing.length || !samples ? 'fail':'pass',
        value:samples+' valid, '+missing.length+' missing or invalid',tolerance:'Every scheduled probe belongs to the active passenger',
        suggestion:fix,
      },{
        check:'Head in view',location:at(faces),severity:faces.length>samples*.25 ? 'warn':'pass',
        value:(samples-faces.length)+'/'+samples, tolerance:'Head visible in 75% of stop samples or more',
        suggestion:'Check whether a bin or the edge of the frame hides the head for too long.',
      },{
        check:'Visible lift',location:at(obscured),severity:lifts ? obscured.length>lifts*.25 ? 'warn':'pass' : 'unavailable',
        value:(lifts-obscured.length)+'/'+lifts+(failures.length ? ' · '+failures.join(' and ')+' obscured' : ''),
        tolerance:'At least 75% of lift samples show a hand and the load in this angle',suggestion:fix,
      });
    }
  }

  if (!beats.size) findings.push({ check:'Identity masks',location:'Manifest',severity:'fail',value:0,
    tolerance:'A view with a known subject',suggestion:fix });
  for (const [seat,action] of beats) {
    const hidden = [...action.keys()].filter(ms=>!action.get(ms));
    const fraction = hidden.length/action.size;
    findings.push({check:'Coverage across angles', location:seat+(hidden.length ? ' at '+hidden[0]/1000+' s' : ''),
      value:(action.size-hidden.length)+'/'+action.size+' samples', severity:action.size<2 ? 'unavailable'
        : fraction>.25 ? 'fail' : fraction>0 ? 'warn':'pass',
      tolerance:'One or more angles show the hand in at least 75% of this action, plus the case during lifting. Minimum two samples.',
      suggestion:fix });
  }
  return results(findings,[count+' paired visibility samples in the real cabin and in isolation'],[
    'Signed direct MSAA colour differences estimate visible area before contact shading. A quarter of the isolated signal must remain.',
    'The minimum frame areas are 0.3% for a person, 0.045% for the head and bag, and 0.004% for hands combined.',
    'Without a tagged case, at most two pixels of opposite-sign residual may be reported separately. They never count as luggage.',
    'Measures visibility in the recorded framing, including self-occlusion. Does not prove grip, comprehension or eye direction.',
  ]);
}
