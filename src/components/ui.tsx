import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { db, defaultSettings } from '../db';
import type { ProjectStatus, Settings } from '../types';
import { STATUS_LABELS } from '../types';
import { Icon, type IconName } from './Icon';

export function useSettings(): Settings {
  const s = useLiveQuery(() => db.settings.get('main'));
  return { ...defaultSettings, ...s, company: { ...defaultSettings.company, ...s?.company } };
}

/** fenêtres ouvertes, la dernière au-dessus : Échap ne ferme que celle du dessus */
const openModals: object[] = [];

export function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const self = useRef({}).current;
  useEffect(() => {
    openModals.push(self);
    return () => { openModals.splice(openModals.indexOf(self), 1); };
  }, [self]);
  useEffect(() => {
    const h = (e: KeyboardEvent) => e.key === 'Escape' && openModals[openModals.length - 1] === self && onClose();
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [onClose, self]);
  return (
    <div className="modal-bg" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={'modal' + (wide ? ' wide' : '')} role="dialog" aria-label={title}>
        <div className="modal-head">
          <h3>{title}</h3>
          <button type="button" className="ghost" onClick={onClose} aria-label="Fermer"><Icon name="x" /></button>
        </div>
        <div className="modal-body">{children}</div>
      </div>
    </div>
  );
}

export function Field({ label, children, full }: { label: string; children: ReactNode; full?: boolean }) {
  return (
    <label className={'field' + (full ? ' full' : '')}>
      <span>{label}</span>
      {children}
    </label>
  );
}

export function StatusBadge({ status }: { status: ProjectStatus }) {
  return <span className={`badge st-${status}`}>{STATUS_LABELS[status]}</span>;
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="empty">{children}</div>;
}

export function PageHead({ title, subtitle, children }: { title: string; subtitle?: string; children?: ReactNode }) {
  return (
    <div className="page-head">
      {subtitle ? <div className="page-title"><h1>{title}</h1><p className="page-sub">{subtitle}</p></div> : <h1>{title}</h1>}
      <div className="actions">{children}</div>
    </div>
  );
}

/**
 * Champ numérique qui accepte la virgule. On peut le vider complètement : aucun « 0 » ne reste
 * pendant la saisie (le champ vide vaut 0 pour les calculs). Au clic, le contenu est sélectionné
 * pour être remplacé directement.
 */
/**
 * Liste saisie en texte (« a, b, c ») : le texte tapé reste tel quel (espaces, virgule en fin de saisie),
 * la liste est découpée à chaque frappe et remise en forme en quittant le champ.
 */
export function ListInput({ value, onChange, sep = ',', ...rest }: { value: string[]; onChange: (v: string[]) => void; sep?: string; placeholder?: string; title?: string; style?: React.CSSProperties; 'aria-label'?: string }) {
  const shown = (v: string[]) => v.join(sep === ',' ? ', ' : ` ${sep} `);
  const [text, setText] = useState(shown(value));
  const focused = useRef(false);
  useEffect(() => { if (!focused.current) setText(shown(value)); }, [value.join('\u0000')]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <input
      value={text}
      onFocus={() => { focused.current = true; }}
      onBlur={() => { focused.current = false; setText(shown(value)); }}
      onChange={(e) => { setText(e.target.value); onChange(e.target.value.split(sep).map((x) => x.trim()).filter(Boolean)); }}
      {...rest}
    />
  );
}

export function NumInput({ value, onChange, step = 'any', placeholder, ...rest }: { value: number; onChange: (n: number) => void; step?: string; className?: string; min?: number; style?: React.CSSProperties; placeholder?: string; title?: string; 'aria-label'?: string }) {
  const shown = (n: number) => (Number.isFinite(n) ? String(n).replace('.', ',') : '');
  const [text, setText] = useState(shown(value));
  const focused = useRef(false);
  // valeur changée ailleurs : on la reprend, sauf pendant la saisie
  useEffect(() => {
    if (!focused.current) setText((t) => (t === '' && !value ? '' : shown(value)));
  }, [value]);
  return (
    <input
      type="text"
      inputMode="decimal"
      data-step={step}
      value={text}
      placeholder={placeholder ?? '0'}
      onFocus={(e) => { focused.current = true; e.currentTarget.select(); }}
      onBlur={() => { focused.current = false; setText((t) => (t.trim() === '' ? '' : shown(value))); }}
      onChange={(e) => {
        const raw = e.target.value;
        if (!/^-?\d*[.,]?\d*$/.test(raw.trim())) return;
        setText(raw);
        const n = parseFloat(raw.replace(',', '.'));
        onChange(raw.trim() === '' || raw.trim() === '-' || isNaN(n) ? 0 : n);
      }}
      {...rest}
    />
  );
}

/**
 * Indication (aide, conseil) qu'on peut réduire : réduite, il n'en reste qu'un petit bouton « Indication » pour la rouvrir.
 * Le choix est retenu sur cet appareil, indication par indication.
 */
export function Tip({ id, children, className = '', style }: { id: string; children: ReactNode; className?: string; style?: React.CSSProperties }) {
  const key = 'fab.tip.' + id;
  const [min, setMin] = useState(() => { try { return localStorage.getItem(key) === '1'; } catch { return false; } });
  const set = (v: boolean) => { setMin(v); try { if (v) localStorage.setItem(key, '1'); else localStorage.removeItem(key); } catch { /* stockage indisponible */ } };
  if (min) return (
    <button type="button" className="tip-min no-print" data-tip-id={id} onClick={() => set(false)} title="Afficher l'indication" aria-label="Afficher l'indication">
      <Icon name="info" />Indication
    </button>
  );
  return (
    <div className={('info tip ' + className).trim()} style={style} data-tip-id={id}>
      <div className="tip-body">{children}</div>
      <button type="button" className="tip-x no-print" onClick={() => set(true)} title="Réduire l'indication" aria-label="Réduire l'indication"><Icon name="x" /></button>
    </div>
  );
}

/** Menu « ⋯ » d'une ligne : chaque action avec son icône et son libellé en clair (plutôt que des icônes seules). */
export function RowMenu({ label, items }: { label: string; items: ({ icon: IconName; label: string; run: () => void; danger?: boolean } | false | null | undefined)[] }) {
  const [pos, setPos] = useState<{ top: number; right: number } | null>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!pos) return;
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !(list.current?.contains(e.target as Node) || btn.current?.contains(e.target as Node))) setPos(null);
    };
    const shut = () => setPos(null);
    document.addEventListener('mousedown', close); document.addEventListener('keydown', close);
    window.addEventListener('scroll', shut, true); window.addEventListener('resize', shut);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', close); window.removeEventListener('scroll', shut, true); window.removeEventListener('resize', shut); };
  }, [pos]);
  const toggle = () => {
    if (pos) return setPos(null);
    const r = btn.current!.getBoundingClientRect();
    setPos({ top: r.bottom + 4, right: Math.max(8, window.innerWidth - r.right) });
  };
  return (
    <span className="row-menu">
      <button ref={btn} type="button" className="ghost small" aria-label={label} title={label} aria-expanded={!!pos} onClick={toggle}><Icon name="more" /></button>
      {pos && createPortal(
        // affiché par-dessus la page : jamais coupé par un tableau qui défile
        <div ref={list} className="row-menu-list" role="menu" style={{ top: pos.top, right: pos.right }}>
          {items.filter(Boolean).map((it) => { const i = it as Exclude<typeof it, false | null | undefined>; return (
            <button key={i.label} type="button" role="menuitem" className={'row-menu-item' + (i.danger ? ' danger-txt' : '')} onClick={() => { setPos(null); i.run(); }}>
              <Icon name={i.icon} />{i.label}
            </button>
          ); })}
        </div>, document.body)}
    </span>
  );
}
