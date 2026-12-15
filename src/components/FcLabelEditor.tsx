import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Field, Modal, NumInput } from './ui';
import { resizeImage } from '../image';
import {
  FC_CSS, FC_KINDS, fcColors, splitTitle, fcQrAt, fcQrClamp, FC_PAGE_CSS, FC_SIZES, PICTOS, fcBrands, fcDims, fcLabelHtml, fcPageHtml, pictoSvg,
  type FcCorner, type FcCtx, type FcKind, type FcLabel, type FcPlaced, type FcSize, type FcWatermark, type PictoId,
} from '../flightLabels';

const PX_PER_MM = 96 / 25.4;

/** feuille de style des étiquettes (une seule fois dans la page) */
export function FcStyles() {
  return <style dangerouslySetInnerHTML={{ __html: FC_CSS + FC_PAGE_CSS }} />;
}

/** largeur disponible d'un conteneur (px) */
function useWidth<T extends HTMLElement>(): [React.RefObject<T | null>, number] {
  const ref = useRef<T>(null);
  const [w, setW] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    setW(el.clientWidth);
    const ro = new ResizeObserver(() => setW(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w];
}

/** Aperçu réduit d'un contenu mesuré en mm, ajusté à la largeur disponible (max = taille réelle). */
function Scaled({ wMm, hMm, html, max, onZone, onQrDrag, onQrDrop }: { wMm: number; hMm: number; html: string; max?: number; onZone?: (z: string) => void; onQrDrag?: (x: number, y: number) => void; onQrDrop?: () => void }) {
  const [ref, avail] = useWidth<HTMLDivElement>();
  const k = avail ? Math.min(1, Math.min(avail, max || avail) / (wMm * PX_PER_MM)) : 0;
  // glisser le QR code : position du coin haut-gauche en % du cadre
  const grab = useRef<{ dx: number; dy: number; moved: boolean } | null>(null);
  const moved = useRef(false);
  return (
    <div ref={ref} style={{ width: '100%' }}>
      <div className={onQrDrag ? 'fc-drag' : undefined} style={{ width: wMm * PX_PER_MM * k, height: hMm * PX_PER_MM * k, overflow: 'hidden', cursor: onZone ? 'pointer' : undefined }}
        onPointerDown={onQrDrag ? (e) => {
          const el = (e.target as HTMLElement).closest('.fc-qr') as HTMLElement | null;
          if (!el) return;
          const q = el.getBoundingClientRect();
          grab.current = { dx: e.clientX - q.left, dy: e.clientY - q.top, moved: false };
          (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
          e.preventDefault();
        } : undefined}
        onPointerMove={onQrDrag ? (e) => {
          const g = grab.current;
          // l'aperçu est redessiné à chaque mouvement : on relit le cadre à chaque fois
          const frame = (e.currentTarget as HTMLElement).querySelector('.fc');
          if (!g || !frame) return;
          const r = frame.getBoundingClientRect();
          if (!r.width || !r.height) return;
          g.moved = true;
          onQrDrag(((e.clientX - g.dx - r.left) / r.width) * 100, ((e.clientY - g.dy - r.top) / r.height) * 100);
        } : undefined}
        onPointerUp={onQrDrag ? () => { moved.current = !!grab.current?.moved; grab.current = null; if (moved.current) onQrDrop?.(); } : undefined}
        onPointerCancel={onQrDrag ? () => { grab.current = null; } : undefined}
        onClick={onZone ? (e) => { if (moved.current) { moved.current = false; return; } const z = (e.target as HTMLElement).closest('[data-zone]')?.getAttribute('data-zone'); if (z) onZone(z); } : undefined}>
        {k > 0 && <div style={{ transform: `scale(${k})`, transformOrigin: '0 0', width: `${wMm}mm` }} dangerouslySetInnerHTML={{ __html: html }} />}
      </div>
    </div>
  );
}

export function FcPreview({ label, ctx, max, onZone, onQrDrag, onQrDrop }: { label: FcLabel; ctx: FcCtx; max?: number; onZone?: (z: string) => void; onQrDrag?: (x: number, y: number) => void; onQrDrop?: () => void }) {
  const [w, h] = fcDims(label.size);
  return <Scaled wMm={w} hMm={h} html={fcLabelHtml(label, ctx)} max={max} onZone={onZone} onQrDrag={onQrDrag} onQrDrop={onQrDrop} />;
}

export function FcPagePreview({ placed, ctx, max }: { placed: FcPlaced[]; ctx: FcCtx; max?: number }) {
  return <div className="fc-page-prev"><Scaled wMm={210} hMm={297} html={fcPageHtml(placed, ctx)} max={max} /></div>;
}

const ZONE_FIELD: Record<string, string> = { logo: 'fc-f-logo', client: 'fc-f-client', location: 'fc-f-location', title: 'fc-f-title', lines: 'fc-f-lines', brands: 'fc-f-brands', footer: 'fc-f-footer', pictos: 'fc-f-pictos', image: 'fc-f-image', qr: 'fc-f-qr' };

function Section({ id, title, children }: { id?: string; title: string; children: ReactNode }) {
  return <fieldset id={id} className="fc-sec"><legend>{title}</legend>{children}</fieldset>;
}

/** Éditeur d'une étiquette : aperçu en direct (toucher une zone pour la modifier) + réglages. */
export function FcLabelEditor({ initial, ctx, brands, onSave, onClose, onDelete, onReload, units = [], onSaveAll, resize }: {
  /** changement de taille : applique le modèle de la nouvelle taille */
  resize?: (l: FcLabel, size: FcSize) => FcLabel;
  initial: FcLabel; ctx: FcCtx; brands: string[];
  onSave: (l: FcLabel) => void; onClose: () => void; onDelete?: () => void;
  /** unités numérotées de l'article (#1, #2…) : leur code va dans le QR */
  units?: { id: string; number?: number; code: string }[];
  /** nouvelle étiquette : une par unité d'un coup */
  onSaveAll?: (list: FcLabel[]) => void;
  /** recharge le contenu depuis la fiche de l'article d'origine */
  onReload?: (l: FcLabel) => FcLabel | undefined;
}) {
  // titre « modèle (description) » : séparé une fois pour que la description soit modifiable à part
  const [l, setL] = useState<FcLabel>(() => (initial.subtitle === undefined && initial.kind === 'contenu' ? { ...initial, title: splitTitle(initial.title).main, subtitle: splitTitle(initial.title).sub } : initial));
  const set = (p: Partial<FcLabel>) => setL((x) => ({ ...x, ...p }));
  const setLine = (i: number, p: Partial<FcLabel['lines'][number]>) => set({ lines: l.lines.map((x, j) => (j === i ? { ...x, ...p } : x)) });
  const [flash, setFlash] = useState('');
  useEffect(() => { if (!flash) return; const t = setTimeout(() => setFlash(''), 1200); return () => clearTimeout(t); }, [flash]);
  const goZone = (z: string) => {
    const el = document.getElementById(ZONE_FIELD[z] || '');
    if (!el) return;
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    (el.querySelector('input,select,textarea') as HTMLElement | null)?.focus({ preventScroll: true });
    setFlash(ZONE_FIELD[z]);
  };
  const cls = (id: string) => 'fc-sec-wrap' + (flash === id ? ' flash' : '');
  const pickImage = async (f?: File) => { if (f) set({ image: await resizeImage(f, 900, true) }); };
  const content = l.kind === 'contenu';
  const lineBrands = fcBrands(l);

  return (
    <Modal title="Étiquette de flight case" onClose={onClose} wide>
      <FcStyles />
      <div className="fc-editor">
        <div className="fc-ed-prev">
          <FcPreview label={l} ctx={ctx} onZone={goZone} onQrDrag={l.qr?.on ? (x, y) => setL((v) => (v.qr ? { ...v, qr: fcQrClamp({ ...v.qr, x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10 }, v.size) } : v)) : undefined} />
          <p className="muted small">Touche une zone de l'étiquette pour la modifier{l.qr?.on ? ' ; fais glisser le QR code pour le placer' : ''}.</p>
        </div>
        <div className="fc-ed-form">
          <div className="form">
            <Field label="Type">
              <select value={l.kind} onChange={(e) => set({ kind: e.target.value as FcKind })}>
                {(Object.keys(FC_KINDS) as FcKind[]).map((k) => <option key={k} value={k}>{FC_KINDS[k]}</option>)}
              </select>
            </Field>
            <Field label="Taille">
              <select value={l.size} onChange={(e) => { const size = e.target.value as FcSize; setL(resize ? resize(l, size) : { ...l, size, qr: l.qr && fcQrClamp(l.qr, size) }); }}>
                {FC_SIZES.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
              </select>
            </Field>
            <Field label="Exemplaires"><NumInput step="1" min={1} value={l.copies} onChange={(n) => set({ copies: Math.max(1, Math.min(50, Math.round(n) || 1)) })} aria-label="Exemplaires" /></Field>
          </div>

          <div id="fc-f-logo" className={cls('fc-f-logo')}>
            <Section title="Mon logo">
              <select value={l.logoId || ''} onChange={(e) => set({ logoId: e.target.value || undefined })} aria-label="Variante du logo">
                <option value="">{ctx.logos[0] ? `${ctx.logos[0].name} (par défaut)` : ctx.companyLogo ? 'Logo de la société' : 'Nom de la société'}</option>
                {ctx.logos.slice(1).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                <option value="none">Aucun logo</option>
              </select>
              {!ctx.logos.length && <small className="muted">Ajoute tes variantes de logo dans « Mes logos et marques » sur la page.</small>}
            </Section>
          </div>

          <div className="form">
            <div id="fc-f-client" className={cls('fc-f-client')}><Field label={ctx.captions.client}><input value={l.client || ''} onChange={(e) => set({ client: e.target.value })} placeholder="vide = à écrire à la main" /></Field></div>
            <div id="fc-f-location" className={cls('fc-f-location')}><Field label={ctx.captions.location}><input value={l.location || ''} onChange={(e) => set({ location: e.target.value })} /></Field></div>
          </div>

          {l.kind !== 'vierge' && (
            <div id="fc-f-title" className={cls('fc-f-title')}>
              <div className="form">
                <Field label="Titre (marque et modèle, en gros)"><input value={l.title} onChange={(e) => set({ title: e.target.value })} /></Field>
                <Field label="N° de l'exemplaire (après le titre : « #1 »)">
                  <div className="fc-unit">
                    <input inputMode="numeric" value={l.unitNo || ''} placeholder="ex. 1" aria-label="Numéro d'exemplaire"
                      onChange={(e) => set({ unitNo: e.target.value.replace(/^#/, '') || undefined, unitId: undefined, ...(l.unitId ? { qrCode: initial.unitId ? l.qrCode : initial.qrCode } : {}) })} />
                    {units.length > 0 && (
                      <select value={l.unitId || ''} aria-label="Choisir l'unité" onChange={(e) => {
                        const u = units.find((x) => x.id === e.target.value);
                        set(u ? { unitId: u.id, unitNo: u.number ? String(u.number) : l.unitNo, qrCode: u.code } : { unitId: undefined, unitNo: undefined, qrCode: initial.unitId ? l.qrCode : initial.qrCode });
                      }}>
                        <option value="">Unité : aucune</option>
                        {units.map((u) => <option key={u.id} value={u.id}>{u.number ? `#${u.number} · ` : ''}{u.code}</option>)}
                      </select>
                    )}
                  </div>
                </Field>
                {l.kind === 'contenu' && <Field label="Description (en plus petit)"><input value={l.subtitle || ''} placeholder="ex. PC portable, Office" onChange={(e) => set({ subtitle: e.target.value })} /></Field>}
                <Field label="Marque devant le titre">
                  <input list="fc-brands" value={l.titleBrand || ''} onChange={(e) => set({ titleBrand: e.target.value || undefined })} placeholder="aucune" />
                </Field>
              </div>
            </div>
          )}
          <datalist id="fc-brands">{brands.map((b) => <option key={b} value={b} />)}</datalist>

          {content && (
            <div id="fc-f-lines" className={cls('fc-f-lines')}>
              <Section title={`Contenu (${l.lines.length} ligne${l.lines.length > 1 ? 's' : ''})`}>
                <div className="fc-lines">
                  {l.lines.map((x, i) => (
                    <div key={i} className="fc-line">
                      <NumInput className="w-qty" step="1" min={0} value={x.qty} onChange={(n) => setLine(i, { qty: Math.max(0, Math.round(n) || 0) })} aria-label="Quantité" />
                      <input className="fc-line-n" value={x.name} onChange={(e) => setLine(i, { name: e.target.value })} aria-label="Désignation" />
                      <input className="fc-line-b" list="fc-brands" value={x.brand || ''} placeholder="marque" onChange={(e) => setLine(i, { brand: e.target.value || undefined })} aria-label="Marque" />
                      <button className="ghost small" title="Monter" aria-label="Monter" disabled={!i} onClick={() => { const a = [...l.lines]; [a[i - 1], a[i]] = [a[i], a[i - 1]]; set({ lines: a }); }}>↑</button>
                      <button className="ghost small" title="Retirer" aria-label="Retirer la ligne" onClick={() => set({ lines: l.lines.filter((_, j) => j !== i) })}>✕</button>
                    </div>
                  ))}
                </div>
                <div className="toolbar" style={{ marginBottom: 0 }}>
                  <button className="secondary small" onClick={() => set({ lines: [...l.lines, { qty: 1, name: '' }] })}>+ Ligne</button>
                  {onReload && l.equipmentId && <button className="secondary small" onClick={() => { const r = onReload(l); if (r) setL(r); }}>Recharger depuis la fiche</button>}
                </div>
              </Section>
            </div>
          )}

          {l.kind !== 'standard' && (
            <label className="check-row"><input type="checkbox" checked={l.checks} onChange={(e) => set({ checks: e.target.checked })} /> Cases OUT / IN à cocher</label>
          )}
          {content && (
            <div id="fc-f-brands" className={cls('fc-f-brands')}>
              <Field label="Bande des logos de marques en bas">
                <select value={l.brandRow} onChange={(e) => set({ brandRow: e.target.value as FcLabel['brandRow'] })}>
                  <option value="auto">Auto : seulement si plusieurs marques{lineBrands.length ? ` (${lineBrands.length} ici)` : ''}</option>
                  <option value="on">Toujours</option>
                  <option value="off">Jamais</option>
                </select>
              </Field>
            </div>
          )}

          <div id="fc-f-pictos" className={cls('fc-f-pictos')}>
            <Section title="Pictos de manutention">
              <div className="fc-pick">
                {(Object.keys(PICTOS) as PictoId[]).map((p) => {
                  const on = l.pictos.includes(p);
                  return (
                    <button key={p} type="button" className={'fc-picto' + (on ? ' on' : '')} aria-pressed={on} title={PICTOS[p].label}
                      onClick={() => set({ pictos: on ? l.pictos.filter((x) => x !== p) : [...l.pictos, p] })}>
                      <span dangerouslySetInnerHTML={{ __html: pictoSvg(p) }} />{PICTOS[p].label}
                    </button>
                  );
                })}
              </div>
            </Section>
          </div>

          <div id="fc-f-qr" className={cls('fc-f-qr')}>
            <Section title="QR code">
              <label className="check-row"><input type="checkbox" checked={!!l.qr?.on} onChange={(e) => set({ qr: e.target.checked ? (l.qr ? { ...l.qr, on: true } : fcQrAt(l.size, 'bas-droite')) : l.qr && { ...l.qr, on: false } })} />
                {l.qrCode ? <>QR code de l'article ou du kit <code>{l.qrCode}</code></> : 'QR code'}</label>
              {l.qr?.on && (
                <>
                  {!l.qrCode && <input value={l.qrText || ''} placeholder="Texte ou lien encodé dans le QR" onChange={(e) => set({ qrText: e.target.value })} aria-label="Contenu du QR code" />}
                  {ctx.qrPayload && l.qrCode && <small className="muted">Le QR ouvre la fiche publique de l'article (réglage de la page Étiquettes QR).</small>}
                  <div className="toolbar" style={{ margin: '6px 0 0' }}>
                    {(['haut-droite', 'centre-droite', 'bas-droite', 'bas-gauche'] as FcCorner[]).map((c) => (
                      <button key={c} type="button" className="ghost small" onClick={() => set({ qr: fcQrAt(l.size, c, l.qr?.size) })}>{c.replace('-', ' ')}</button>
                    ))}
                  </div>
                  <Field label={`Taille (${Math.round(l.qr.size)} mm)`}>
                    <input type="range" min={10} max={Math.min(60, Math.round(Math.min(...fcDims(l.size)) - 4))} value={Math.round(l.qr.size)} onChange={(e) => set({ qr: fcQrClamp({ ...l.qr!, size: Number(e.target.value) }, l.size) })} aria-label="Taille du QR code" />
                  </Field>
                </>
              )}
            </Section>
          </div>

          <div id="fc-f-image" className={cls('fc-f-image')}>
            <Section title="Image / photo">
              <div className="toolbar" style={{ marginBottom: 0 }}>
                <label className="btn secondary small">{l.image ? 'Changer l\'image' : 'Importer une image'}<input type="file" accept="image/*" hidden onChange={(e) => void pickImage(e.target.files?.[0])} /></label>
                {l.image && <button className="ghost small" onClick={() => set({ image: undefined, watermark: l.watermark === 'image' ? 'none' : l.watermark })}>Retirer</button>}
              </div>
            </Section>
          </div>

          <Section title="Filigrane">
            <div className="form">
              <Field label="Image en filigrane">
                <select value={l.watermark} onChange={(e) => set({ watermark: e.target.value as FcWatermark })}>
                  <option value="none">Aucun</option>
                  <option value="logo">Mon logo</option>
                  <option value="marque">Logo de la marque (le titre écrit alors la marque en texte)</option>
                  <option value="image" disabled={!l.image}>Image importée{l.image ? '' : ' (importer d\'abord)'}</option>
                </select>
              </Field>
              {l.watermark !== 'none' && (
                <Field label={`Intensité (${Math.round(l.wmOpacity * 100)} %)`}>
                  <input type="range" min={3} max={40} value={Math.round(l.wmOpacity * 100)} onChange={(e) => set({ wmOpacity: Number(e.target.value) / 100 })} aria-label="Intensité du filigrane" />
                </Field>
              )}
            </div>
            {l.watermark === 'marque' && !ctx.brandLogos[(l.titleBrand || lineBrands[0] || '').trim().toLowerCase()] && <small className="muted">Pas encore de logo pour cette marque : ajoute-le dans « Mes logos et marques ».</small>}
          </Section>

          <Section title="Couleurs">
            <div className="fc-colors">
              <label>Cadre et traits <input type="color" value={l.color} onChange={(e) => set({ color: e.target.value })} /></label>
              <label>Titre <input type="color" value={l.accent} onChange={(e) => set({ accent: e.target.value })} /></label>
              <label>Fond <input type="color" value={l.bg} onChange={(e) => set({ bg: e.target.value })} /></label>
              <button className="ghost small" onClick={() => set({ color: '#000000', accent: '#000000', bg: '#ffffff' })}>Noir et blanc</button>
            </div>
            {(() => {
              const k = fcColors(l);
              const msg = [!k.accentOk && 'la couleur du titre', !k.frameOk && 'la couleur du cadre'].filter(Boolean);
              return msg.length ? <small className="fc-warn">Contraste trop faible avec le fond pour {msg.join(' et ')} : remplacée par {k.dark ? 'du blanc' : 'du noir'} à l'impression.</small>
                : k.dark ? <small className="muted">Fond foncé : texte et logos des marques imprimés en blanc.</small> : null;
            })()}
          </Section>

          <div id="fc-f-footer" className={cls('fc-f-footer')}>
            <Section title="Pied de page">
              <label className="check-row"><input type="checkbox" checked={l.footer !== ''} onChange={(e) => set({ footer: e.target.checked ? undefined : '' })} /> Afficher</label>
              {l.footer !== '' && <input value={l.footer ?? ''} placeholder={ctx.footer || 'coordonnées de la société'} onChange={(e) => set({ footer: e.target.value || undefined })} aria-label="Texte du pied de page" />}
            </Section>
          </div>
        </div>
      </div>
      <div className="toolbar fc-actions">
        {onDelete && <button className="danger" onClick={onDelete}>Retirer de la file</button>}
        <span style={{ flex: 1 }} />
        <button className="secondary" onClick={onClose}>Annuler</button>
        {onSaveAll && units.length > 1 && l.kind !== 'vierge' && (
          <button className="secondary" onClick={() => onSaveAll(units.map((u, i) => ({ ...l, id: i ? Math.random().toString(36).slice(2, 10) : l.id, unitId: u.id, unitNo: u.number ? String(u.number) : undefined, qrCode: u.code, copies: 1 })))}>
            Une par exemplaire ({units.length})
          </button>
        )}
        <button onClick={() => onSave(l)}>Enregistrer</button>
      </div>
    </Modal>
  );
}
