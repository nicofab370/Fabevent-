import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Empty, NumInput, PageHead, useSettings } from '../components/ui';
import { db } from '../db';
import { save, uid } from '../utils';
import { qrLinkFor } from '../publicCard';
import { autoFetchLogos, saveFc } from '../components/FcSettingsPanel';
import type { Equipment } from '../types';
import { FcLabelEditor, FcPagePreview, FcPreview, FcStyles } from '../components/FcLabelEditor';
import {
  FC_KINDS, FC_SIZES, brandKey, fcBrands, fcCtx, fcCode, fcLabelFrom, fcLinesFrom, fcPrintHtml, fcResize, newFcLabelWith, packFc,
  type FcKind, type FcLabel,
} from '../flightLabels';

const setQueue = (fn: (q: FcLabel[]) => FcLabel[]) => saveFc((f) => ({ ...f, queue: fn(f.queue || []) }));

/** Étiquettes de flight case : file d'impression mémorisée, regroupée sur des pages A4 avec traits de coupe. */
export default function FlightLabels() {
  const settings = useSettings();
  const ctx = fcCtx(settings, qrLinkFor(settings));
  const fc = settings.fcLabels || {};
  const queue = useMemo(() => fc.queue || [], [fc.queue]);
  const equipment = useLiveQuery(() => db.equipment.toArray(), []);
  const allUnits = useLiveQuery(() => db.units.toArray(), []) || [];
  /** unités numérotées en service d'un article, dans l'ordre des numéros */
  const unitsOf = (id?: string) => (id ? allUnits.filter((u) => u.equipmentId === id && u.status === 'ok')
    .sort((a, b) => (a.number || 1e9) - (b.number || 1e9) || a.serial.localeCompare(b.serial, 'fr', { numeric: true }))
    .map((u) => ({ id: u.id, number: u.number, code: u.barcode || u.serial })) : []);
  const [editing, setEditing] = useState<{ l: FcLabel; isNew: boolean } | null>(null);
  const [q, setQ] = useState('');
  const [printed, setPrinted] = useState<string[]>([]);
  const [params, setParams] = useSearchParams();

  const brands = useMemo(() => {
    const m = new Map<string, string>();
    for (const e of equipment || []) if (e.brand?.trim()) m.set(brandKey(e.brand), e.brand.trim());
    return [...m.values()].sort((a, b) => a.localeCompare(b, 'fr'));
  }, [equipment]);

  /** nouvelle étiquette avec les réglages par défaut (Modèles de documents → Étiquettes flight case) */
  const base = (kind: FcKind): FcLabel => newFcLabelWith(fc, kind, uid());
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
    return { ...l, lines, qrCode: l.unitId ? l.qrCode : fcCode(e), titleBrand: b.length === 1 ? b[0] : l.titleBrand };
  };

  const print = () => {
    if (!count) return;
    const w = window.open('', '_blank');
    if (!w) { alert('Autorise les fenêtres pop-up pour imprimer.'); return; }
    w.document.write(fcPrintHtml(pages, ctx));
    w.document.close();
    setTimeout(() => w.print(), 400);
    setPrinted(active.map((l) => l.id));
    // un article sans code-barres reçoit le code imprimé dans son QR (sinon le scan ne le retrouverait pas)
    void (async () => {
      for (const l of active) {
        if (!l.qr?.on || !l.equipmentId || !l.qrCode) continue;
        if (l.unitId) {
          const u = await db.units.get(l.unitId);
          if (u && !u.barcode && u.serial === l.qrCode) await save(db.units, { ...u, barcode: l.qrCode });
          continue;
        }
        const e = await db.equipment.get(l.equipmentId);
        if (e && !e.barcode && fcCode(e) === l.qrCode) await save(db.equipment, { ...e, barcode: l.qrCode });
      }
    })();
  };
  const kits = useMemo(() => (equipment || []).filter((e) => e.isKit && !e.archived).sort((a, b) => a.name.localeCompare(b.name, 'fr')), [equipment]);
  const [allKits, setAllKits] = useState(false);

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
        {!q.trim() && kits.length > 0 && (
          <div className="fc-kits">
            <span className="muted small">Kits et flights :</span>
            {(allKits ? kits : kits.slice(0, 8)).map((e) => (
              <button key={e.id} className="chip" onClick={() => setEditing({ l: fromEquipment(e), isNew: true })}>{e.name}</button>
            ))}
            {kits.length > 8 && <button className="ghost small" onClick={() => setAllKits(!allKits)}>{allKits ? 'Moins' : `Tous (${kits.length})`}</button>}
          </div>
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

      <p className="muted">Réglages des nouvelles étiquettes, variantes de ton logo, logos des marques, textes et marge : <Link to="/modeles?onglet=flight">Modèles de documents → Étiquettes flight case</Link>.</p>

      {editing && (
        <FcLabelEditor initial={editing.l} ctx={ctx} brands={brands} onClose={() => setEditing(null)} onSave={(l) => void saveLabel(l)}
          units={unitsOf(editing.l.equipmentId)}
          resize={(l, size) => fcResize(fc, l, size)}
          onSaveAll={editing.isNew ? async (list) => { await setQueue((q) => [...q, ...list]); setEditing(null); } : undefined}
          onReload={reload}
          onDelete={editing.isNew ? undefined : async () => { await setQueue((list) => list.filter((x) => x.id !== editing.l.id)); setEditing(null); }} />
      )}
    </>
  );
}
