import type { CabinAction, CabinAngle, CabinView } from '../app/cabins.ts';
import { cabinOf } from '../shared/cabin.ts';
import { el, setText } from './dom.ts';

/** Contextual controls for the flight under the camera. Keep the viewer's
 * pause, speed and time controls available while watching either flow. */
export function cabinBar(root: HTMLElement, choose: (action: CabinAction) => void) {
  const gate = el('strong', { class: 'cabin-gate' });
  const route = el('strong', { class: 'cabin-route' });
  const progress = el('span', { class: 'cabin-progress' });
  const chip = (id: CabinAction, text: string, title: string) => el('button', {
    class: 'chip', text, title,
    attrs: { type: 'button', 'data-cabin': id, 'aria-label': title },
    on: { click: () => choose(id) },
  });
  const deck = chip('deck', 'Upper deck', 'Switch between main and upper deck');
  const angles = [
    chip('cutaway', 'Rows', 'Look down into the active rows'),
    chip('aisle', 'Aisle', 'Stand in the aisle'),
    chip('door', 'Door', 'Watch passengers at the jet bridge door'),
    chip('whole', 'Plan', 'See the whole cabin'),
  ];
  const arriving = chip('arriving', 'Getting off', 'Find a flight letting passengers off');
  const boarding = chip('boarding', 'Boarding', 'Find a flight taking passengers on');
  const leave = chip('leave', '×', 'Return to the apron');
  const bar = el('section', { class: 'cabin-bar group', attrs: { 'aria-label': 'Aircraft cabin' } }, [
    gate, el('div', { class: 'cabin-details' }, [route, progress]),
    el('div', { class: 'cabin-buttons' }, [...angles, deck]),
    el('div', { class: 'cabin-buttons' }, [arriving, boarding]), leave,
  ]);
  bar.hidden = true;
  root.append(bar);
  return (current: CabinView | undefined, angle: CabinAngle | undefined, canArrive: boolean, canBoard: boolean) => {
    if (bar.hidden === !!current) bar.hidden = !current;
    if (!current) return;
    const { plane, inbound, outbound, level } = current, v = plane.visit, r = v.rotation;
    setText(gate, v.stand);
    const trip = inbound ? r.arrFlight + ' · ' + r.from + ' → SFO' : r.depFlight + ' · SFO → ' + r.to;
    setText(route, trip + ' · ' + plane.type.id);
    setText(progress, inbound ? 'Getting off · ' + Math.max(0, r.paxIn - v.deplaned) + ' remaining'
      : outbound ? 'Boarding · ' + outbound.settled + ' seated' : 'At gate');
    const single = cabinOf(plane.type).decks.length === 1;
    if (deck.hidden !== single) deck.hidden = single;
    setText(deck, level ? 'Main deck' : 'Upper deck');
    if (arriving.disabled === canArrive) arriving.disabled = !canArrive;
    if (boarding.disabled === canBoard) boarding.disabled = !canBoard;
    for (const button of angles) {
      const on = button.dataset.cabin === angle;
      if (button.getAttribute('aria-pressed') !== String(on)) {
        button.classList.toggle('on', on);
        button.setAttribute('aria-pressed', String(on));
      }
    }
  };
}
