import { useState, type ReactNode } from 'react';
import type { Prestation } from '../types';
import { Icon } from './Icon';

/*
 * Mes prestations › Calendrier : le mois en grille, chaque presta colorée selon où elle en est :
 *  - validée (complétée ou facturée) : vert ;
 *  - à compléter (finie, pas encore validée) : orange ;
 *  - prévue (pas encore passée) : bleu.
 * Toucher un jour affiche ses prestas sous la grille.
 */

export type CalKind = 'ok' | 'todo' | 'plan';
export const calKind = (p: Prestation): CalKind | null =>
  p.status === 'completee' || p.status === 'facturee' ? 'ok' : p.status === 'a_completer' ? 'todo' : p.status === 'planifiee' ? 'plan' : null;
const KIND_LABEL: Record<CalKind, string> = { ok: 'Validée', todo: 'À compléter', plan: 'Prévue' };

const pad = (n: number) => String(n).padStart(2, '0');
const iso = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/** Jours (AAAA-MM-JJ) où a lieu la presta : ses journées saisies, sinon la période prévue. */
export function prestaDates(p: Prestation): string[] {
  if (p.days?.length) return Array.from(new Set(p.days.map((d) => d.date))).sort();
  const a = p.start.slice(0, 10), b = (p.end || p.start).slice(0, 10);
  const out: string[] = [];
  const d = new Date(`${a}T12:00`);
  for (let i = 0; i < 62 && iso(d) <= b; i++) { out.push(iso(d)); d.setDate(d.getDate() + 1); }
  return out.length ? out : [a];
}

/** Grille du mois (semaines du lundi au dimanche) : 5 ou 6 semaines. */
export function monthGrid(month: string): string[] {
  const first = new Date(`${month}-01T12:00`);
  const start = new Date(first);
  start.setDate(1 - ((first.getDay() + 6) % 7));
  const last = new Date(first.getFullYear(), first.getMonth() + 1, 0, 12);
  const out: string[] = [];
  const d = new Date(start);
  while (out.length < 42 && (out.length % 7 !== 0 || d <= last)) { out.push(iso(d)); d.setDate(d.getDate() + 1); }
  return out;
}

const shiftMonth = (month: string, n: number) => { const d = new Date(`${month}-01T12:00`); d.setMonth(d.getMonth() + n); return iso(d).slice(0, 7); };

export function PrestaCalendar({ prestas, month, onMonth, label, amount, renderRow }: {
  prestas: Prestation[];
  month: string;
  onMonth: (m: string) => void;
  /** nom court affiché dans la case (client) */
  label: (p: Prestation) => string;
  /** montant TTC d'une presta validée (pour le total du mois) */
  amount: (p: Prestation) => number;
  renderRow: (p: Prestation) => ReactNode;
}) {
  const today = iso(new Date());
  const [picked, setPicked] = useState<string | null>(null);
  const byDay = new Map<string, Prestation[]>();
  for (const p of prestas) {
    if (!calKind(p)) continue;
    for (const d of prestaDates(p)) (byDay.get(d) || byDay.set(d, []).get(d)!).push(p);
  }
  const grid = monthGrid(month);
  // prestas du mois (comptées une fois, même sur plusieurs jours)
  const inMonth = prestas.filter((p) => calKind(p) && prestaDates(p).some((d) => d.startsWith(month)));
  const n = (k: CalKind) => inMonth.filter((p) => calKind(p) === k).length;
  const total = inMonth.filter((p) => calKind(p) === 'ok').reduce((a, p) => a + amount(p), 0);
  const day = picked && picked.startsWith(month) ? picked : month === today.slice(0, 7) ? today : null;
  const dayList = day ? (byDay.get(day) || []) : [];
  const title = new Date(`${month}-01T12:00`).toLocaleDateString('fr-BE', { month: 'long', year: 'numeric' });
  return (
    <div className="presta-cal-wrap">
      <div className="presta-cal-head">
        <button type="button" className="ghost" onClick={() => onMonth(shiftMonth(month, -1))} aria-label="Mois précédent"><Icon name="chevron-left" /></button>
        <strong>{title}</strong>
        <button type="button" className="ghost" onClick={() => onMonth(shiftMonth(month, 1))} aria-label="Mois suivant"><Icon name="chevron-right" /></button>
        {month !== today.slice(0, 7) && <button type="button" className="secondary small" onClick={() => { onMonth(today.slice(0, 7)); setPicked(null); }}>Aujourd’hui</button>}
      </div>
      <div className="presta-cal-legend">
        <span><i className="k-ok" />{KIND_LABEL.ok} <b>{n('ok')}</b></span>
        <span><i className="k-todo" />{KIND_LABEL.todo} <b>{n('todo')}</b></span>
        <span><i className="k-plan" />{KIND_LABEL.plan} <b>{n('plan')}</b></span>
        {total > 0 && <span className="muted">Validé ce mois : <b>{total.toLocaleString('fr-BE', { style: 'currency', currency: 'EUR' })}</b> TTC</span>}
      </div>
      <div className="presta-cal" role="grid" aria-label={`Prestations de ${title}`}>
        {['lun', 'mar', 'mer', 'jeu', 'ven', 'sam', 'dim'].map((d) => <span key={d} className="dow">{d}</span>)}
        {grid.map((d) => {
          const list = byDay.get(d) || [];
          const cls = ['day', d.startsWith(month) ? '' : 'out', d === today ? 'today' : '', d === day ? 'on' : ''].filter(Boolean).join(' ');
          return (
            <button key={d} type="button" className={cls} onClick={() => setPicked(d)}
              aria-label={`${new Date(`${d}T12:00`).toLocaleDateString('fr-BE', { weekday: 'long', day: 'numeric', month: 'long' })} : ${list.length ? list.map((p) => `${label(p)} (${KIND_LABEL[calKind(p)!]})`).join(', ') : 'rien'}`}>
              <span className="num">{Number(d.slice(8))}</span>
              {list.slice(0, 3).map((p) => <span key={p.id} className={'ev k-' + calKind(p)}>{label(p)}</span>)}
              {list.length > 3 && <span className="more">+{list.length - 3}</span>}
            </button>
          );
        })}
      </div>
      {day && (
        <div className="presta-cal-day">
          <h3>{new Date(`${day}T12:00`).toLocaleDateString('fr-BE', { weekday: 'long', day: 'numeric', month: 'long' })}</h3>
          {dayList.length ? <div className="presta-list">{dayList.map((p) => <div key={p.id} className={'presta-cal-row k-' + calKind(p)}><span className="presta-cal-tag">{KIND_LABEL[calKind(p)!]}</span>{renderRow(p)}</div>)}</div>
            : <p className="muted" style={{ margin: 0 }}>Aucune presta ce jour-là.</p>}
        </div>
      )}
    </div>
  );
}
