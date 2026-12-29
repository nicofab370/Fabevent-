import { useLiveQuery } from 'dexie-react-hooks';
import { confirmProjectBilling } from '../components/BillingCheck';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { db } from '../db';
import { createDocument } from '../documents';
import { loadInvoicingQueue, MOMENT_STATE_LABELS } from '../invoicing';
import { fmtDate, money, patch, round2 } from '../utils';
import { loadProjectTotals } from './project/shared';

/** « À facturer » : projets confirmés dont un moment de facturation est arrivé (rouge si en retard). */
export function ToInvoice() {
  const nav = useNavigate();
  const [showAll, setShowAll] = useState(false);
  const [busy, setBusy] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  // requête « vivante » : recalculée dès qu'un projet, une ligne ou un document change
  const queue = useLiveQuery(async () => loadInvoicingQueue(await loadProjectTotals()), []) || [];
  const pending = queue.filter((q) => !q.project.externalInvoiced && q.next && q.total > 0 && (showAll || q.next.state === 'a_facturer' || q.next.state === 'en_retard'))
    .sort((a, b) => (a.next!.due || '9').localeCompare(b.next!.due || '9'));
  const external = queue.filter((q) => q.project.externalInvoiced);
  const sel = pending.filter((q) => picked.has(q.project.id));
  const toggle = (id: string) => setPicked((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const today = new Date().toISOString().slice(0, 10);
  const past = pending.filter((q) => (q.project.end || q.project.start || '').slice(0, 10) < today);
  // projets déjà facturés ailleurs (ex. dans Rentman avant l'import) : plus rappelés, sans créer de facture ici
  const markInvoiced = async () => {
    if (!sel.length || !confirm(`Marquer ${sel.length} projet${sel.length > 1 ? 's' : ''} comme déjà facturé${sel.length > 1 ? 's' : ''} (en dehors de FabEvent) ?\nIls ne seront plus proposés ici ; tu peux les remettre plus bas.`)) return;
    await db.transaction('rw', db.projects, async () => { for (const q of sel) await patch(db.projects, q.project.id, { externalInvoiced: true }); });
    setPicked(new Set());
  };

  const bill = async (q: (typeof queue)[number]) => {
    const r = q.next!;
    if (!(await confirmProjectBilling(q.project.id))) return;
    setBusy(true);
    try {
      const doc = r.final ? await createDocument(q.project.id, 'facture') : await createDocument(q.project.id, 'acompte', { amountHT: round2(r.cumulativeHT - q.invoiced), label: r.moment.name });
      nav('/documents/' + doc.id);
    } catch (err) { alert((err as Error).message); } finally { setBusy(false); }
  };

  return (
    <div className="card">
      <h2>À facturer</h2>
      <p className="muted" style={{ marginTop: 0 }}>
        Projets confirmés dont un moment de facturation arrive dans les 14 jours ou est dépassé (en rouge). Les moments se règlent dans Paramètres,
        par type de projet, par client ou dans l'onglet Finances du projet.
      </p>
      <label className="check-row" style={{ marginBottom: 8 }}><input type="checkbox" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} /> Afficher aussi les échéances à venir</label>
      {pending.length > 0 && (
        <div className="toolbar" style={{ flexWrap: 'wrap', gap: 6, marginBottom: 8 }}>
          {past.length > 0 && <button className="secondary small" onClick={() => setPicked(new Set(past.map((q) => q.project.id)))}>Sélectionner les projets passés ({past.length})</button>}
          <button className="secondary small" onClick={() => setPicked(sel.length === pending.length ? new Set() : new Set(pending.map((q) => q.project.id)))}>{sel.length === pending.length ? 'Tout désélectionner' : `Tout sélectionner (${pending.length})`}</button>
          <button className="small" disabled={!sel.length} title="Déjà facturés dans un autre logiciel (ex. Rentman) : ne plus les proposer ici" onClick={markInvoiced}>Marquer facturés ({sel.length})</button>
        </div>
      )}
      {pending.length === 0 ? <p className="muted">Rien à facturer pour l'instant.</p> : (
        <div className="table-wrap">
          <table className="list">
            <thead><tr><th aria-label="Sélection" /><th>Échéance</th><th>Projet</th><th>Client</th><th>Moment</th><th className="n">À facturer HT</th><th className="n">Déjà facturé</th><th /></tr></thead>
            <tbody>
              {pending.map((q) => {
                const r = q.next!;
                return (
                  <tr key={q.project.id} style={r.state === 'en_retard' ? { color: 'var(--danger)' } : undefined}>
                    <td><input type="checkbox" aria-label={`Sélectionner ${q.project.number}`} checked={picked.has(q.project.id)} onChange={() => toggle(q.project.id)} /></td>
                    <td>{r.due ? fmtDate(r.due) : '—'} <span className="muted">{MOMENT_STATE_LABELS[r.state]}</span></td>
                    <td className="click" onClick={() => nav(`/projets/${q.project.id}?onglet=finances`)}><strong>{q.project.number}</strong> {q.project.name}</td>
                    <td>{q.client?.company || '—'}</td>
                    <td>{r.moment.name}</td>
                    <td className="n">{money(round2(r.cumulativeHT - q.invoiced))}</td>
                    <td className="n">{money(q.invoiced)} / {money(q.total)}</td>
                    <td className="nowrap">
                      <button className="small" disabled={busy} onClick={() => bill(q)}>{r.final ? 'Facture finale' : 'Facturer'}</button>{' '}
                      <button className="secondary small" title="Déjà facturé dans un autre logiciel" onClick={() => patch(db.projects, q.project.id, { externalInvoiced: true })}>Facturé en externe</button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {external.length > 0 && (
        <details style={{ marginTop: 10 }}>
          <summary className="muted">Déjà facturés en dehors de FabEvent ({external.length})</summary>
          <table className="list"><tbody>{external.map((q) => (
            <tr key={q.project.id}><td>{q.project.number} {q.project.name}</td><td>{q.client?.company}</td>
              <td><button className="ghost small" onClick={() => patch(db.projects, q.project.id, { externalInvoiced: undefined })}>Remettre dans « À facturer »</button></td></tr>
          ))}</tbody></table>
        </details>
      )}
    </div>
  );
}
