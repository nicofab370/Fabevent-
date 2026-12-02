import { useEffect, useMemo, useState } from 'react';
import { currentWorkspace, db } from '../db';
import { fetchRentmanFile, forgetRentmanKey, readRentman, rentmanStatus, saveRentmanKey, type RentmanRead } from '../rentmanApi';
import { importRentman, mergeRentmanFiles, readRentmanFile, RENTMAN_LABELS, type ImportResult, type RentmanFile } from '../rentmanImport';
import { applySelection, PICK_LABELS, PICK_TABLES, RM_GROUPS, rowText, withNeeds, type PickTable, type RmAssign, type RmData, type RmGroup } from '../rentmanSelect';
import { serverOn } from '../serverAuth';
import { useSettings } from './ui';
import { Icon } from './Icon';

/**
 * Importer depuis Rentman, dans les Paramètres : la clé API (gardée sur le serveur), ce qu'on lit,
 * puis un aperçu où l'on coche fiche par fiche ce qu'on importe et où l'on attribue le matériel
 * (propriétaire, dépôt, catégorie) et le type des contacts. Le fichier d'export reste possible.
 */
export function RentmanImportCard() {
  const [read, setRead] = useState<RentmanRead | null>(null);
  const [fileErr, setFileErr] = useState('');
  return (
    <div className="card rentman-import">
      <h2>Importer depuis Rentman</h2>
      <p className="muted" style={{ marginTop: 0 }}>
        Ajoute à cette base ({currentWorkspace()}) ce que tu choisis dans ton Rentman. Rien n'est effacé, rien n'est modifié dans Rentman.
        Avant d'importer, tu vois chaque fiche, tu coches ce que tu veux et tu attribues le matériel (propriétaire, dépôt, catégorie).
      </p>
      {!read && (serverOn() ? <RentmanApi onRead={setRead} /> : (
        <p className="info">L'import direct par clé API passe par ton serveur FabEvent (Paramètres › Synchronisation). Sans serveur, utilise un fichier d'export ci-dessous.</p>
      ))}
      {!read && (
        <details style={{ marginTop: 10 }}>
          <summary className="muted">Ou depuis un fichier d'export (.json)</summary>
          <label className="btn secondary" style={{ marginTop: 8, background: 'var(--soft)', color: 'var(--text)', border: '1px solid var(--border)' }}>
            Choisir les fichiers d'export (.json)
            <input type="file" accept="application/json,.json" multiple hidden aria-label="Fichier d'export Rentman" onChange={async (e) => {
              const fs = [...(e.target.files || [])]; e.target.value = '';
              if (!fs.length) return;
              setFileErr('');
              try {
                const list: RentmanFile[] = [];
                for (const f of fs) list.push(readRentmanFile(await f.text()));
                setRead({ file: mergeRentmanFiles(list), pendingFiles: [], skipped: [] });
              } catch (x) { setFileErr((x as Error).message); }
            }} />
          </label>
          {fileErr && <p className="avail ko">{fileErr}</p>}
        </details>
      )}
      {read && <RentmanPreview key={(read.file.data as { files?: unknown[] }).files?.length || 0} read={read} onClose={() => setRead(null)}
        onAddFiles={async (fs) => {
          setFileErr('');
          try { setRead({ ...read, file: mergeRentmanFiles([read.file, ...await Promise.all(fs.map(async (f) => readRentmanFile(await f.text())))]) }); }
          catch (x) { setFileErr((x as Error).message); }
        }} />}
      {read && fileErr && <p className="avail ko">{fileErr}</p>}
    </div>
  );
}

/** clé API (enregistrée sur le serveur) et choix de ce qu'on lit dans Rentman */
function RentmanApi({ onRead }: { onRead: (r: RentmanRead) => void }) {
  const [status, setStatus] = useState<{ configured: boolean; savedAt: string | null } | null>(null);
  const [key, setKey] = useState('');
  const [editing, setEditing] = useState(false);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState('');
  const [groups, setGroups] = useState<Set<RmGroup>>(new Set(['contacts', 'materiel']));
  useEffect(() => { rentmanStatus().then(setStatus).catch((e) => setErr((e as Error).message)); }, []);
  const all = withNeeds([...groups]);
  const run = async (f: () => Promise<void>) => { setErr(''); setBusy(true); try { await f(); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); setProgress(''); } };

  if (!status) return <p className="muted">{err || 'Vérification de la clé Rentman…'}</p>;
  return (
    <div className="rentman-api">
      <h3 style={{ margin: '4px 0' }}>1. Clé API Rentman</h3>
      {status.configured && !editing ? (
        <p style={{ margin: '4px 0' }}>
          <span className="avail ok">Clé enregistrée sur le serveur{status.savedAt ? ` (le ${new Date(status.savedAt).toLocaleDateString('fr-BE')})` : ''}</span>{' '}
          <button className="secondary small" onClick={() => setEditing(true)}>Remplacer</button>{' '}
          <button className="ghost small" onClick={() => run(async () => { if (!confirm('Oublier la clé Rentman enregistrée sur le serveur ?')) return; await forgetRentmanKey(); setStatus({ configured: false, savedAt: null }); })}>Oublier la clé</button>
        </p>
      ) : (
        <form style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }} onSubmit={(e) => { e.preventDefault(); void run(async () => { await saveRentmanKey(key.trim()); setKey(''); setEditing(false); setStatus(await rentmanStatus()); }); }}>
          <input type="password" autoComplete="off" spellCheck={false} value={key} onChange={(e) => setKey(e.target.value)} placeholder="Colle ta clé API Rentman" aria-label="Clé API Rentman" style={{ flex: 1, minWidth: 220 }} />
          <button disabled={busy || !key.trim()}>{busy ? '…' : 'Vérifier et enregistrer'}</button>
          {status.configured && <button type="button" className="secondary" onClick={() => { setEditing(false); setKey(''); }}>Annuler</button>}
          <p className="muted" style={{ flexBasis: '100%', margin: 0 }}>Dans Rentman : Configuration › Extensions › API. La clé est vérifiée auprès de Rentman puis gardée sur ton serveur FabEvent, pour cette base : elle n'est plus jamais affichée ni envoyée aux appareils.</p>
        </form>
      )}
      {status.configured && (
        <>
          <h3 style={{ margin: '12px 0 4px' }}>2. Ce que tu veux lire</h3>
          <div className="rm-groups">
            {(Object.keys(RM_GROUPS) as RmGroup[]).map((g) => {
              const needed = !groups.has(g) && all.includes(g);
              return (
                <label key={g} className="check-row">
                  <input type="checkbox" checked={all.includes(g)} disabled={needed} onChange={(e) => setGroups((x) => { const n = new Set(x); if (e.target.checked) n.add(g); else n.delete(g); return n; })} />
                  {' '}{RM_GROUPS[g].label}{needed && <span className="muted"> (nécessaire aux autres choix)</span>}
                </label>
              );
            })}
          </div>
          <div className="form-actions" style={{ justifyContent: 'flex-start' }}>
            <button disabled={busy || !all.length} onClick={() => run(async () => onRead(await readRentman(all, setProgress)))}><Icon name="search" />{busy ? 'Lecture…' : 'Lire Rentman et voir l\'aperçu'}</button>
          </div>
          {progress && <p className="muted" role="status">{progress}</p>}
          <p className="muted" style={{ margin: 0 }}>Rien n'est importé à cette étape : tu choisis ensuite fiche par fiche.</p>
        </>
      )}
      {err && <p className="avail ko" role="alert">{err}</p>}
    </div>
  );
}

const SHOW = 200;

/** aperçu : cocher ce qu'on importe, attribuer, puis importer */
function RentmanPreview({ read, onClose, onAddFiles }: { read: RentmanRead; onClose: () => void; onAddFiles: (fs: File[]) => void }) {
  const settings = useSettings();
  const data = read.file.data as unknown as RmData;
  const tables = PICK_TABLES.filter((t) => (data[t] || []).length);
  const [tab, setTab] = useState<PickTable>(tables[0] || 'contacts');
  const [picked, setPicked] = useState<Partial<Record<PickTable, Set<string>>>>(() => Object.fromEntries(tables.map((t) => [t, new Set((data[t] || []).map((r) => r.id))])));
  const [assign, setAssign] = useState<RmAssign>({});
  const [q, setQ] = useState('');
  const [state, setState] = useState<'tous' | 'nouveaux' | 'existants'>('tous');
  const [limit, setLimit] = useState(SHOW);
  const [existing, setExisting] = useState<Set<string>>(new Set());
  const [update, setUpdate] = useState(false);
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const [done, setDone] = useState<ImportResult[] | null>(null);
  const [cats, setCats] = useState<{ id: string; name: string }[]>([]);
  const [since, setSince] = useState('');
  // fiches Rentman déjà dans la base (« déjà là » ; un lien vers elles est gardé)
  useEffect(() => {
    void (async () => {
      const ids = new Set<string>();
      for (const t of [...PICK_TABLES.filter((x) => x !== 'files'), 'units'] as const) {
        try { for (const k of await db.table(t).where(':id').startsWith('rm-').primaryKeys()) ids.add(String(k)); } catch { /* table absente */ }
      }
      try { for (const k of await db.files.where(':id').startsWith('rm-').primaryKeys()) ids.add(String(k)); } catch { /* */ }
      setExisting(ids);
      setCats((await db.categories.toArray()).map((c) => ({ id: c.id, name: c.name })));
    })();
  }, []);
  useEffect(() => { setLimit(SHOW); }, [tab, q, state]);

  const depots = useMemo(() => {
    const own = settings.depots?.length ? settings.depots : [{ id: 'main', name: 'Dépôt principal' }];
    const rmDepots = ((data.settings?.[0] as { depots?: { id: string; name: string }[] } | undefined)?.depots || []).filter((d) => !own.some((o) => o.id === d.id || o.name.toLowerCase() === d.name.toLowerCase()));
    return [...own, ...rmDepots.map((d) => ({ ...d, name: `${d.name} (Rentman)` }))];
  }, [settings.depots, data.settings]);
  const mainDepot = depots[0]?.id || 'main';
  const owners = settings.owners || [];
  const allCats = useMemo(() => {
    const m = new Map<string, string>();
    for (const c of cats) m.set(c.id, c.name);
    for (const c of data.categories || []) if (!m.has(c.id)) m.set(c.id, String(c.name));
    return [...m].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name, 'fr'));
  }, [cats, data.categories]);

  const rows = data[tab] || [];
  const set = picked[tab] || new Set<string>();
  const ql = q.trim().toLowerCase();
  const visible = rows.filter((r) => {
    if (state === 'nouveaux' && existing.has(r.id)) return false;
    if (state === 'existants' && !existing.has(r.id)) return false;
    if (!ql) return true;
    const t = rowText(tab, r);
    return (t.name + ' ' + t.detail).toLowerCase().includes(ql);
  });
  const visibleChecked = visible.filter((r) => set.has(r.id));
  const setMany = (list: { id: string }[], on: boolean) => setPicked((p) => { const n = new Set(p[tab] || []); for (const r of list) { if (on) n.add(r.id); else n.delete(r.id); } return { ...p, [tab]: n }; });
  const doAssign = (k: keyof RmAssign, v: string) => setAssign((a) => { const m = { ...(a[k] || {}) }; for (const r of visibleChecked) m[r.id] = v; return { ...a, [k]: m }; });
  const assigned = (id: string) => {
    const out: string[] = [];
    const o = assign.owner?.[id]; if (o !== undefined) out.push(o ? owners.find((x) => x.id === o)?.name || '?' : 'à moi');
    const d = assign.depot?.[id]; if (d) out.push(depots.find((x) => x.id === d)?.name || d);
    const c = assign.category?.[id]; if (c !== undefined) out.push(c ? allCats.find((x) => x.id === c)?.name || '?' : 'sans catégorie');
    const ct = assign.contactType?.[id]; if (ct) out.push(ct);
    return out.join(' · ');
  };

  if (done) return (
    <div className="info">
      <strong>Import terminé.</strong>
      <ul style={{ margin: '4px 0 0' }}>{done.map((r) => <li key={r.table}>{RENTMAN_LABELS[r.table]} : {r.added} ajouté(s){r.updated ? `, ${r.updated} mis à jour` : ''}{r.kept ? `, ${r.kept} déjà là (gardé(s)${r.filled ? `, dont ${r.filled} complété(s) là où c'était vide` : ''})` : ''}</li>)}</ul>
      <button className="secondary small" style={{ marginTop: 8 }} onClick={onClose}>Nouvel import</button>
    </div>
  );

  const total = tables.reduce((a, t) => a + (picked[t]?.size || 0), 0);
  return (
    <div className="rentman-preview">
      <h3 style={{ margin: '4px 0' }}>3. Choisir et attribuer</h3>
      {!!read.skipped.length && <p className="muted">Non accessible avec cette clé : {read.skipped.join(', ')}.</p>}
      {/* fichier d'export en plusieurs paquets : les paquets de fichiers (documents, photos) n'ont pas été choisis */}
      {!!read.file.parts && !(read.file.data as { files?: unknown[] }).files?.length && (
        <p className="avail ko">Les {read.file.parts} paquet(s) de fichiers (« -fichiers-1.json »…) n'ont pas été choisis : les documents et photos ne seront pas importés.{' '}
          <label className="btn secondary small" title="Ajouter les paquets de fichiers de cet export (documents et photos)">
            Ajouter les paquets de fichiers
            <input type="file" accept="application/json,.json" multiple hidden aria-label="Fichier d'export Rentman" onChange={(e) => { const fs = [...(e.target.files || [])]; e.target.value = ''; if (fs.length) onAddFiles(fs); }} />
          </label>
        </p>
      )}
      {!!read.file.report?.warnings?.length && <details><summary className="muted">{read.file.report.warnings.length} remarque(s)</summary><ul className="muted">{read.file.report.warnings.map((w) => <li key={w}>{w}</li>)}</ul></details>}
      <div className="seg rm-tabs" style={{ flexWrap: 'wrap', margin: '8px 0' }}>
        {tables.map((t) => <button key={t} type="button" aria-pressed={t === tab} onClick={() => setTab(t)}>{PICK_LABELS[t]} ({picked[t]?.size || 0}/{(data[t] || []).length})</button>)}
      </div>
      <div className="toolbar" style={{ flexWrap: 'wrap' }}>
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Rechercher" aria-label="Rechercher dans l'aperçu" style={{ flex: 1, minWidth: 160 }} />
        <select value={state} onChange={(e) => setState(e.target.value as typeof state)} aria-label="Nouveaux ou déjà importés">
          <option value="tous">Tous</option><option value="nouveaux">Nouveaux seulement</option><option value="existants">Déjà dans FabEvent</option>
        </select>
        <button type="button" className="secondary small" onClick={() => setMany(visible, true)}>Tout cocher ({visible.length})</button>
        <button type="button" className="secondary small" onClick={() => setMany(visible, false)}>Tout décocher</button>
      </div>
      {tab === 'projects' && (
        <div className="toolbar" style={{ flexWrap: 'wrap' }}>
          <span>Projets qui commencent avant le</span>
          <input type="date" value={since} onChange={(e) => setSince(e.target.value)} aria-label="Date limite des projets" style={{ width: 'auto' }} />
          <button type="button" className="secondary small" disabled={!since} onClick={() => setMany(rows.filter((r) => String(r.start || '') < since), false)}>Les décocher</button>
        </div>
      )}
      {(tab === 'equipment' || tab === 'contacts') && visibleChecked.length > 0 && (
        <div className="toolbar rm-assign" style={{ flexWrap: 'wrap' }}>
          <span><strong>Attribuer</strong> aux {visibleChecked.length} fiche(s) cochée(s) affichée(s) :</span>
          {tab === 'equipment' && <>
            {owners.length > 0 && <select value="" onChange={(e) => e.target.value && doAssign('owner', e.target.value === 'moi' ? '' : e.target.value)} aria-label="Attribuer un propriétaire">
              <option value="">Propriétaire…</option><option value="moi">Moi</option>{owners.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
            </select>}
            {depots.length > 1 && <select value="" onChange={(e) => e.target.value && doAssign('depot', e.target.value)} aria-label="Attribuer un dépôt">
              <option value="">Dépôt…</option>{depots.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </select>}
            <select value="" onChange={(e) => e.target.value && doAssign('category', e.target.value === '-' ? '' : e.target.value)} aria-label="Attribuer une catégorie">
              <option value="">Catégorie…</option><option value="-">— aucune —</option>{allCats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </>}
          {tab === 'contacts' && <select value="" onChange={(e) => e.target.value && doAssign('contactType', e.target.value)} aria-label="Attribuer un type de contact">
            <option value="">Type…</option><option value="client">Client</option><option value="lieu">Lieu</option><option value="fournisseur">Fournisseur</option>
          </select>}
        </div>
      )}
      <table className="list no-sort rm-rows">
        <tbody>
          {visible.slice(0, limit).map((r) => {
            const t = rowText(tab, r);
            const a = assigned(r.id);
            return (
              <tr key={r.id}>
                <td style={{ width: 28 }}><input type="checkbox" checked={set.has(r.id)} aria-label={`Importer ${t.name}`} onChange={(e) => setMany([r], e.target.checked)} /></td>
                <td><strong>{t.name || r.id}</strong>{t.detail && <span className="muted"> · {t.detail}</span>}{a && <div className="rm-assigned">→ {a}</div>}</td>
                <td style={{ textAlign: 'right' }}>{existing.has(r.id) ? <span className="tag small">déjà dans FabEvent</span> : <span className="tag small" style={{ background: '#dcfce7', color: '#166534' }}>nouveau</span>}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {visible.length > limit && <button type="button" className="secondary small" onClick={() => setLimit((l) => l + SHOW)}>Afficher plus ({visible.length - limit} de plus)</button>}
      {!visible.length && <p className="muted">Rien à afficher.</p>}
      <p className="muted" style={{ marginBottom: 4 }}>Ce qui dépend d'une fiche suit son choix : les sous-projets, lignes, postes, coûts, devis et fichiers d'un projet décoché ne sont pas importés ; les unités suivent leur article.</p>

      <h3 style={{ margin: '12px 0 4px' }}>4. Importer</h3>
      <label className="check-row"><input type="checkbox" checked={update} onChange={(e) => setUpdate(e.target.checked)} /> Mettre à jour les fiches déjà importées (sinon elles sont gardées : seuls leurs champs vides sont remplis)</label>
      {err && <p className="avail ko" role="alert">{err}</p>}
      {busy && <p className="muted" role="status">{busy}</p>}
      <div className="form-actions" style={{ justifyContent: 'flex-start' }}>
        <button type="button" disabled={!!busy || !total} onClick={async () => {
          if (!confirm(`Importer les ${total} fiche(s) cochée(s) (et ce qui en dépend) dans la base « ${currentWorkspace()} » ?`)) return;
          setErr('');
          try {
            setBusy('Préparation…');
            const sel = applySelection(data, picked, assign, existing, mainDepot);
            // fichiers lus dans Rentman (import direct) : téléchargés maintenant, seulement ceux cochés
            const urls = new Map(read.pendingFiles.map((f) => [f.id, f.url]));
            const files: Record<string, unknown>[] = [];
            const want = (sel.files || []) as ({ id: string; base64?: string } & Record<string, unknown>)[];
            let i = 0, failed = 0;
            for (const f of want) {
              i++;
              if (f.base64) { files.push(f); continue; }
              const url = urls.get(f.id);
              if (!url) { failed++; continue; }
              setBusy(`Téléchargement des fichiers : ${i} / ${want.length}`);
              const got = await fetchRentmanFile(url);
              if (got) files.push({ ...f, ...got }); else failed++;
            }
            setBusy('Import…');
            const file: RentmanFile = { ...read.file, data: { ...sel, files } as unknown as RentmanFile['data'] };
            const res = await importRentman(file, { update });
            if (failed) setErr(`${failed} fichier(s) n'ont pas pu être téléchargés depuis Rentman.`);
            setDone(res);
          } catch (x) { setErr((x as Error).message); } finally { setBusy(''); }
        }}>{busy ? 'Import en cours…' : `Importer (${total} fiche(s) cochée(s))`}</button>
        <button type="button" className="secondary" onClick={onClose}>Annuler</button>
      </div>
    </div>
  );
}
