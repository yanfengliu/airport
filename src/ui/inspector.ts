// The inspector: a live simulation-grounded card about the entity picked on the map or flight
// board, with cross-links and camera Follow.

import { el, setText } from './dom.ts';

export interface InspectorLink {
  label: string;
  title?: string;
  onClick(): void;
}

export type InspectorValue = string | { text?: string; links: InspectorLink[] };

export interface InspectorInfo {
  kind?: 'aircraft' | 'person' | 'bag' | 'vehicle' | 'train' | 'destination';
  badge?: string;
  title: string;
  subtitle: string;
  rows: [string, InspectorValue][];
  following: boolean;
  canFollow?: boolean;
  canViewCabin?: boolean;
  /** Label of the previous entity when inspector navigation history is non-empty (shows `← Back`). */
  backLabel?: string;
}

export interface Inspector {
  root: HTMLElement;
  /** Fill the card, or hide it with null. */
  show(info: InspectorInfo | null): void;
}

export function createInspector(actions: { toggleFollow(): void; viewCabin(): void; close(): void; goBack(): void }): Inspector {
  const back = el('button', {
    class: 'inspect-back',
    text: '← Back',
    title: 'Return to previous entity',
    attrs: { type: 'button', 'data-action': 'back' },
    on: { click: () => actions.goBack() },
  });
  back.hidden = true;
  const cabin = el('button', {
    class: 'chip',
    title: 'Look down the aisle of this aircraft (C)',
    attrs: { type: 'button', 'data-action': 'cabin', 'aria-keyshortcuts': 'C' },
    on: { click: () => actions.viewCabin() },
  }, ['View cabin', el('kbd', { text: 'C', attrs: { 'aria-hidden': 'true' } })]);
  const unavailable = el('small', { text: 'Jet bridge required' });
  const cabinAction = el('div', { class: 'inspect-cabin' }, [cabin, unavailable]);
  const badge = el('div', { class: 'inspect-badge' });
  const title = el('div', { class: 'inspect-title' });
  const subtitle = el('div', { class: 'ops-dim' });
  const table = el('dl', { class: 'ops-stats' });
  const follow = el('button', { class: 'chip', text: 'Follow', title: 'Keep the camera on this selection (F)', attrs: { type: 'button', 'data-action': 'follow' }, on: { click: () => actions.toggleFollow() } });
  const close = el('button', { class: 'chip ghost', text: 'Close', title: 'Close (Esc)', attrs: { type: 'button', 'data-action': 'close' }, on: { click: () => actions.close() } });
  const root = el('aside', { class: 'panel inspector', attrs: { 'aria-label': 'Inspector' } }, [back, cabinAction, badge, title, subtitle, table, el('div', { class: 'ops-chips' }, [follow, close])]);
  root.hidden = true;
  const cells: { dt: HTMLElement; dd: HTMLElement; key: string }[] = [];
  return {
    root,
    show(info) {
      root.hidden = info === null;
      if (!info) {
        delete root.dataset.kind;
        back.hidden = true;
        setText(back, '');
        return;
      }
      root.dataset.kind = info.kind ?? 'aircraft';
      root.setAttribute('aria-label', info.badge ?? 'Inspector');
      back.hidden = !info.backLabel;
      setText(back, info.backLabel ? `← Back · ${info.backLabel}` : '');
      cabinAction.hidden = info.kind !== 'aircraft';
      cabin.disabled = !info.canViewCabin;
      unavailable.hidden = !cabin.disabled;
      badge.hidden = !info.badge;
      setText(badge, info.badge ?? '');
      setText(title, info.title);
      setText(subtitle, info.subtitle);
      info.rows.forEach(([label, value], i) => {
        let cell = cells[i];
        if (!cell) {
          cell = { dt: el('dt'), dd: el('dd'), key: '' };
          cells.push(cell);
          table.append(cell.dt, cell.dd);
        }
        setText(cell.dt, label);
        if (typeof value === 'string') {
          if (cell.key !== `s:${value}`) {
            cell.dd.replaceChildren();
            cell.dd.textContent = value;
            cell.key = `s:${value}`;
          }
        } else {
          const sig = `l:${info.title}|${info.subtitle}|${value.text ?? ''}|${value.links.map((l) => l.label).join('|')}`;
          if (cell.key !== sig) {
            cell.dd.replaceChildren();
            if (value.text) cell.dd.append(el('span', { class: 'inspect-note', text: value.text }));
            if (value.links.length) {
              const wrap = el('span', { class: 'inspect-links' });
              for (const link of value.links) {
                wrap.append(
                  el('button', {
                    class: 'inspect-link',
                    text: link.label,
                    title: link.title,
                    attrs: { type: 'button' },
                    on: { click: () => link.onClick() },
                  }),
                );
              }
              cell.dd.append(wrap);
            }
            cell.key = sig;
          }
        }
      });
      for (let i = info.rows.length; i < cells.length; i += 1) {
        cells[i].dt.remove();
        cells[i].dd.remove();
      }
      cells.length = info.rows.length;
      const canFollow = info.canFollow !== false;
      follow.hidden = !canFollow;
      follow.classList.toggle('on', canFollow && info.following);
      setText(follow, info.following ? 'Following' : 'Follow');
    },
  };
}
