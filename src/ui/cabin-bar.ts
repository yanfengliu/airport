import type { CabinAction, CabinAngle, CabinView } from '../app/cabins.ts';
import { isDeparture, PHASES } from '../app/inspect.ts';
import { cabinOf } from '../shared/cabin.ts';
import { nextCollections } from '../sim/terminal/cabin-collection.ts';
import type { Occupant } from '../sim/terminal/cabin-traffic.ts';
import { el, setText } from './dom.ts';

/** Place the label clear of the selected face or handle. It passes
 * pointer events through so the marked object can still be clicked. */
export function cabinPointer(root: HTMLElement) {
  const code = el('strong'), description = el('span');
  const panel = el('span', { class: 'cabin-caption' }, [code, description]);
  const pin = el('div', { class: 'cabin-pointer', attrs: { 'aria-hidden': 'true' } }, [panel]);
  pin.hidden = true;
  root.append(pin);
  return (item?: { seat: string; label: string }, point?: { x: number; y: number; onScreen: boolean }) => {
    pin.hidden = !item || !point?.onScreen;
    if (!item || !point?.onScreen) return;
    setText(code, item.seat);
    setText(description, item.label);
    pin.style.left = Math.round(point.x) + 'px';
    pin.style.top = Math.round(point.y) + 'px';
    pin.classList.toggle('left', point.x > innerWidth - 220);
    pin.classList.toggle('below', point.y < 186);
  };
}

/** Contextual controls for the flight under the camera. Keep the viewer's
 * pause, speed and time controls available while watching either flow. */
export function cabinBar(root: HTMLElement, choose: (action: CabinAction) => void,
  follow: (serial: number, member: number) => void) {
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
    chip('aisle', 'Aisle', 'Look down the aisle or towards the selected passenger’s row'),
    chip('seat', 'Seat', 'Look across the aisle from a window seat'),
    chip('door', 'Door', 'Look across the forward galley at the door'),
    chip('whole', 'Plan', 'See the whole cabin'),
  ];
  const arriving = chip('arriving', 'Getting off', 'Find a flight letting passengers off');
  const boarding = chip('boarding', 'Boarding', 'Find a flight taking passengers on');
  const leave = chip('leave', '×', 'Return to the exterior view');
  const controls = el('div', { class: 'cabin-controls' }, [
    gate, el('div', { class: 'cabin-details' }, [route, progress]),
    el('div', { class: 'cabin-buttons' }, [...angles, deck]),
    el('div', { class: 'cabin-buttons' }, [arriving, boarding]), leave,
  ]);
  const seats = el('div', { class: 'door-seats' });
  const label = el('span'), hint = el('span');
  const order = el('div', { class: 'door-order' }, [label, seats, hint]);
  order.hidden = true;
  const bar = el('section', { class: 'cabin-bar group', attrs: { 'aria-label': 'Aircraft cabin' } }, [controls, order]);
  // Bind each button to a traveller. Keep keyboard focus on the
  // same person as neighbours join or leave the strip.
  const buttons = new Map<Occupant, HTMLButtonElement>();
  function seatStrip(room?: CabinView, time = 0) {
    const { inbound, outbound } = room ?? {};
    const bags = room && inbound && !room.seated ? nextCollections(inbound, room.level, time, 8) : undefined;
    const recent: Occupant[] = bags ? bags.next.map(item => item.rider)
      : !room?.seated ? outbound?.entered.slice(-8) ?? [] : [];
    if (order.hidden === !!recent.length) order.hidden = !recent.length;
    if (recent.length) {
      order.classList.toggle('collections', !!bags);
      setText(label, bags ? 'Overhead bags' : 'Through the door');
      setText(hint, bags ? (bags.next[0].start < bags.now ? 'Collecting now' : 'Up next') : '← Latest');
      hint.classList.toggle('collecting', !!bags && bags.next[0].start < bags.now);
    }
    for (const [p, button] of buttons) if (!recent.includes(p)) {
      button.remove();
      buttons.delete(p);
    }
    for (const [i, p] of recent.entries()) {
      const { party, member, route: { seat } } = p;
      const active = bags && bags.next[i].start < bags.now;
      let button = buttons.get(p);
      if (!button) {
        button = el('button', {
          class: 'door-seat' + (member && !bags ? ' companion' : ''), text: seat.label,
          attrs: { type: 'button', 'data-seat': seat.label },
          on: { click: () => follow(party.serial, member) },
        });
        buttons.set(p, button);
      }
      if (seats.children[i] !== button) seats.insertBefore(button, seats.children[i] ?? null);
      if (button.title && button.classList.contains('collecting') === !!active) continue;
      button.classList.toggle('collecting', !!active);
      const detail = 'boardingGroup' in p ? 'Group ' + p.boardingGroup :
        active ? 'Collecting a bag' : 'Waiting to collect a bag';
      const title = 'Follow ' + seat.label + ' · ' + detail + (party.size > 1 ? ' · Party of ' + party.size : ' · Travelling alone');
      button.title = title;
      button.setAttribute('aria-label', title);
    }
  }
  bar.hidden = true;
  root.append(bar);
  return (current: CabinView | undefined, angle: CabinAngle | undefined, canArrive: boolean, canBoard: boolean, time: number) => {
    if (bar.hidden === !!current) bar.hidden = !current;
    if (!current) { seatStrip(); return; }
    const { plane, inbound, outbound, level } = current, v = plane.visit, r = v.rotation;
    const departing = !inbound && (!!outbound || isDeparture(plane));
    setText(gate, plane.phase === 'parked' ? v.stand : (departing ? v.departureRunway : v.arrivalRunway) || v.stand);
    const trip = departing ? r.depFlight + ' · SFO → ' + r.to : r.arrFlight + ' · ' + r.from + ' → SFO';
    setText(route, trip + ' · ' + plane.type.id);
    const phase = plane.phase === 'parked' && v.doorsClosed ? 'Doors closed' : PHASES[plane.phase];
    seatStrip(current, time);
    setText(progress, current.seated ? phase + ' · ' + current.seated.length + ' seated'
      : inbound ? 'Getting off · ' + Math.max(0, r.paxIn - v.deplaned) + ' remaining'
      : outbound ? 'Boarding · ' + outbound.activeGroupLabel + ' · ' + outbound.settled + ' seated' : 'At gate');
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
