import { useLiveQuery } from 'dexie-react-hooks';
import { useMemo, useState } from 'react';
import { Field, NumInput, useSettings } from './ui';
import { db, getSettings } from '../db';
import { uid } from '../utils';
import { qrLinkFor } from '../publicCard';
import { resizeImage } from '../image';
import { fetchBrandLogo, logoFromBlob, searchBrandLogos, type LogoCandidate } from '../brandLogos';
import { FcPreview, FcStyles } from './FcLabelEditor';
import {
  FC_SIZES, brandKey, fcBrands, fcCtx, fcDefaults, fcDims, fcHasSizeTemplate, fcQrAt, fcQrClamp, newFcLabel,
  type FcCtx, type FcDefaults as FcDefaultValues, type FcLabel, type FcSettings, type FcSize, type FcWatermark,
} from '../flightLabels';

export async function saveFc(fn: (f: FcSettings) => FcSettings) {
  const s = await getSettings();
  await db.settings.put({ ...s, fcLabels: fn(s.fcLabels || {}) });
}

/** marques déjà cherchées pendant cette session (pas de nouvelle recherche à chaque enregistrement) */
const tried = new Set<string>();

/**
 * Cherche sur Wikimedia le logo des marques qui n'en ont pas et garde le premier trouvé
 * (assombri s'il est trop clair pour le papier). Silencieux hors ligne.
 */
export async function autoFetchLogos(brands: string[], force = false) {
  const found: string[] = [], missed: string[] = [];
  let error = '';
  for (const b of brands) {
    const k = brandKey(b);
    if (!k || (!force && tried.has(k))) continue;
    tried.add(k);
    const cur = (await getSettings()).fcLabels?.brandLogos || {};
    if (cur[k]) continue;
    try {
      const [c] = await searchBrandLogos(b, 1);
      // automatiquement : seulement le logo officiel ou un fichier nommé « logo » (sinon on laisse choisir)
      if (!c || !(c.official || /logo|wordmark|signet/i.test(c.title))) { missed.push(b); continue; }
      const { src } = await fetchBrandLogo(c);
      await saveFc((f) => ({ ...f, brandLogos: { ...f.brandLogos, [k]: f.brandLogos?.[k] || src } }));
      found.push(b);
    } catch (e) { missed.push(b); error = (e as Error).message; }
  }
  return { found, missed, error };
}

/**
 * Tous les réglages des étiquettes de flight case, au même endroit (Modèles de documents → Étiquettes flight case) :
 * réglages des nouvelles étiquettes, variantes de mon logo, logos des marques, textes et marge.
 */
export function FcSettingsPanel() {
  const settings = useSettings();
  const ctx = fcCtx(settings, qrLinkFor(settings));
  const fc = settings.fcLabels || {};
  const queue = fc.queue || [];
  const equipment = useLiveQuery(() => db.equipment.toArray(), []);
  const brands = useMemo(() => {
    const m = new Map<string, string>();
    for (const e of equipment || []) if (e.brand?.trim()) m.set(brandKey(e.brand), e.brand.trim());
    return [...m.values()].sort((a, b) => a.localeCompare(b, 'fr'));
  }, [equipment]);
  const logos = fc.logos || [];
  const bl = fc.brandLogos || {};
  const [newBrand, setNewBrand] = useState('');
  const used = new Map<string, string>();
  for (const l of queue) for (const b of [l.titleBrand, ...fcBrands(l)]) if (b?.trim()) used.set(brandKey(b), b.trim());
  for (const k of Object.keys(bl)) if (!used.has(k)) used.set(k, brands.find((b) => brandKey(b) === k) || k);
  const [extra, setExtra] = useState<string[]>([]);
  for (const b of extra) if (!used.has(brandKey(b))) used.set(brandKey(b), b);
  const list = [...used.entries()].sort((a, b) => a[1].localeCompare(b[1], 'fr'));
  const [busy, setBusy] = useState('');
  const [cands, setCands] = useState<{ brand: string; list: LogoCandidate[]; error?: string } | null>(null);
  const [note, setNote] = useState('');
  const setBrandLogo = async (b: string, f?: Blob) => {
    if (!f || !b.trim()) return;
    const { src, darkened } = await logoFromBlob(f);
    await saveFc((x) => ({ ...x, brandLogos: { ...x.brandLogos, [brandKey(b)]: src } }));
    setNote(darkened ? `Logo ${b} trop clair pour le papier : assombri pour rester lisible.` : '');
  };
  const search = async (brand: string) => {
    setBusy(brand); setCands(null);
    try { setCands({ brand, list: await searchBrandLogos(brand) }); }
    catch (e) { setCands({ brand, list: [], error: (e as Error).message }); }
    finally { setBusy(''); }
  };
  const pick = async (brand: string, c: LogoCandidate) => {
    setBusy(brand);
    try {
      const r = await fetch(c.url);
      if (!r.ok) throw new Error('Téléchargement impossible (' + r.status + ')');
      await setBrandLogo(brand, await r.blob());
      setCands(null);
    } catch (e) { alert((e as Error).message); }
    finally { setBusy(''); }
  };
  const missing = list.filter(([k]) => !bl[k]).map(([, n]) => n);

  return (
    <>
    <FcStyles />
    <FcDefaults fc={fc} ctx={ctx} />
    <div className="card fc-logos">
      <h2>Variantes de mon logo</h2>
      <p className="muted">Le premier est utilisé par défaut ; chaque étiquette peut en choisir un autre (couleur, noir, horizontal…). PNG transparent conseillé.</p>
      <div className="fc-logo-grid">
        {logos.map((x, i) => (
          <div key={x.id} className="fc-logo-card">
            <img src={x.src} alt={x.name} />
            <input value={x.name} aria-label="Nom de la variante" onChange={(e) => void saveFc((f) => ({ ...f, logos: (f.logos || []).map((y) => (y.id === x.id ? { ...y, name: e.target.value } : y)) }))} />
            <div className="toolbar" style={{ marginBottom: 0 }}>
              {i > 0 ? <button className="ghost small" onClick={() => void saveFc((f) => ({ ...f, logos: [x, ...(f.logos || []).filter((y) => y.id !== x.id)] }))}>Par défaut</button> : <span className="badge">par défaut</span>}
              <button className="ghost small" onClick={() => { if (confirm(`Supprimer « ${x.name} » ?`)) void saveFc((f) => ({ ...f, logos: (f.logos || []).filter((y) => y.id !== x.id) })); }}>Supprimer</button>
            </div>
          </div>
        ))}
        <label className="btn secondary fc-logo-add">+ Ajouter une variante
          <input type="file" accept="image/*" hidden aria-label="Ajouter une variante de logo" onChange={async (e) => {
            const f = e.target.files?.[0]; e.target.value = '';
            if (!f) return;
            const src = await resizeImage(f, 800, true);
            await saveFc((x) => ({ ...x, logos: [...(x.logos || []), { id: uid(), name: f.name.replace(/\.[^.]+$/, ''), src }] }));
          }} />
        </label>
      </div>

    </div>
    <div className="card fc-logos">
      <h2>Logos des marques du contenu</h2>
      <p className="muted">Affichés devant le titre (flight d'une seule marque), dans la bande du bas (plusieurs marques) et en filigrane. Sans logo, le nom de la marque est écrit.</p>
      <label className="check-row"><input type="checkbox" checked={!!fc.monoLogos} onChange={(e) => void saveFc((f) => ({ ...f, monoLogos: e.target.checked || undefined }))} /> Imprimer les logos des marques en noir (sobre, lisible sur toute imprimante)</label>
      {missing.length > 0 && (
        <div className="toolbar" style={{ margin: '6px 0' }}>
          <button className="secondary small" disabled={!!busy} onClick={async () => {
            setBusy('*');
            const r = await autoFetchLogos(missing, true);
            setBusy('');
            setNote(r.found.length ? `Logos trouvés : ${r.found.join(', ')}.${r.missed.length ? ` Rien de sûr pour : ${r.missed.join(', ')} (bouton « Chercher » pour choisir).` : ''}` : `Aucun logo trouvé automatiquement${r.error ? ` (${r.error})` : ''}.`);
          }}>{busy === '*' ? 'Recherche…' : `Chercher les logos manquants (${missing.length})`}</button>
        </div>
      )}
      {note && <p className="info">{note}</p>}
      <div className="fc-brand-list">
        {list.map(([k, name]) => (
          <div key={k} className="fc-brand-row">
            <div className="fc-brand">
              <span className="fc-brand-n">{name}</span>
              {bl[k] ? <img src={bl[k]} alt={name} style={fc.monoLogos ? { filter: 'brightness(0)' } : undefined} /> : <span className="muted small">pas de logo</span>}
              <button className="secondary small" disabled={!!busy} onClick={() => void search(name)}>{busy === name ? 'Recherche…' : 'Chercher'}</button>
              <label className="btn secondary small">Importer<input type="file" accept="image/*" hidden aria-label={`Logo ${name}`} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; void setBrandLogo(name, f); }} /></label>
              {bl[k] && <button className="ghost small" aria-label={`Retirer le logo ${name}`} onClick={() => void saveFc((x) => { const b = { ...x.brandLogos }; delete b[k]; return { ...x, brandLogos: b }; })}>✕</button>}
            </div>
            {cands?.brand === name && (
              cands.list.length
                ? <div className="fc-cands">{cands.list.map((c) => <button key={c.url} className="fc-cand" title={c.title} aria-label={`Choisir ${c.title}`} onClick={() => void pick(name, c)}><img src={c.thumb} alt={c.title} loading="lazy" />{c.official && <span className="fc-off">officiel</span>}</button>)}
                  <button className="ghost small" onClick={() => setCands(null)}>Fermer</button></div>
                : <small className="muted">{cands.error || 'Aucun logo trouvé sur Wikimedia : importe-le depuis un fichier.'}</small>
            )}
          </div>
        ))}
      </div>
      <div className="toolbar" style={{ marginTop: 8 }}>
        <input list="fc-all-brands" placeholder="Autre marque…" value={newBrand} onChange={(e) => setNewBrand(e.target.value)} aria-label="Nom de la marque" />
        <datalist id="fc-all-brands">{brands.map((b) => <option key={b} value={b} />)}</datalist>
        <button className="secondary small" disabled={!newBrand.trim() || !!busy} onClick={() => { const b = newBrand.trim(); setNewBrand(''); void search(b).then(() => undefined); setExtra((x) => [...x, b]); }}>Chercher</button>
        <label className={'btn secondary small' + (newBrand.trim() ? '' : ' disabled')}>Importer
          <input type="file" accept="image/*" hidden disabled={!newBrand.trim()} aria-label="Logo de la marque" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; void setBrandLogo(newBrand, f).then(() => setNewBrand('')); }} />
        </label>
      </div>

    </div>
    <div className="card fc-logos">
      <h2>Textes et mise en page</h2>
      <div className="form">
        <label className="field full"><span>Pied de page par défaut</span>
          <input value={fc.footer ?? ''} placeholder="vide = nom, email, téléphone et n° de TVA de la société" onChange={(e) => void saveFc((f) => ({ ...f, footer: e.target.value || undefined }))} />
        </label>
        <label className="field"><span>Marge blanche autour du cadre (mm)</span>
          <NumInput step="0.5" min={0} value={fc.whiteMargin ?? 2} onChange={(n) => void saveFc((f) => ({ ...f, whiteMargin: Math.max(0, Math.min(8, Number.isFinite(n) ? n : 2)) }))} aria-label="Marge blanche (mm)" />
        </label>
        {(['client', 'location', 'content'] as const).map((k) => (
          <label key={k} className="field"><span>Intitulé « {k === 'client' ? 'CLIENT/PRODUCTION' : k === 'location' ? 'LOCATION' : 'CONTENT'} »</span>
            <input value={fc.captions?.[k] ?? ''} placeholder={k === 'client' ? 'CLIENT/PRODUCTION' : k === 'location' ? 'LOCATION' : 'CONTENT'} onChange={(e) => void saveFc((f) => ({ ...f, captions: { ...f.captions, [k]: e.target.value || undefined } }))} />
          </label>
        ))}
      </div>
    </div>
    </>
  );
}

/** Réglages appliqués à chaque nouvelle étiquette (modifiables ensuite étiquette par étiquette). */
function FcDefaults({ fc, ctx }: { fc: FcSettings; ctx: FcCtx }) {
  /** '' = modèle commun, sinon le modèle d'une taille */
  const [tab, setTab] = useState<FcSize | ''>('');
  const d = tab ? fcDefaults(fc, tab) : fcDefaults(fc);
  const own = tab ? fc.bySize?.[tab] || {} : {};
  const set = (p: Partial<FcDefaultValues>) => void saveFc((f) => {
    if (!tab) return { ...f, defaults: { ...fcDefaults(f), ...p } };
    // modèle de taille : on ne garde que ce qui diffère du modèle commun
    const common = fcDefaults({ ...f, bySize: undefined }, tab);
    const next: Record<string, unknown> = { ...(f.bySize?.[tab] || {}), ...p };
    for (const k of Object.keys(p)) if (JSON.stringify(next[k]) === JSON.stringify(common[k as keyof FcDefaultValues])) delete next[k];
    return { ...f, bySize: { ...f.bySize, [tab]: next } };
  });
  const resetSize = () => void saveFc((f) => { const b = { ...f.bySize }; if (tab) delete b[tab]; return { ...f, bySize: b }; });
  const mark = (k: keyof FcDefaultValues) => (tab && k in own ? ' ●' : '');
  // QR glissé dans l'aperçu : position locale pendant le geste, enregistrée au lâcher
  const [dragQr, setDragQr] = useState<FcDefaultValues['qr']>();
  const qrNow = dragQr || d.qr;
  const sample: FcLabel = {
    ...newFcLabel('contenu', 'exemple'), ...d, qr: qrNow, title: 'L13', titleBrand: 'Lenovo', client: 'Festival (exemple)', location: 'Scène B', qrCode: 'F-I-0001',
    lines: [{ qty: 1, name: 'Lenovo L13', brand: 'Lenovo' }, { qty: 1, name: 'Alim USB C 65 W', brand: 'Lenovo' }, { qty: 1, name: 'Dock USB C', brand: 'Lenovo' }, { qty: 1, name: 'Câble HDMI 2 m' }],
  };
  return (
    <div className="card">
      <h2>Nouvelles étiquettes</h2>
      <p className="muted" style={{ marginTop: 0 }}>Réglages repris par chaque nouvelle étiquette ; chacune reste modifiable dans la file d'impression. Chaque taille peut avoir son propre modèle.</p>
      <div className="fc-size-tabs" role="tablist" aria-label="Modèle">
        <button role="tab" aria-selected={!tab} className={!tab ? 'chip on' : 'chip'} onClick={() => setTab('')}>Commun</button>
        {FC_SIZES.map((x) => (
          <button key={x.id} role="tab" aria-selected={tab === x.id} className={tab === x.id ? 'chip on' : 'chip'} onClick={() => setTab(x.id)}>
            {x.w}×{x.h}{fcHasSizeTemplate(fc, x.id) ? ' ●' : ''}
          </button>
        ))}
      </div>
      {tab && (
        <p className="muted small" style={{ margin: '4px 0 8px' }}>
          {fcHasSizeTemplate(fc, tab)
            ? <>Modèle propre au {tab.replace('x', ' × ')} mm (● = différent du modèle commun). <button className="ghost small" onClick={resetSize}>Revenir au modèle commun</button></>
            : <>Le {tab.replace('x', ' × ')} mm suit le modèle commun : un réglage changé ici ne vaudra que pour cette taille.</>}
        </p>
      )}
      <div className="fc-defaults">
        <div className="fc-def-prev"><FcPreview label={sample} ctx={ctx} max={420}
          onQrDrag={qrNow?.on ? (x, y) => setDragQr(fcQrClamp({ ...qrNow, x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10 }, d.size)) : undefined}
          onQrDrop={() => { if (dragQr) set({ qr: dragQr }); setTimeout(() => setDragQr(undefined), 400); }} />
          {qrNow?.on && <small className="muted">Fais glisser le QR code pour le placer.</small>}</div>
        <div className="form">
          {!tab && (
            <Field label="Taille par défaut">
              <select value={d.size} onChange={(e) => { const size = e.target.value as FcSize; set({ size, ...(d.qr ? { qr: fcDefaults({ ...fc, bySize: undefined }, size).qr } : {}) }); }}>
                {FC_SIZES.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
              </select>
            </Field>
          )}
          <Field label={'Mon logo' + mark('logoId')}>
            <select value={d.logoId || ''} onChange={(e) => set({ logoId: e.target.value || undefined })}>
              <option value="">{ctx.logos[0] ? `${ctx.logos[0].name} (par défaut)` : ctx.companyLogo ? 'Logo de la société' : 'Nom de la société'}</option>
              {ctx.logos.slice(1).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
              <option value="none">Aucun logo</option>
            </select>
          </Field>
          <Field label={'Bande des logos de marques' + mark('brandRow')}>
            <select value={d.brandRow} onChange={(e) => set({ brandRow: e.target.value as FcLabel['brandRow'] })}>
              <option value="auto">Auto : si plusieurs marques</option><option value="on">Toujours</option><option value="off">Jamais</option>
            </select>
          </Field>
          <Field label={'Filigrane' + mark('watermark')}>
            <select value={d.watermark} onChange={(e) => set({ watermark: e.target.value as FcWatermark })}>
              <option value="none">Aucun</option><option value="logo">Mon logo</option><option value="marque">Logo de la marque du contenu</option>
            </select>
          </Field>
          {d.watermark !== 'none' && (
            <Field label={`Intensité du filigrane (${Math.round(d.wmOpacity * 100)} %)`}>
              <input type="range" min={3} max={40} value={Math.round(d.wmOpacity * 100)} onChange={(e) => set({ wmOpacity: Number(e.target.value) / 100 })} aria-label="Intensité du filigrane" />
            </Field>
          )}
          <div className="fc-colors">
            <label>Cadre{mark('color')} <input type="color" value={d.color} onChange={(e) => set({ color: e.target.value })} /></label>
            <label>Titre{mark('accent')} <input type="color" value={d.accent} onChange={(e) => set({ accent: e.target.value })} /></label>
            <label>Fond{mark('bg')} <input type="color" value={d.bg} onChange={(e) => set({ bg: e.target.value })} /></label>
            <button className="ghost small" onClick={() => set({ color: '#000000', accent: '#000000', bg: '#ffffff' })}>Noir et blanc</button>
          </div>
          <label className="check-row"><input type="checkbox" checked={d.checks} onChange={(e) => set({ checks: e.target.checked })} /> Cases OUT / IN{mark('checks')}</label>
          <label className="check-row"><input type="checkbox" checked={d.footer !== ''} onChange={(e) => set({ footer: e.target.checked ? undefined : '' })} /> Pied de page{mark('footer')}</label>
          <label className="check-row"><input type="checkbox" checked={!!d.qr?.on} onChange={(e) => set({ qr: e.target.checked ? fcQrAt(tab || d.size, 'bas-droite') : undefined })} /> QR code de l'article ou du kit (en bas à droite, déplaçable sur chaque étiquette){mark('qr')}</label>
          {d.qr?.on && (
            <Field label={`Taille du QR (${Math.round(d.qr.size)} mm)`}>
              <input type="range" min={10} max={Math.min(60, Math.round(Math.min(...fcDims(d.size)) - 4))} value={Math.round(d.qr.size)} aria-label="Taille du QR code"
                onChange={(e) => set({ qr: fcQrClamp({ ...d.qr!, size: Number(e.target.value) }, d.size) })} />
            </Field>
          )}
        </div>
      </div>
    </div>
  );
}
