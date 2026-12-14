import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Empty, NumInput, PageHead, useSettings } from '../components/ui';
import { db, getSettings } from '../db';
import { uid } from '../utils';
import { resizeImage } from '../image';
import { fetchBrandLogo, logoFromBlob, searchBrandLogos, type LogoCandidate } from '../brandLogos';
import type { Equipment } from '../types';
import { FcLabelEditor, FcPagePreview, FcPreview, FcStyles } from '../components/FcLabelEditor';
import {
  FC_KINDS, FC_SIZES, brandKey, fcBrands, fcCtx, fcLabelFrom, fcLinesFrom, fcPrintHtml, newFcLabel, packFc,
  type FcKind, type FcLabel, type FcSettings,
} from '../flightLabels';

async function saveFc(fn: (f: FcSettings) => FcSettings) {
  const s = await getSettings();
  await db.settings.put({ ...s, fcLabels: fn(s.fcLabels || {}) });
}
const setQueue = (fn: (q: FcLabel[]) => FcLabel[]) => saveFc((f) => ({ ...f, queue: fn(f.queue || []) }));

/** marques déjà cherchées pendant cette session (pas de nouvelle recherche à chaque enregistrement) */
const tried = new Set<string>();

/**
 * Cherche sur Wikimedia le logo des marques qui n'en ont pas et garde le premier trouvé
 * (assombri s'il est trop clair pour le papier). Silencieux hors ligne.
 */
async function autoFetchLogos(brands: string[], force = false) {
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
      if (!c) { missed.push(b); continue; }
      const { src } = await fetchBrandLogo(c);
      await saveFc((f) => ({ ...f, brandLogos: { ...f.brandLogos, [k]: f.brandLogos?.[k] || src } }));
      found.push(b);
    } catch (e) { missed.push(b); error = (e as Error).message; }
  }
  return { found, missed, error };
}

/** Étiquettes de flight case : file d'impression mémorisée, regroupée sur des pages A4 avec traits de coupe. */
export default function FlightLabels() {
  const settings = useSettings();
  const ctx = fcCtx(settings);
  const fc = settings.fcLabels || {};
  const queue = useMemo(() => fc.queue || [], [fc.queue]);
  const equipment = useLiveQuery(() => db.equipment.toArray(), []);
  const [editing, setEditing] = useState<{ l: FcLabel; isNew: boolean } | null>(null);
  const [q, setQ] = useState('');
  const [printed, setPrinted] = useState<string[]>([]);
  const [params, setParams] = useSearchParams();

  const brands = useMemo(() => {
    const m = new Map<string, string>();
    for (const e of equipment || []) if (e.brand?.trim()) m.set(brandKey(e.brand), e.brand.trim());
    return [...m.values()].sort((a, b) => a.localeCompare(b, 'fr'));
  }, [equipment]);

  /** nouvelle étiquette avec les réglages de la dernière de la file (taille, logo, couleurs, client…) */
  const base = (kind: FcKind): FcLabel => {
    const last = queue[queue.length - 1];
    const n = newFcLabel(kind, uid());
    if (!last) return n;
    const { size, logoId, color, accent, bg, client, checks, footer } = last;
    return { ...n, size, logoId, color, accent, bg, client, checks, footer };
  };
  const fromEquipment = (e: Equipment) => fcLabelFrom(e, equipment || [], base('contenu'));

  // arrivée depuis la fiche d'un article : ?ajouter=<id>
  const handled = useRef(false);
  useEffect(() => {
    const id = params.get('ajouter');
    if (!id || !equipment || handled.current) return;
    handled.current = true;
    const e = equipment.find((x) => x.id === id);
    if (e) setEditing({ l: fromEquipment(e), isNew: true });
    params.delete('ajouter'); setParams(params, { replace: true });
  }, [params, equipment]); // eslint-disable-line react-hooks/exhaustive-deps

  const results = useMemo(() => {
    const s = q.trim().toLowerCase();
    if (!s) return [];
    return (equipment || []).filter((e) => !e.archived && [e.name, e.code, e.brand].join(' ').toLowerCase().includes(s))
      .sort((a, b) => Number(!!b.isKit) - Number(!!a.isKit) || a.name.localeCompare(b.name, 'fr')).slice(0, 8);
  }, [q, equipment]);

  const pages = useMemo(() => packFc(queue), [queue]);
  const active = queue.filter((l) => !l.off);
  const count = active.reduce((a, l) => a + Math.max(1, l.copies || 1), 0);

  const saveLabel = async (l: FcLabel) => {
    await setQueue((list) => (list.some((x) => x.id === l.id) ? list.map((x) => (x.id === l.id ? l : x)) : [...list, l]));
    setEditing(null);
    // logos des marques du contenu : cherchés automatiquement s'ils manquent
    if (l.kind === 'contenu') void autoFetchLogos([l.titleBrand || '', ...fcBrands(l)].filter((b) => b.trim() && !ctx.brandLogos[brandKey(b)]));
  };
  const reload = (l: FcLabel) => {
    const e = equipment?.find((x) => x.id === l.equipmentId);
    if (!e) { alert('L\'article d\'origine n\'existe plus.'); return undefined; }
    const lines = fcLinesFrom(e, equipment || []);
    const b = fcBrands({ lines });
    return { ...l, lines, titleBrand: b.length === 1 ? b[0] : l.titleBrand };
  };

  const print = () => {
    if (!count) return;
    const w = window.open('', '_blank');
    if (!w) { alert('Autorise les fenêtres pop-up pour imprimer.'); return; }
    w.document.write(fcPrintHtml(pages, ctx));
    w.document.close();
    setTimeout(() => w.print(), 400);
    setPrinted(active.map((l) => l.id));
  };

  return (
    <>
      <FcStyles />
      <PageHead title="Étiquettes flight case" subtitle="Papier A4 ordinaire : les étiquettes sont regroupées sur les pages, avec des traits de coupe.">
        <Link className="btn secondary" to="/etiquettes">Étiquettes QR</Link>
        <button disabled={!count} onClick={print}>Imprimer {count || ''} étiquette{count > 1 ? 's' : ''}{pages.length ? ` · ${pages.length} page${pages.length > 1 ? 's' : ''} A4` : ''}</button>
      </PageHead>

      {printed.length > 0 && (
        <div className="info fc-printed">
          <span>Impression lancée. Imprime à 100 % (taille réelle, sans « ajuster à la page »).</span>
          <span className="toolbar" style={{ marginBottom: 0 }}>
            <button className="small" onClick={async () => { const ids = new Set(printed); await setQueue((l) => l.filter((x) => !ids.has(x.id))); setPrinted([]); }}>Retirer les imprimées de la file</button>
            <button className="ghost small" onClick={() => setPrinted([])}>Les garder</button>
          </span>
        </div>
      )}

      <div className="card">
        <h2>Ajouter à la file</h2>
        <input placeholder="Chercher un flight case ou un article…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Chercher un article" />
        {results.length > 0 && (
          <ul className="fc-results">
            {results.map((e) => (
              <li key={e.id}><button className="ghost" onClick={() => { setQ(''); setEditing({ l: fromEquipment(e), isNew: true }); }}>
                <strong>{e.name}</strong> {e.isKit && <span className="badge">flight / kit</span>} <span className="muted">{e.code || ''}</span>
              </button></li>
            ))}
          </ul>
        )}
        <div className="toolbar" style={{ marginTop: 8, marginBottom: 0 }}>
          <button className="secondary small" onClick={() => setEditing({ l: base('contenu'), isNew: true })}>+ À remplir ici</button>
          <button className="secondary small" onClick={() => setEditing({ l: base('vierge'), isNew: true })}>+ Vierge, à la main</button>
          <button className="secondary small" onClick={() => setEditing({ l: base('standard'), isNew: true })}>+ Standard (grand titre)</button>
        </div>
      </div>

      <div className="card">
        <div className="fc-qhead">
          <h2>File d'impression</h2>
          {queue.length > 0 && <button className="ghost small" onClick={() => { if (confirm('Vider toute la file ?')) void setQueue(() => []); }}>Vider</button>}
        </div>
        <p className="muted" style={{ marginTop: 0 }}>La file est gardée d'un jour à l'autre (et synchronisée) : ajoute au fil des préparations, imprime quand une page est bien remplie.</p>
        {queue.length === 0 ? <Empty>Aucune étiquette dans la file.</Empty> : (
          <div className="fc-queue">
            {queue.map((l) => (
              <div key={l.id} className={'fc-item' + (l.off ? ' off' : '')}>
                <div className="fc-item-prev" onClick={() => setEditing({ l, isNew: false })}><FcPreview label={l} ctx={ctx} max={260} /></div>
                <div className="fc-item-info">
                  <strong>{l.kind === 'vierge' ? 'Vierge' : [l.titleBrand, l.title].filter(Boolean).join(' ') || '(sans titre)'}</strong>
                  <span className="muted">{FC_SIZES.find((s) => s.id === l.size)?.label.split(' (')[0]} · {FC_KINDS[l.kind].split(' (')[0]}</span>
                  <div className="fc-item-tools">
                    <label className="check-row"><input type="checkbox" checked={!l.off} onChange={(e) => void setQueue((list) => list.map((x) => (x.id === l.id ? { ...x, off: !e.target.checked || undefined } : x)))} /> à imprimer</label>
                    <label className="check-row">× <NumInput className="w-qty" step="1" min={1} value={l.copies} onChange={(n) => void setQueue((list) => list.map((x) => (x.id === l.id ? { ...x, copies: Math.max(1, Math.min(50, Math.round(n) || 1)) } : x)))} aria-label="Exemplaires" /></label>
                  </div>
                  <div className="toolbar" style={{ marginBottom: 0 }}>
                    <button className="secondary small" onClick={() => setEditing({ l, isNew: false })}>Modifier</button>
                    <button className="ghost small" onClick={() => void setQueue((list) => { const i = list.findIndex((x) => x.id === l.id); const c = [...list]; c.splice(i + 1, 0, { ...l, id: uid() }); return c; })}>Dupliquer</button>
                    <button className="ghost small" onClick={() => void setQueue((list) => list.filter((x) => x.id !== l.id))}>Retirer</button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {pages.length > 0 && (
        <div className="card">
          <h2>Aperçu des pages A4</h2>
          <p className="muted" style={{ marginTop: 0 }}>{count} étiquette{count > 1 ? 's' : ''} sur {pages.length} page{pages.length > 1 ? 's' : ''}{count > pages.length ? ` au lieu de ${count}` : ''}. Les grandes étiquettes sont tournées au besoin ; le 290 × 190 est légèrement réduit pour tenir sur la feuille.</p>
          <div className="fc-pages">{pages.map((p, i) => <FcPagePreview key={i} placed={p} ctx={ctx} max={240} />)}</div>
        </div>
      )}

      <LogosAndBrands fc={fc} brands={brands} queue={queue} />

      {editing && (
        <FcLabelEditor initial={editing.l} ctx={ctx} brands={brands} onClose={() => setEditing(null)} onSave={(l) => void saveLabel(l)}
          onReload={reload}
          onDelete={editing.isNew ? undefined : async () => { await setQueue((list) => list.filter((x) => x.id !== editing.l.id)); setEditing(null); }} />
      )}
    </>
  );
}

/** Variantes de mon logo, logos des marques du contenu, pied de page et intitulés. */
function LogosAndBrands({ fc, brands, queue }: { fc: FcSettings; brands: string[]; queue: FcLabel[] }) {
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
    <details className="card fc-logos">
      <summary><h2 style={{ display: 'inline' }}>Mes logos et marques</h2></summary>
      <h3>Variantes de mon logo</h3>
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

      <h3>Logos des marques du contenu</h3>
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
                ? <div className="fc-cands">{cands.list.map((c) => <button key={c.url} className="fc-cand" title={c.title} aria-label={`Choisir ${c.title}`} onClick={() => void pick(name, c)}><img src={c.thumb} alt={c.title} loading="lazy" /></button>)}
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

      <h3>Textes</h3>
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
    </details>
  );
}
