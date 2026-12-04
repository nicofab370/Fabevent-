import { useState } from 'react';
import { Link } from 'react-router-dom';
import { db, nextNumber } from '../db';
import { fetchPlan, stockLots } from '../lots';
import type { Equipment, SerialUnit, Transfer } from '../types';
import { fmtDate, isVirtualKit, patch, save, toLocalInput } from '../utils';
import { Icon } from './Icon';
import { Modal } from './ui';

/**
 * Regrouper chez moi : le matériel à prendre dans un autre dépôt est ramené au dépôt principal
 * à l'avance. Jusqu'à la fin du projet, il compte comme étant chez moi (liste de sortie), puis il
 * repart à sa place (transfert temporaire lié au projet, sans rien à saisir au retour).
 */
export function RegroupModal({ projectId, label, lines, end, equipment, units, depots, transfers, onClose }: {
  projectId: string;
  label: string;
  /** articles et quantités prévus */
  lines: { equipmentId: string; qty: number }[];
  /** retour à sa place : fin du sous-projet */
  end: string;
  equipment: Equipment[];
  units: SerialUnit[];
  depots: { id: string; name: string }[];
  transfers: Transfer[];
  onClose: () => void;
}) {
  const main = depots[0]?.id || 'main';
  const mine = transfers.filter((t) => t.projectId === projectId && t.status !== 'annule' && t.toDepotId === main);
  const done = (eqId: string, from: string) => mine.filter((t) => t.fromDepotId === from).reduce((a, t) => a + t.lines.filter((l) => l.equipmentId === eqId).reduce((b, l) => b + l.qty, 0), 0);
  const eqMap = new Map(equipment.map((e) => [e.id, e]));
  // ce qui est à prendre ailleurs qu'au dépôt principal, par dépôt, moins ce qui est déjà regroupé
  const rows: { e: Equipment; from: string; qty: number }[] = [];
  const total = new Map<string, number>();
  for (const l of lines) total.set(l.equipmentId, (total.get(l.equipmentId) || 0) + l.qty);
  for (const [eqId, qty] of total) {
    const e = eqMap.get(eqId);
    if (!e || isVirtualKit(e) || e.accessoryOnly) continue;
    const per = new Map<string, number>();
    for (const x of fetchPlan(stockLots(e, units, depots), qty, depots)) if (x.depotId !== main) per.set(x.depotId, (per.get(x.depotId) || 0) + x.qty);
    for (const [from, n] of per) { const left = n - done(eqId, from); if (left > 0) rows.push({ e, from, qty: left }); }
  }
  const [qty, setQty] = useState<Record<string, number>>(() => Object.fromEntries(rows.map((r) => [r.e.id + '|' + r.from, r.qty])));
  const [start, setStart] = useState(toLocalInput(new Date()));
  const [busy, setBusy] = useState(false);
  const depotName = (id: string) => depots.find((d) => d.id === id)?.name || 'Dépôt';
  const count = rows.reduce((a, r) => a + (qty[r.e.id + '|' + r.from] || 0), 0);
  return (
    <Modal title="Regrouper chez moi" onClose={onClose} wide>
      <p className="muted" style={{ marginTop: 0 }}>
        Le matériel à prendre dans un autre dépôt est ramené à {depotName(main)} à l'avance. Jusqu'au {fmtDate(end)} (fin du projet), il compte comme étant à {depotName(main)} ; ensuite, il repart à sa place tout seul.
      </p>
      {mine.length > 0 && (
        <div className="info" style={{ marginBottom: 10 }}>
          Déjà regroupé : {mine.map((t) => (
            <span key={t.id} style={{ marginRight: 10 }}>{t.lines.map((l) => `${l.qty} ${eqMap.get(l.equipmentId)?.name || '?'}`).join(', ')} depuis {depotName(t.fromDepotId)} le {fmtDate(t.start)}{' '}
              <Link to={`/transferts/${t.id}/liste`} onClick={onClose}>liste à scanner</Link>{' '}
              <button type="button" className="ghost small" onClick={() => patch(db.transfers, t.id, { status: 'annule' })} aria-label="Annuler ce regroupement"><Icon name="x" /></button></span>
          ))}
        </div>
      )}
      {!rows.length ? <p>Tout le matériel de cette liste est déjà à {depotName(main)}{mine.length ? ' (ou déjà regroupé)' : ''}.</p> : (
        <>
          <table className="list">
            <thead><tr><th>Article</th><th>Depuis</th><th className="n">À ramener</th></tr></thead>
            <tbody>{rows.map((r) => {
              const k = r.e.id + '|' + r.from;
              return <tr key={k}><td>{r.e.name}</td><td>{depotName(r.from)}</td>
                <td className="n"><input type="number" min={0} max={r.qty} step={1} className="w-qty" value={qty[k] ?? 0} aria-label={`Quantité de ${r.e.name} à ramener`}
                  onChange={(x) => setQty({ ...qty, [k]: Math.max(0, Math.min(r.qty, Math.round(+x.target.value || 0))) })} /> / {r.qty}</td></tr>;
            })}</tbody>
          </table>
          <div className="toolbar" style={{ marginTop: 10 }}>
            <label className="check-row">Ramené le <input type="datetime-local" value={start} onChange={(x) => setStart(x.target.value)} /></label>
            <button disabled={busy || !count || start >= end} onClick={async () => {
              setBusy(true);
              for (const from of [...new Set(rows.map((r) => r.from))]) {
                const ls = rows.filter((r) => r.from === from).map((r) => ({ equipmentId: r.e.id, qty: qty[r.e.id + '|' + r.from] || 0 })).filter((l) => l.qty > 0);
                if (ls.length) await save(db.transfers, { number: await nextNumber('TR'), fromDepotId: from, toDepotId: main, start, end, status: 'planifie', lines: ls, projectId, notes: `Regroupé chez moi pour ${label}` } as Omit<Transfer, 'id' | 'createdAt' | 'updatedAt'>);
              }
              setBusy(false); onClose();
            }}><Icon name="home" />Regrouper {count} pièce{count > 1 ? 's' : ''}</button>
          </div>
          {start >= end && <p className="danger-txt">La date doit être avant la fin du projet.</p>}
        </>
      )}
    </Modal>
  );
}
