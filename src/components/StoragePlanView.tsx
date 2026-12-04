import { useRef, useState, type DragEvent as RDragEvent, type PointerEvent as RPointerEvent } from 'react';
import { clampShelf } from '../plans';
import type { Equipment, Shelf, StoragePlan } from '../types';

/** type des données glissées : un article rangé (son id) */
export const EQ_DRAG = 'application/x-fabevent-equipment';
const isEqDrag = (e: RDragEvent) => e.dataTransfer.types.includes(EQ_DRAG);

/**
 * Plan d'un dépôt vu de dessus : fond (plan scanné, photo), étagères en rectangles nommés.
 * En modification : glisser une étagère pour la déplacer, la poignée du coin pour la redimensionner.
 */
export function DepotPlan({ plan, editable, selected, highlight, counts, onSelect, onShelfChange, onDropItem, compact }: {
  plan: StoragePlan;
  editable?: boolean;
  selected?: string;
  /** étagères mises en évidence (article cherché, place de l'article) */
  highlight?: Set<string>;
  /** nombre d'articles rangés par étagère */
  counts?: Map<string, number>;
  onSelect?: (shelfId: string) => void;
  onShelfChange?: (s: Shelf) => void;
  /** article glissé depuis la vue de face et lâché sur une étagère du plan */
  onDropItem?: (equipmentId: string, shelfId: string) => void;
  compact?: boolean;
}) {
  const svg = useRef<SVGSVGElement>(null);
  /** étagère survolée pendant qu'on glisse un article ; après un instant elle s'ouvre (on choisit alors la case) */
  const [dropOver, setDropOver] = useState('');
  const overSince = useRef(0);
  /** survol pendant le glisser : l'étagère sous le pointeur (ou aucune), retrouvée depuis l'élément survolé */
  const dragOverPlan = (e: RDragEvent) => {
    if (!onDropItem || !isEqDrag(e)) return;
    const id = (e.target as Element).closest?.('[data-shelf-id]')?.getAttribute('data-shelf-id') || '';
    if (id) { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; }
    // le navigateur répète « dragover » tant qu'on reste dessus : au bout de 0,7 s l'étagère s'ouvre
    if (dropOver !== id) { setDropOver(id); overSince.current = Date.now(); return; }
    if (id && id !== selected && Date.now() - overSince.current > 700) onSelect?.(id);
  };
  const leavePlan = (e: RDragEvent) => {
    // sorti du plan (pas seulement passé d'un élément à l'autre à l'intérieur)
    const r = svg.current?.getBoundingClientRect();
    if (r && (e.clientX <= r.left || e.clientX >= r.right || e.clientY <= r.top || e.clientY >= r.bottom)) setDropOver('');
  };
  const [drag, setDrag] = useState<{ id: string; mode: 'move' | 'size'; x0: number; y0: number; s0: Shelf; live: Shelf } | null>(null);
  const toPlan = (e: { clientX: number; clientY: number }) => {
    const r = svg.current!.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * plan.width, y: ((e.clientY - r.top) / r.height) * plan.height };
  };
  const start = (e: RPointerEvent, s: Shelf, mode: 'move' | 'size') => {
    onSelect?.(s.id);
    if (!editable) return;
    e.stopPropagation();
    (e.target as Element).setPointerCapture?.(e.pointerId);
    const p = toPlan(e);
    setDrag({ id: s.id, mode, x0: p.x, y0: p.y, s0: s, live: s });
  };
  const move = (e: RPointerEvent) => {
    if (!drag) return;
    const p = toPlan(e);
    const dx = p.x - drag.x0, dy = p.y - drag.y0;
    const s0 = drag.s0;
    const live = clampShelf(drag.mode === 'move' ? { ...s0, x: s0.x + dx, y: s0.y + dy } : { ...s0, w: s0.w + dx, h: s0.h + dy }, plan);
    setDrag({ ...drag, live });
  };
  const end = () => {
    if (drag && (drag.live.x !== drag.s0.x || drag.live.y !== drag.s0.y || drag.live.w !== drag.s0.w || drag.live.h !== drag.s0.h)) onShelfChange?.(drag.live);
    setDrag(null);
  };
  const font = Math.max(18, Math.min(plan.width, plan.height) / 30);
  return (
    <div className={'plan-wrap' + (compact ? ' compact' : '')}>
      <svg ref={svg} viewBox={`0 0 ${plan.width} ${plan.height}`} className={'depot-plan' + (editable ? ' editing' : '')} role="img" aria-label={`Plan du dépôt${plan.name ? ' ' + plan.name : ''}`}
        onPointerMove={move} onPointerUp={end} onPointerCancel={end} onDragOver={dragOverPlan} onDragLeave={leavePlan}>
        <rect x={0} y={0} width={plan.width} height={plan.height} className="plan-floor" />
        {plan.background && <image href={plan.background} x={0} y={0} width={plan.width} height={plan.height} preserveAspectRatio="xMidYMid meet" opacity={0.55} />}
        {editable && Array.from({ length: Math.floor(plan.width / 100) }, (_, i) => <line key={'v' + i} x1={(i + 1) * 100} y1={0} x2={(i + 1) * 100} y2={plan.height} className="plan-grid" />)}
        {editable && Array.from({ length: Math.floor(plan.height / 100) }, (_, i) => <line key={'h' + i} x1={0} y1={(i + 1) * 100} x2={plan.width} y2={(i + 1) * 100} className="plan-grid" />)}
        {plan.shelves.map((s0) => {
          const s = drag?.id === s0.id ? drag.live : s0;
          const on = selected === s.id, hi = highlight?.has(s.id);
          const n = counts?.get(s.id) || 0;
          const cx = s.x + s.w / 2, cy = s.y + s.h / 2;
          const vertical = s.h > s.w * 1.4;
          return (
            <g key={s.id} className={'plan-shelf' + (on ? ' on' : '') + (hi ? ' hi' : '') + (dropOver === s.id ? ' drop' : '')} onPointerDown={(e) => start(e, s0, 'move')}
              data-shelf={s.name} data-shelf-id={s.id}
              onDrop={(e) => { const id = e.dataTransfer.getData(EQ_DRAG); setDropOver(''); if (id && onDropItem) { e.preventDefault(); onDropItem(id, s.id); } }}
              role="button" tabIndex={0} aria-label={`Étagère ${s.name}${n ? `, ${n} article(s)` : ''}`} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onSelect?.(s.id); } }}>
              <rect x={s.x} y={s.y} width={s.w} height={s.h} rx={6} fill={s.color || '#64748b'} fillOpacity={hi ? 0.9 : on ? 0.6 : 0.35} stroke={s.color || '#64748b'} strokeWidth={on || hi ? 8 : 3} />
              <text x={cx} y={cy} textAnchor="middle" dominantBaseline="central" fontSize={labelSize(s, n && !compact ? `${s.name} (${n})` : s.name, font, vertical)} className="plan-label"
                transform={vertical ? `rotate(-90 ${cx} ${cy})` : undefined}>{s.name}{n && !compact ? ` (${n})` : ''}</text>
              {editable && on && <rect x={s.x + s.w - 22} y={s.y + s.h - 22} width={30} height={30} rx={4} className="plan-handle" onPointerDown={(e) => start(e, s0, 'size')} aria-label="Redimensionner" />}
            </g>
          );
        })}
      </svg>
    </div>
  );
}

/** taille du nom pour qu'il tienne dans le rectangle (≈ 0,6 em par caractère) */
function labelSize(s: Shelf, text: string, max: number, vertical: boolean) {
  const along = vertical ? s.h : s.w, across = vertical ? s.w : s.h;
  return Math.max(8, Math.min(max, across * 0.6, (along * 0.9) / (Math.max(1, text.length) * 0.6)));
}

/**
 * Vue de face d'une étagère : niveaux (le plus haut en haut) et cases, avec les articles rangés.
 * `onCell` : choisir une case (placer un article) ; `mark` : case de l'article à mettre en évidence.
 */
export function ShelfFront({ shelf, contents, mark, onCell, onItem, onMove, compact }: {
  shelf: Shelf;
  contents?: Map<string, Equipment[]>;
  mark?: { level?: number; col?: number };
  onCell?: (level: number, col: number) => void;
  onItem?: (e: Equipment) => void;
  /** article glissé d'une case à l'autre (ou venu d'une autre étagère) */
  onMove?: (equipmentId: string, level: number, col: number) => void;
  compact?: boolean;
}) {
  const [over, setOver] = useState('');
  const levels = Array.from({ length: Math.max(1, shelf.levels) }, (_, i) => Math.max(1, shelf.levels) - i);
  const cols = Array.from({ length: Math.max(1, shelf.cols) }, (_, i) => i + 1);
  return (
    <div className={'shelf-front' + (compact ? ' compact' : '')} style={{ ['--shelf' as string]: shelf.color || '#64748b' }}>
      <div className="sf-grid" style={{ gridTemplateColumns: `auto repeat(${cols.length}, minmax(0, 1fr))` }}>
        {levels.map((lv) => [
          <div key={'l' + lv} className="sf-level" aria-hidden="true">{shelf.levels > 1 ? `N${lv}` : ''}</div>,
          ...cols.map((c) => {
            const items = contents?.get(`${lv}:${c}`) || [];
            const marked = mark && (mark.level || 1) === lv && (mark.col || 1) === c;
            const label = `${shelf.name}, niveau ${lv}, case ${c}${items.length ? ` : ${items.map((e) => e.name).join(', ')}` : ', vide'}`;
            return (
              <div key={lv + ':' + c} className={'sf-cell' + (marked ? ' marked' : '') + (onCell ? ' pick' : '') + (over === lv + ':' + c ? ' drop' : '')} role={onCell ? 'button' : undefined} tabIndex={onCell ? 0 : undefined}
                data-cell={lv + ':' + c}
                onDragOver={onMove ? (e) => { if (!isEqDrag(e)) return; e.preventDefault(); e.dataTransfer.dropEffect = 'move'; setOver(lv + ':' + c); } : undefined}
                onDragLeave={onMove ? () => setOver((o) => (o === lv + ':' + c ? '' : o)) : undefined}
                onDrop={onMove ? (e) => { const id = e.dataTransfer.getData(EQ_DRAG); setOver(''); if (id) { e.preventDefault(); onMove(id, lv, c); } } : undefined}
                aria-label={label} title={label}
                onClick={onCell ? () => onCell(lv, c) : undefined}
                onKeyDown={onCell ? (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onCell(lv, c); } } : undefined}>
                {!compact && items.map((e) => (
                  <button key={e.id} type="button" className="sf-item" draggable={!!onMove}
                    onDragStart={onMove ? (x) => { x.stopPropagation(); x.dataTransfer.setData(EQ_DRAG, e.id); x.dataTransfer.setData('text/plain', e.name); x.dataTransfer.effectAllowed = 'move'; } : undefined}
                    onClick={(x) => { if (!onItem) return; x.stopPropagation(); onItem(e); }} title={e.name}>
                    {e.photo && <img src={e.photo} alt="" />}<span>{e.name}</span>
                  </button>
                ))}
                {compact && items.length > 0 && <span className="sf-n">{items.length}</span>}
              </div>
            );
          }),
        ])}
        <div aria-hidden="true" />
        {cols.map((c) => <div key={'c' + c} className="sf-colno" aria-hidden="true">{shelf.cols > 1 ? c : ''}</div>)}
      </div>
    </div>
  );
}
