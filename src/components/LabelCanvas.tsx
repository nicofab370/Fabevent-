/**
 * Éditeur graphique d'étiquettes : zones de texte, QR, code-barres, logo et cadres indépendants,
 * placés à la souris (ou au doigt), redimensionnés par les poignées, tournés librement (poignée ronde).
 *   - glisser un élément : le déplacer (aimanté aux bords et au centre de l'étiquette) ;
 *   - poignées carrées : largeur, hauteur ; poignée ronde : rotation (aimantée tous les 45°, Maj = libre) ;
 *   - flèches du clavier : déplacer de 0,5 mm (Maj : 2 mm), Suppr : supprimer, Ctrl+D : dupliquer, Ctrl+Z : annuler ;
 *   - variables de l'article dans les zones de texte : {nom}, {marque}, {poids}… (liste à cliquer).
 */
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import {
  FONT_LABELS, LABEL_VARS, fitLabels, labelCss, labelHtml, printableHeight,
  type LabelElement, type LabelFont, type LabelTemplate, type SheetLabel,
} from '../labelTemplates';
import { customLabelVars } from '../labelVars';
import { NumInput, useSettings } from './ui';

const PX_MM = 96 / 25.4;
const r2 = (n: number) => Math.round(n * 100) / 100;
const newId = () => Math.random().toString(36).slice(2, 10);
const rad = (d: number) => (d * Math.PI) / 180;
const TYPE_LABELS: Record<LabelElement['type'], string> = { texte: 'Texte', qr: 'QR code', 'code-barres': 'Code-barres', logo: 'Logo', cadre: 'Cadre / trait', liste: 'Liste de contenu', picto: 'Picto', image: 'Image', 'logo-marque': 'Logo de marque' };

/** taille visible (boîte englobante) d'un élément tourné */
function bbox(e: LabelElement) {
  const c = Math.abs(Math.cos(rad(e.rot || 0))), s = Math.abs(Math.sin(rad(e.rot || 0)));
  return { w: e.w * c + e.h * s, h: e.w * s + e.h * c };
}

type Drag = { mode: 'move' | 'e' | 's' | 'se' | 'rot'; id: string; x0: number; y0: number; start: LabelElement; cx?: number; cy?: number };

export function LabelCanvas({ t, onChange, sample, company, logo }: {
  t: LabelTemplate;
  onChange: (elements: LabelElement[]) => void;
  sample: SheetLabel;
  company: string;
  logo?: string;
}) {
  const settings = useSettings();
  const els = t.elements || [];
  const W = t.w, H = printableHeight(t);
  const [sel, setSel] = useState<string>('');
  // zoom : « ajusté » à la place disponible (par défaut), ou une échelle fixe
  const [zoomSel, setZoom] = useState<number | 'fit'>('fit');
  const wrap = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState(560);
  useLayoutEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setRoom(el.clientWidth - 48));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const fitZoom = Math.round(Math.max(0.5, Math.min(8, room / (W * PX_MM), 380 / (H * PX_MM))) * 100) / 100;
  const zoom = zoomSel === 'fit' ? fitZoom : zoomSel;
  const [snap, setSnap] = useState(true);
  const [guides, setGuides] = useState<{ x?: number; y?: number }>({});
  const past = useRef<LabelElement[][]>([]);
  const drag = useRef<Drag | null>(null);
  const stage = useRef<HTMLDivElement>(null);
  const textRef = useRef<HTMLTextAreaElement>(null);
  const k = PX_MM * zoom;
  const cur = els.find((e) => e.id === sel);
  const vars = [...LABEL_VARS, ...customLabelVars(settings.customFields)];

  /** modification enregistrée (annulable) */
  const commit = (next: LabelElement[], undoable = true) => {
    if (undoable) past.current = [...past.current.slice(-49), els];
    onChange(next);
  };
  const update = (id: string, p: Partial<LabelElement>, undoable = true) => commit(els.map((e) => (e.id === id ? { ...e, ...p } : e)), undoable);
  const undo = () => { const prev = past.current.pop(); if (prev) onChange(prev); };

  const add = (type: LabelElement['type']) => {
    const side = Math.min(W, H) * 0.6;
    const base: LabelElement = type === 'texte' ? { id: newId(), type, text: 'Texte', x: W * 0.1, y: H * 0.35, w: W * 0.8, h: Math.max(3, H * 0.3), size: Math.max(6, Math.min(14, H * 0.25)), align: 'centre' }
      : type === 'qr' ? { id: newId(), type, x: (W - side) / 2, y: (H - side) / 2, w: side, h: side }
        : type === 'code-barres' ? { id: newId(), type, x: W * 0.1, y: H * 0.3, w: W * 0.8, h: H * 0.35 }
          : type === 'logo' ? { id: newId(), type, x: W * 0.1, y: H * 0.1, w: W * 0.4, h: H * 0.3 }
            : { id: newId(), type, x: 0.5, y: 0.5, w: W - 1, h: H - 1, stroke: 0.3 };
    commit([...els, base]);
    setSel(base.id);
  };
  const insertVar = (key: string) => {
    if (!cur) return;
    const ta = textRef.current, s = cur.text || '';
    const a = ta ? ta.selectionStart : s.length, b = ta ? ta.selectionEnd : s.length;
    const text = s.slice(0, a) + `{${key}}` + s.slice(b);
    update(cur.id, { text });
    requestAnimationFrame(() => { if (ta) { ta.focus(); ta.selectionStart = ta.selectionEnd = a + key.length + 2; } });
  };
  const duplicate = () => { if (!cur) return; const c = { ...cur, id: newId(), x: cur.x + 1, y: cur.y + 1 }; commit([...els, c]); setSel(c.id); };
  const remove = () => { if (!cur) return; commit(els.filter((e) => e.id !== cur.id)); setSel(''); };
  const order = (d: 1 | -1) => {
    if (!cur) return;
    const l = els.filter((e) => e.id !== cur.id);
    commit(d > 0 ? [...l, cur] : [cur, ...l]);
  };

  // ----- glisser, redimensionner, tourner -----
  const begin = (ev: React.PointerEvent, id: string, mode: Drag['mode']) => {
    ev.stopPropagation();
    ev.preventDefault();
    const e = els.find((x) => x.id === id);
    if (!e) return;
    setSel(id);
    stage.current?.focus({ preventScroll: true });
    const r = stage.current!.getBoundingClientRect();
    drag.current = { mode, id, x0: ev.clientX, y0: ev.clientY, start: e, cx: r.left + (e.x + e.w / 2) * k, cy: r.top + (e.y + e.h / 2) * k };
    past.current = [...past.current.slice(-49), els];
    (ev.target as HTMLElement).setPointerCapture?.(ev.pointerId);
  };
  const moveTo = (ev: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const e0 = d.start;
    const dx = (ev.clientX - d.x0) / k, dy = (ev.clientY - d.y0) / k;
    if (d.mode === 'move') {
      let x = e0.x + dx, y = e0.y + dy;
      const g: { x?: number; y?: number } = {};
      if (snap) {
        // aimant : bords, centre de l'étiquette (boîte visible de l'élément tourné)
        const b = bbox(e0), tol = 0.8;
        const cx = x + e0.w / 2, cy = y + e0.h / 2;
        const xs: [number, number][] = [[b.w / 2, 0], [W / 2, W / 2], [W - b.w / 2, W]];
        const ys: [number, number][] = [[b.h / 2, 0], [H / 2, H / 2], [H - b.h / 2, H]];
        const hx = xs.find(([c]) => Math.abs(cx - c) < tol), hy = ys.find(([c]) => Math.abs(cy - c) < tol);
        if (hx) { x = hx[0] - e0.w / 2; g.x = hx[1]; } else x = Math.round(x * 2) / 2;
        if (hy) { y = hy[0] - e0.h / 2; g.y = hy[1]; } else y = Math.round(y * 2) / 2;
      }
      setGuides(g);
      update(d.id, { x: r2(x), y: r2(y) }, false);
    } else if (d.mode === 'rot') {
      let a = (Math.atan2(ev.clientY - d.cy!, ev.clientX - d.cx!) * 180) / Math.PI + 90;
      a = ((a % 360) + 360) % 360;
      if (!ev.shiftKey) { const n = Math.round(a / 45) * 45; if (Math.abs(a - n) < 6) a = n; }
      a = Math.round(a) % 360;
      update(d.id, { rot: a || undefined }, false);
    } else {
      // redimensionner dans le repère de l'élément (tourné) : le coin opposé reste en place
      const th = rad(e0.rot || 0), cos = Math.cos(th), sin = Math.sin(th);
      const lx = dx * cos + dy * sin, ly = -dx * sin + dy * cos;
      let w = d.mode === 's' ? e0.w : Math.max(1, e0.w + lx), h = d.mode === 'e' ? e0.h : Math.max(0.2, e0.h + ly);
      if (snap) { w = Math.max(0.5, Math.round(w * 2) / 2); h = Math.max(0.2, h >= 1 ? Math.round(h * 2) / 2 : h); }
      if (e0.type === 'qr') { const m = d.mode === 'e' ? w : d.mode === 's' ? h : Math.max(w, h); w = h = m; }
      const c0x = e0.x + e0.w / 2, c0y = e0.y + e0.h / 2;
      const tlx = c0x + (-e0.w / 2) * cos - (-e0.h / 2) * sin, tly = c0y + (-e0.w / 2) * sin + (-e0.h / 2) * cos;
      const cx = tlx + (w / 2) * cos - (h / 2) * sin, cy = tly + (w / 2) * sin + (h / 2) * cos;
      update(d.id, { w: r2(w), h: r2(h), x: r2(cx - w / 2), y: r2(cy - h / 2) }, false);
    }
  };
  const end = () => { drag.current = null; setGuides({}); };

  const onKey = (ev: React.KeyboardEvent) => {
    if ((ev.target as HTMLElement) !== stage.current) return;
    if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'z') { ev.preventDefault(); undo(); return; }
    if (!cur) return;
    const step = ev.shiftKey ? 2 : ev.altKey ? 0.1 : 0.5;
    const mv: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    if (mv[ev.key]) { ev.preventDefault(); update(cur.id, { x: r2(cur.x + mv[ev.key][0]), y: r2(cur.y + mv[ev.key][1]) }); }
    else if (ev.key === 'Delete' || ev.key === 'Backspace') { ev.preventDefault(); remove(); }
    else if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'd') { ev.preventDefault(); duplicate(); }
    else if (ev.key === 'Escape') setSel('');
  };

  // rendu réel de l'étiquette (même HTML qu'à l'impression), texte ajusté
  const scope = 'lc-' + useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const render = useRef<HTMLDivElement>(null);
  const tv = { ...t, sheet: 'rouleau' as const, h: H, device: undefined };
  useLayoutEffect(() => { if (render.current) fitLabels(render.current); });
  useEffect(() => { if (sel && !els.some((e) => e.id === sel)) setSel(''); }, [els, sel]);

  return (
    <div className="lc">
      <div className="toolbar lc-tools">
        <span className="muted">Ajouter :</span>
        {(Object.keys(TYPE_LABELS) as LabelElement['type'][]).map((ty) => (
          <button key={ty} type="button" className="secondary small" onClick={() => add(ty)} aria-label={`Ajouter : ${TYPE_LABELS[ty]}`}>+ {TYPE_LABELS[ty]}</button>
        ))}
        <span className="lc-sep" />
        <button type="button" className="ghost small" onClick={undo} disabled={!past.current.length} aria-label="Annuler la dernière modification">Annuler</button>
        <label className="check-row"><input type="checkbox" checked={snap} onChange={(e) => setSnap(e.target.checked)} /> Aimanter</label>
        <label className="check-row">Zoom
          <select value={zoomSel} onChange={(e) => setZoom(e.target.value === 'fit' ? 'fit' : Number(e.target.value))} aria-label="Zoom de l'éditeur" style={{ width: 'auto' }}>
            <option value="fit">ajusté (× {String(Math.round(fitZoom * 10) / 10).replace('.', ',')})</option>
            {[1, 1.5, 2, 3, 4, 6].map((z) => <option key={z} value={z}>{z === 1 ? 'taille réelle' : `× ${String(z).replace('.', ',')}`}</option>)}
          </select>
        </label>
        <span className="muted">{W} × {r2(H)} mm</span>
      </div>

      <div ref={wrap} className="lc-stage-wrap" onPointerDown={() => setSel('')}>
        <div ref={stage} className={'lc-stage ' + scope} tabIndex={0} onKeyDown={onKey} aria-label="Étiquette : cliquer un élément pour le choisir, le glisser pour le déplacer"
          style={{ width: W * k, height: H * k }} onPointerMove={moveTo} onPointerUp={end} onPointerCancel={end}>
          <style>{labelCss(tv).replace(/\.lab/g, `.${scope} .lab`)}</style>
          <div ref={render} className="lc-render" style={{ transform: `scale(${zoom})` }} dangerouslySetInnerHTML={{ __html: labelHtml(tv, sample, company, undefined, logo) }} />
          {guides.x !== undefined && <div className="lc-guide v" style={{ left: guides.x * k }} />}
          {guides.y !== undefined && <div className="lc-guide h" style={{ top: guides.y * k }} />}
          {els.map((e) => (
            <div key={e.id} className={'lc-el' + (e.id === sel ? ' on' : '')} title={TYPE_LABELS[e.type] + (e.text ? ` : ${e.text}` : '')}
              style={{ left: e.x * k, top: e.y * k, width: e.w * k, height: Math.max(e.h * k, 4), transform: e.rot ? `rotate(${e.rot}deg)` : undefined }}
              onPointerDown={(ev) => begin(ev, e.id, 'move')}>
              {e.id === sel && <>
                <span className="lc-h e" onPointerDown={(ev) => begin(ev, e.id, 'e')} aria-hidden />
                <span className="lc-h s" onPointerDown={(ev) => begin(ev, e.id, 's')} aria-hidden />
                <span className="lc-h se" onPointerDown={(ev) => begin(ev, e.id, 'se')} aria-hidden />
                <span className="lc-h rot" onPointerDown={(ev) => begin(ev, e.id, 'rot')} aria-hidden title="Tourner" />
              </>}
            </div>
          ))}
        </div>
      </div>

      <div className="lc-side">
        <div className="lc-layers">
          <strong>Éléments</strong>
          {els.length === 0 && <p className="muted">Ajoute une zone de texte, un QR… avec les boutons ci-dessus.</p>}
          {[...els].reverse().map((e) => (
            <button key={e.id} type="button" className={'lc-layer' + (e.id === sel ? ' on' : '')} onClick={() => setSel(e.id)}>
              {TYPE_LABELS[e.type]}{e.type === 'texte' && e.text ? ` : ${e.text.slice(0, 30)}` : ''}{e.rot ? ` (${e.rot}°)` : ''}
            </button>
          ))}
        </div>

        {cur && (
          <div className="lc-props" aria-label="Réglages de l'élément">
            <div className="toolbar" style={{ marginBottom: 6 }}>
              <strong>{TYPE_LABELS[cur.type]}</strong>
              <button type="button" className="ghost small" onClick={duplicate}>Dupliquer</button>
              <button type="button" className="ghost small" onClick={() => order(1)}>Premier plan</button>
              <button type="button" className="ghost small" onClick={() => order(-1)}>Arrière-plan</button>
              <button type="button" className="ghost small danger" onClick={remove}>Supprimer</button>
            </div>

            {cur.type === 'texte' && <>
              <label className="lc-field full">Texte (variables entre accolades)
                <textarea ref={textRef} rows={2} value={cur.text || ''} onChange={(e) => update(cur.id, { text: e.target.value })} aria-label="Texte de la zone" />
              </label>
              <div className="lc-vars" aria-label="Insérer une variable">
                {vars.map((v) => <button key={v.key} type="button" className="chip" title={`${v.label} (ex. ${v.example})`} onClick={() => insertVar(v.key)}>{v.label}</button>)}
              </div>
            </>}
            {(cur.type === 'qr' || cur.type === 'code-barres') && (
              <label className="lc-field full">Contenu du code (vide = le code de l'article{cur.type === 'qr' ? ', ou le lien vers sa fiche' : ''})
                <input value={cur.text || ''} placeholder="{code}" onChange={(e) => update(cur.id, { text: e.target.value || undefined })} aria-label="Contenu du code" />
              </label>
            )}
            {cur.type === 'logo' && !logo && <p className="muted">Pas encore de logo : ajoute-le dans Paramètres → Ma société.</p>}

            <div className="lc-grid">
              <label className="lc-field">X (mm)<NumInput value={cur.x} onChange={(n) => update(cur.id, { x: n })} aria-label="Position X" /></label>
              <label className="lc-field">Y (mm)<NumInput value={cur.y} onChange={(n) => update(cur.id, { y: n })} aria-label="Position Y" /></label>
              <label className="lc-field">Largeur<NumInput value={cur.w} min={0.2} onChange={(n) => update(cur.id, cur.type === 'qr' ? { w: n, h: n } : { w: n })} aria-label="Largeur" /></label>
              <label className="lc-field">Hauteur<NumInput value={cur.h} min={0.2} onChange={(n) => update(cur.id, cur.type === 'qr' ? { w: n, h: n } : { h: n })} aria-label="Hauteur" /></label>
              <label className="lc-field">Rotation (°)<NumInput value={cur.rot || 0} onChange={(n) => update(cur.id, { rot: (((Math.round(n) % 360) + 360) % 360) || undefined })} aria-label="Rotation" /></label>
            </div>
            <div className="toolbar">
              <button type="button" className="ghost small" onClick={() => update(cur.id, { rot: (((cur.rot || 0) + 270) % 360) || undefined })}>Tourner ↺ 90°</button>
              <button type="button" className="ghost small" onClick={() => update(cur.id, { rot: (((cur.rot || 0) + 90) % 360) || undefined })}>Tourner ↻ 90°</button>
              <button type="button" className="ghost small" onClick={() => update(cur.id, { x: r2((W - cur.w) / 2) })}>Centrer horizontalement</button>
              <button type="button" className="ghost small" onClick={() => update(cur.id, { y: r2((H - cur.h) / 2) })}>Centrer verticalement</button>
            </div>

            {cur.type === 'texte' && <>
              <div className="lc-grid">
                <label className="lc-field">Taille (pt)<NumInput value={cur.size || 8} min={2} onChange={(n) => update(cur.id, { size: n })} aria-label="Taille du texte" /></label>
                <label className="lc-field">Police
                  <select value={cur.font || ''} onChange={(e) => update(cur.id, { font: (e.target.value || undefined) as LabelFont | undefined })} aria-label="Police de la zone">
                    <option value="">Celle du modèle</option>
                    {Object.entries(FONT_LABELS).map(([kk, v]) => <option key={kk} value={kk}>{v}</option>)}
                  </select>
                </label>
              </div>
              <div className="toolbar">
                <div className="seg" role="group" aria-label="Alignement">
                  {(['gauche', 'centre', 'droite'] as const).map((a) => <button key={a} type="button" aria-pressed={(cur.align || 'gauche') === a} onClick={() => update(cur.id, { align: a })}>{a}</button>)}
                </div>
                <div className="seg" role="group" aria-label="Position verticale">
                  {(['haut', 'centre', 'bas'] as const).map((a) => <button key={a} type="button" aria-pressed={(cur.vAlign || 'centre') === a} onClick={() => update(cur.id, { vAlign: a })}>{a}</button>)}
                </div>
              </div>
              <div className="toolbar">
                <label className="check-row"><input type="checkbox" checked={!!cur.bold} onChange={(e) => update(cur.id, { bold: e.target.checked || undefined })} /> Gras</label>
                <label className="check-row"><input type="checkbox" checked={!!cur.italic} onChange={(e) => update(cur.id, { italic: e.target.checked || undefined })} /> Italique</label>
                <label className="check-row"><input type="checkbox" checked={!!cur.upper} onChange={(e) => update(cur.id, { upper: e.target.checked || undefined })} /> Majuscules</label>
                <label className="check-row"><input type="checkbox" checked={cur.wrap !== false} onChange={(e) => update(cur.id, { wrap: e.target.checked ? undefined : false })} /> Sur plusieurs lignes</label>
                <label className="check-row"><input type="checkbox" checked={!!cur.invert} onChange={(e) => update(cur.id, { invert: e.target.checked || undefined })} /> Blanc sur noir</label>
              </div>
              <p className="muted" style={{ margin: 0 }}>Si le texte ne tient pas dans la zone, il est réduit jusqu'à tenir.</p>
            </>}
            {cur.type === 'cadre' && (
              <div className="lc-grid">
                <label className="check-row"><input type="checkbox" checked={!!cur.fill} onChange={(e) => update(cur.id, { fill: e.target.checked || undefined })} /> Rempli de noir (trait, pavé)</label>
                {!cur.fill && <label className="lc-field">Épaisseur (mm)<NumInput value={cur.stroke ?? 0.3} min={0.1} onChange={(n) => update(cur.id, { stroke: n })} aria-label="Épaisseur du trait" /></label>}
                <label className="lc-field">Coins arrondis (mm)<NumInput value={cur.radius || 0} min={0} onChange={(n) => update(cur.id, { radius: n || undefined })} aria-label="Coins arrondis de l'élément" /></label>
              </div>
            )}
          </div>
        )}
        <p className="muted lc-help">Glisser pour déplacer · poignées carrées : taille · poignée ronde : rotation (Maj : sans aimant) · flèches : 0,5 mm (Maj : 2 mm, Alt : 0,1 mm) · Suppr · Ctrl+D dupliquer · Ctrl+Z annuler.</p>
      </div>
    </div>
  );
}
