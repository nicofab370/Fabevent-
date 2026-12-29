import { useLiveQuery } from 'dexie-react-hooks';
import { confirmProjectBilling } from '../components/BillingCheck';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { db } from '../db';
import { createDocument } from '../documents';
import { billingRecap, rentmanBillingFixes } from '../invoicing';
import { STATUS_LABELS } from '../types';
import { fmtRange, money, patch } from '../utils';
import { loadProjectTotals } from './project/shared';

/**
 * « Ce qui est facturé » : récap par projet — total HT, déjà facturé HT, reste à facturer —
 * avec un drapeau « évènement passé » quand la fin est passée et qu'il reste à facturer.
 */
export function BillingRecap() {
  const nav = useNavigate();
  const [busy, setBusy] = useState(false);
  const [showDone, setShowDone] = useState(false);
  const rows = useLiveQuery(async () => {
    const [projects, docs, contacts, totals] = await Promise.all([db.projects.toArray(), db.docs.toArray(), db.contacts.toArray(), loadProjectTotals()]);
    return billingRecap(projects, docs, totals, contacts);
  }, []) || [];
  const fixes = rentmanBillingFixes(rows);
  const visible = rows.filter((r) => showDone || r.free || r.reste > 0.005 || (r.past && r.reste > 0.005));

  const bill = async (projectId: string) => {
    if (!(await confirmProjectBilling(projectId))) return;
    setBusy(true);
    try { const doc = await createDocument(projectId, 'facture'); nav('/documents/' + doc.id); }
    catch (err) { alert((err as Error).message); } finally { setBusy(false); }
  };

  const stateBadge = (r: (typeof rows)[number]) => {
    if (r.free) return <span className="avail ok">Offert (0 €)</span>;
    if (r.external) return <span className="muted" title="Facturé en dehors de FabEvent (ex. dans Rentman)">Facturé hors FabEvent</span>;
    if (r.reste > 0.005 && r.past) return <span className="avail ko">Évènement passé</span>;
    if (r.reste > 0.005) return <span className="avail warn">Partiellement facturé</span>;
    if (r.total > 0.005 || r.invoiced > 0.005) return <span className="muted">Tout facturé</span>;
    return <span className="muted">—</span>;
  };

  return (
    <>
    {fixes.length > 0 && <RentmanFix fixes={fixes} />}
    <div className="card">
      <h2>Ce qui est facturé par projet</h2>
      <p className="muted" style={{ marginTop: 0 }}>
        Total du projet, montant déjà facturé (factures + acomptes, avoirs déduits) et solde restant.
        En rouge : l'évènement est terminé et le solde n'est pas encore facturé. Les projets offerts apparaissent à 0 €.
      </p>
      <label className="check-row" style={{ marginBottom: 8 }}>
        <input type="checkbox" checked={showDone} onChange={(e) => setShowDone(e.target.checked)} aria-label="Afficher aussi les projets tout facturés" />
        Afficher aussi les projets déjà tout facturés
      </label>
      {visible.length === 0 ? <p className="muted">Rien à signaler pour l’instant.</p> : (
        <div className="table-wrap">
          <table className="list">
            <thead><tr><th>Projet</th><th>Client</th><th>Dates</th><th>Statut</th><th className="n">Total HT</th><th className="n">Facturé HT</th><th className="n">Solde HT</th><th>État</th><th /></tr></thead>
            <tbody>
              {visible.map((r) => (
                <tr key={r.project.id}>
                  <td className="click" onClick={() => nav('/projets/' + r.project.id + '?onglet=finances')}><strong>{r.project.number}</strong> {r.project.name}</td>
                  <td>{r.client?.company || '—'}</td>
                  <td className="muted">{fmtRange(r.project.start, r.project.end)}</td>
                  <td>{STATUS_LABELS[r.project.status]}</td>
                  <td className="n">{money(r.total)}</td>
                  <td className="n">{money(r.invoiced)}</td>
                  <td className="n"><strong>{money(r.reste)}</strong></td>
                  <td>{stateBadge(r)}</td>
                  <td className="nowrap">
                    {r.external && <button className="ghost small" title="Remettre ce projet dans « À facturer »" onClick={() => patch(db.projects, r.project.id, { externalInvoiced: undefined })}>Annuler</button>}
                    {r.reste > 0.005 && !r.free && <button className="small" disabled={busy} onClick={() => bill(r.project.id)}>Facturer le solde</button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
    </>
  );
}

/**
 * Réparation après un import Rentman : les projets déjà facturés dans Rentman mais affichés
 * « non facturé » ou « partiellement facturé » sont marqués « facturés hors FabEvent » (réversible).
 */
function RentmanFix({ fixes }: { fixes: ReturnType<typeof rentmanBillingFixes> }) {
  const [sel, setSel] = useState<Set<string> | null>(null);
  const [open, setOpen] = useState(false);
  const chosen = sel || new Set(fixes.filter((f) => f.suggested).map((f) => f.project.id));
  const toggle = (id: string, on: boolean) => { const n = new Set(chosen); if (on) n.add(id); else n.delete(id); setSel(n); };
  const apply = async () => {
    const ids = fixes.filter((f) => chosen.has(f.project.id)).map((f) => f.project.id);
    if (!ids.length || !confirm(`Marquer ${ids.length} projet(s) Rentman comme facturé(s) ?\nIls ne seront plus proposés « à facturer ». Réversible : bouton « Annuler » dans la liste ci-dessous, ou dans l'onglet Finances du projet.`)) return;
    const now = new Date().toISOString();
    await db.transaction('rw', db.projects, async () => { for (const id of ids) await db.projects.update(id, { externalInvoiced: true, updatedAt: now }); });
    setSel(null);
  };
  const past = fixes.filter((f) => f.suggested).length;
  return (
    <div className="card">
      <h2>Projets importés de Rentman à remettre en ordre</h2>
      <p className="muted" style={{ marginTop: 0 }}>
        {fixes.length} projet(s) venus de Rentman apparaissent « non facturés » ou « partiellement facturés » : le total recalculé dans FabEvent
        ne correspond pas aux factures reprises de Rentman, ou la facture n'a pas été reprise. S'ils ont été facturés dans Rentman, marque-les comme facturés.
        {past ? ` Les ${past} projet(s) déjà terminés sont cochés d'office.` : ''}
      </p>
      <div className="toolbar">
        <button disabled={!chosen.size} onClick={() => void apply()}>Marquer facturés dans Rentman ({chosen.size})</button>
        <button className="secondary small" onClick={() => setOpen(!open)}>{open ? 'Masquer la liste' : 'Voir la liste et choisir'}</button>
      </div>
      {open && (
        <div className="table-wrap">
          <table className="list">
            <thead><tr>
              <th><input type="checkbox" aria-label="Tout cocher" checked={chosen.size === fixes.length} onChange={(e) => setSel(new Set(e.target.checked ? fixes.map((f) => f.project.id) : []))} /></th>
              <th>Projet</th><th>Dates</th><th>Statut</th><th className="n">Total HT</th><th className="n">Facturé HT</th><th className="n">Écart HT</th>
            </tr></thead>
            <tbody>
              {fixes.map((f) => (
                <tr key={f.project.id}>
                  <td><input type="checkbox" aria-label={`Choisir ${f.project.number}`} checked={chosen.has(f.project.id)} onChange={(e) => toggle(f.project.id, e.target.checked)} /></td>
                  <td><strong>{f.project.number}</strong> {f.project.name}{f.client ? <span className="muted"> · {f.client.company}</span> : null}</td>
                  <td className="muted nowrap">{fmtRange(f.project.start, f.project.end)}</td>
                  <td>{STATUS_LABELS[f.project.status]}</td>
                  <td className="n">{money(f.total)}</td>
                  <td className="n">{f.invoiced > 0.005 ? money(f.invoiced) : <span className="muted">aucune facture reprise</span>}</td>
                  <td className="n">{money(f.reste)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
