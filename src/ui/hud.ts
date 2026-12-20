// The heads-up display: clock and speed, quick jumps through the day, camera presets, credits.

import type { Preset } from '../app/presets.ts';
import { formatClock } from '../shared/sun.ts';
import { el, setText } from './dom.ts';

export const SPEEDS = [0, 1, 5, 15, 60] as const;

export const DAY_JUMPS: { id: string; label: string; seconds: number }[] = [
  { id: 'dawn', label: 'Dawn', seconds: 6.75 * 3600 },
  { id: 'day', label: 'Day', seconds: 12.5 * 3600 },
  { id: 'dusk', label: 'Dusk', seconds: 19 * 3600 },
  { id: 'night', label: 'Night', seconds: 22.5 * 3600 },
];

/** What the view shows of the terminals: their roofs, or one level inside them. */
export type Inside = 'off' | 'departures' | 'arrivals' | 'baggage';
export const INSIDE: { id: Inside; label: string; title: string }[] = [
  { id: 'off', label: 'Roofs', title: 'Show the terminals from outside (I cycles)' },
  { id: 'departures', label: 'Departures', title: 'Lift the roofs: check-in, security, shops and gates (I cycles)' },
  { id: 'arrivals', label: 'Arrivals', title: 'Lift the roofs: baggage claim and the way out (I cycles)' },
  { id: 'baggage', label: 'Baggage', title: 'Lift the floors: baggage handling halls, conveyors, sorting and personnel (I cycles)' },
];

/** Panels the top bar opens and closes, with the key that does the same. */
export type PanelId = 'flights' | 'ops' | 'map';
export const PANELS: { id: PanelId; label: string; key: string; title: string }[] = [
  { id: 'map', label: 'Map', key: 'M', title: 'Passenger terminal maps and destinations (M)' },
  { id: 'flights', label: 'Flights', key: 'B', title: 'Departure and arrival boards (B)' },
  { id: 'ops', label: 'Operations', key: 'O', title: 'Runways, weather, delays, security, bags and roads (O)' },
];

export interface HudActions {
  setSpeed(speed: number): void;
  jumpTo(secondsOfDay: number): void;
  goToPreset(id: string): void;
  setInside(inside: Inside): void;
  togglePanel(id: PanelId): void;
}

export interface HudState {
  secondsOfDay: number;
  speed: number;
  cabinUnavailable: boolean;
  presetId: string | null;
  inside: Inside;
  panels: Record<PanelId, boolean>;
}

export interface Hud {
  update(state: HudState): void;
  setVisible(visible: boolean): void;
  readonly visible: boolean;
}

function brand(attribution: string, models: boolean): HTMLElement {
  const [source, url] = attribution.split(', ');
  const link = (text: string, href: string, title: string) =>
    el('a', { text, title, attrs: { href, target: '_blank', rel: 'noopener noreferrer' } });
  const credit = el('div', { class: 'credit' }, [link(source, url, 'Map data · Open Database License')]);
  if (models) credit.append(' · ', link('Polyfork', './models/CREDITS.md', 'Model credits · CC BY 4.0'),
    ' · ', link('Form Foundry', './models/foundry/LICENSE.txt', 'Model credits · MIT'));
  return el('div', { class: 'brand' }, [
    el('span', { class: 'brand-code', text: 'SFO' }),
    el('div', {}, [el('div', { class: 'brand-name', text: 'San Francisco International' }), credit]),
  ]);
}

function viewGroup(label: string, path: string, buttons: HTMLButtonElement[]): HTMLElement {
  const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  icon.setAttribute('viewBox', '0 0 24 24');
  icon.setAttribute('aria-hidden', 'true');
  const line = document.createElementNS(icon.namespaceURI, 'path');
  line.setAttribute('d', path);
  icon.append(line);
  return el('div', { class: 'view-group', attrs: { role: 'group', 'aria-label': label } }, [icon, ...buttons]);
}

function press(button: HTMLButtonElement, on: boolean): void {
  button.classList.toggle('on', on);
  button.setAttribute('aria-pressed', String(on));
}

export function createHud(root: HTMLElement, presets: readonly Preset[], attribution: string, models: boolean, actions: HudActions): Hud {
  const clock = el('div', { class: 'clock', text: '--:--' });
  const phase = el('div', { class: 'phase', text: '' });

  const speedButtons = SPEEDS.map((speed) =>
    el('button', {
      class: 'chip',
      text: speed === 0 ? 'Pause' : `${speed}×`,
      title: speed === 0 ? 'Pause (Space)' : `Run at ${speed}× real time`,
      attrs: { 'data-speed': String(speed), type: 'button' },
      on: { click: () => actions.setSpeed(speed) },
    }),
  );
  const jumpButtons = DAY_JUMPS.map((jump) =>
    el('button', {
      class: 'chip ghost',
      text: jump.label,
      title: `Jump to ${formatClock(jump.seconds)}`,
      attrs: { 'data-jump': jump.id, type: 'button' },
      on: { click: () => actions.jumpTo(jump.seconds) },
    }),
  );
  const presetButtons = presets.map((preset, index) =>
    el('button', {
      class: 'chip',
      text: preset.label,
      title: preset.id === 'cabin' ? 'Look inside the selected aircraft or find an active cabin (C)' : index < 9 ? `${preset.label} (key ${index + 1})` : preset.label,
      attrs: { 'data-preset': preset.id, type: 'button' },
      on: { click: () => actions.goToPreset(preset.id) },
    }),
  );
  const insideButtons = INSIDE.map((option) =>
    el('button', {
      class: 'chip',
      text: option.label,
      title: option.title,
      attrs: { 'data-inside': option.id, type: 'button' },
      on: { click: () => actions.setInside(option.id) },
    }),
  );
  const panelButtons = PANELS.map((panel) =>
    el('button', {
      class: 'chip ghost',
      text: panel.label,
      title: panel.title,
      attrs: { 'data-panel': panel.id, type: 'button' },
      on: { click: () => actions.togglePanel(panel.id) },
    }),
  );
  const cabins = presetButtons.find(button => button.dataset.preset === 'cabin')!;
  const cabinTitle = cabins.title;

  const top = el('div', { class: 'bar top' }, [
    el('div', { class: 'group' }, [clock, phase]),
    el('div', { class: 'group', attrs: { role: 'group', 'aria-label': 'Simulation speed' } }, speedButtons),
    el('div', { class: 'group', attrs: { role: 'group', 'aria-label': 'Time of day' } }, jumpButtons),
    el('div', { class: 'group', attrs: { role: 'group', 'aria-label': 'Panels' } }, panelButtons),
  ]);
  const views = el('nav', { class: 'bar bottom group', attrs: { 'aria-label': 'Views' } }, [
    viewGroup('Camera views', 'M4 6h4l2-3h4l2 3h4a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2ZM16 13a4 4 0 1 1-8 0 4 4 0 0 1 8 0Z', presetButtons),
    viewGroup('Inside the terminals', 'M2 7l10-5 10 5-10 5ZM2 12l10 5 10-5M2 17l10 5 10-5', insideButtons),
  ]);
  root.append(el('div', { class: 'masthead' }, [brand(attribution, models), top]), views);

  let shownSpeed = -1;
  let shownPreset: string | null | undefined;
  let shownInside: Inside | undefined;
  return {
    update(state: HudState): void {
      setText(clock, formatClock(state.secondsOfDay, true));
      const hour = state.secondsOfDay / 3600;
      setText(phase, hour < 5.5 ? 'Night' : hour < 7.5 ? 'Dawn' : hour < 18 ? 'Day' : hour < 20 ? 'Dusk' : 'Night');
      if (cabins.disabled !== state.cabinUnavailable) {
        cabins.disabled = state.cabinUnavailable;
        cabins.title = cabins.disabled ? 'The selected aircraft needs a docked jet bridge' : cabinTitle;
      }
      if (state.speed !== shownSpeed) {
        shownSpeed = state.speed;
        for (const button of speedButtons) button.classList.toggle('on', Number(button.dataset.speed) === state.speed);
      }
      if (state.presetId !== shownPreset) {
        shownPreset = state.presetId;
        for (const button of presetButtons) press(button, button.dataset.preset === state.presetId);
      }
      if (state.inside !== shownInside) {
        shownInside = state.inside;
        for (const button of insideButtons) press(button, button.dataset.inside === state.inside);
      }
      for (const button of panelButtons) button.classList.toggle('on', state.panels[button.dataset.panel as PanelId]);
    },
    setVisible(visible: boolean): void {
      // The map's credit stays on screen whatever else is hidden: the data's licence asks for it.
      root.classList.toggle('hud-hidden', !visible);
    },
    get visible(): boolean {
      return !root.classList.contains('hud-hidden');
    },
  };
}
