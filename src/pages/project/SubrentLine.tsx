import { useLiveQuery } from 'dexie-react-hooks';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ContactField } from '../../components/ContactField';
import { Field, Modal, NumInput } from '../../components/ui';
import { db, nextNumber } from '../../db';
import type { EquipmentLine, Subproject, Subrental } from '../../types';
import { SUBRENT_LABELS } from '../../types';
import { blockPeriod, lineBlock, lineDays, lineTotal, money, patch, round2, save } from '../../utils';
import { ContactForm } from '../Contacts';
import type { ProjectData } from './shared';

/** Coût de la sous-location liée à une ligne (sa part dans la sous-location). */
export function linkedCost(l: EquipmentLine, subrentals: Subrental[]): { sr: Subrental; cost: number } | undefined {
  if (!l.subrentalId) return undefined;
  const sr = subrentals.find((s) => s.id === l.subrentalId);
  if (!sr || sr.status === 'annule') return undefined;
  return { sr, cost: sr.lines.filter((x) => x.lineId === l.id).reduce((a, x) => a + x.cost, 0) };
}

/** La ligne du devis a changé (nom, quantité) : sa ligne dans la sous-location suit. */
export async function syncSubrentLine(l: EquipmentLine, changes: Partial<EquipmentLine>) {
  if (!l.subrentalId || (changes.qty === undefined && changes.name === undefined)) return;
  const sr = await db.subrentals.get(l.subrentalId);
  if (!sr) return;
  // quantité changée : le coût suit au prorata (même prix par pièce chez le fournisseur)
  const qtyOf = (x: { qty: number; cost: number }) => (changes.qty !== undefined ? { qty: changes.qty, cost: x.qty > 0 ? round2(x.cost / x.qty * changes.qty) : x.cost } : {});
  await save(db.subrentals, { ...sr, lines: sr.lines.map((x) => (x.lineId === l.id ? { ...x, ...qtyOf(x), ...(changes.name !== undefined ? { name: changes.name } : {}) } : x)) });
}

/**
 * Ligne du devis retirée ou déliée : sa ligne quitte la sous-location. Une sous-location restée vide et encore
 * à l'état de demande est supprimée (rien n'a été commandé).
 */
export async function unlinkSubrentLine(l: EquipmentLine) {
  if (!l.subrentalId) return;
  const sr = await db.subrentals.get(l.subrentalId);
  if (!sr) return;
  const left = sr.lines.filter((x) => x.lineId !== l.id);
  if (!left.length && sr.status === 'demande') await db.subrentals.delete(sr.id);
  else await save(db.subrentals, { ...sr, lines: left });
}

/**
 * Matériel sous-loué chez un confrère (ex. un projecteur 20k chez Audeo) sans être dans le parc :
 * une ligne du devis au prix client, reliée à une sous-location au prix coûtant. Le coût entre dans la marge du projet.
 * Sert aussi à sous-louer une ligne existante (ligne libre) : `line` est alors renseignée.
 */
export function SubrentLineModal({ d, sp, groupId, line, onClose }: { d: ProjectData; sp: Subproject; groupId?: string; line?: EquipmentLine; onClose: () => void }) {
  const contacts = useLiveQuery(() => db.contacts.toArray(), []) || [];
  const current = line ? linkedCost(line, d.subrentals) : undefined;
  const [name, setName] = useState(line?.name || '');
  const [qty, setQty] = useState(line?.qty ?? 1);
  const [price, setPrice] = useState(line?.unitPrice ?? 0);
  const [supplierId, setSupplierId] = useState<string | undefined>(current?.sr.supplierId);
  const [cost, setCost] = useState(current?.cost ?? 0);
  const [newSupplier, setNewSupplier] = useState(false);
  const [busy, setBusy] = useState(false);
  const suppliers = contacts.filter((c) => c.type !== 'lieu');
  // sous-location déjà ouverte chez ce fournisseur pour ce sous-projet : la ligne s'y ajoute
  const open = d.subrentals.find((s) => s.status !== 'annule' && s.supplierId && s.supplierId === supplierId && (s.subprojectId || '') === sp.id && s.id !== current?.sr.id);
  const draft = { qty, unitPrice: price, discount: line?.discount || 0, factor: line?.factor, periodIds: line?.periodIds, groupId: line?.groupId ?? groupId };
  const days = lineDays(draft, sp);
  const client = round2(lineTotal(draft, days, d.settings, false));
  const margin = round2(client - cost);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || busy) return;
    setBusy(true);
    try {
      const l = line
        ? await save(db.lines, { ...line, name: name.trim(), qty, unitPrice: price })
        : await save(db.lines, { projectId: sp.projectId, subprojectId: sp.id, groupId, name: name.trim(), qty, unitPrice: price, discount: d.client?.discounts?.equipment || 0, order: d.lines.filter((x) => x.subprojectId === sp.id).length });
      const entry = { name: name.trim(), qty, cost: round2(cost), lineId: l.id };
      if (current && current.sr.supplierId === supplierId) {
        // même fournisseur : on met à jour sa ligne dans la sous-location existante
        const sr = current.sr;
        const has = sr.lines.some((x) => x.lineId === l.id);
        await save(db.subrentals, { ...sr, lines: has ? sr.lines.map((x) => (x.lineId === l.id ? entry : x)) : [...sr.lines, entry] });
      } else {
        if (current) await unlinkSubrentLine(l);
        let target: Subrental;
        if (open) target = await save(db.subrentals, { ...open, lines: [...open.lines, entry] });
        else {
          const [start, end] = line ? lineBlock(line, sp) : blockPeriod(sp);
          target = await save(db.subrentals, { number: await nextNumber('SL'), projectId: sp.projectId, subprojectId: sp.id, supplierId, status: 'demande', start, end, lines: [entry] });
        }
        await patch(db.lines, l.id, { subrentalId: target.id });
      }
      onClose();
    } finally { setBusy(false); }
  };

  if (newSupplier) return (
    <Modal title="Nouveau fournisseur" onClose={() => setNewSupplier(false)} wide>
      <ContactForm initial={{ type: 'fournisseur', company: '' }} onDone={(c) => { if (c) setSupplierId(c.id); setNewSupplier(false); }} />
    </Modal>
  );

  return (
    <Modal title={line ? `Sous-louer « ${line.name} »` : 'Matériel sous-loué'} onClose={onClose} wide>
      <form className="form" onSubmit={submit}>
        <p className="muted" style={{ marginTop: 0, gridColumn: '1 / -1' }}>
          Pour du matériel que tu n'as pas dans ton parc : la ligne apparaît sur le devis au prix client, et une sous-location
          (bon de commande au fournisseur) est créée au prix coûtant. La différence est ta marge.
        </p>
        <div className="grid2" style={{ gridColumn: '1 / -1' }}>
          <Field label="Désignation sur le devis" full><input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="ex. Projecteur 20 000 lumens" aria-label="Désignation" required /></Field>
          <Field label="Quantité"><NumInput value={qty} min={0} step="1" onChange={setQty} aria-label="Quantité" /></Field>
          <Field label={`Prix client unitaire HT par jour (${days} j : coefficient de durée appliqué)`}><NumInput value={price} onChange={setPrice} aria-label="Prix client" /></Field>
          <Field label="Fournisseur (chez qui tu sous-loues)" full>
            <ContactField contacts={suppliers} value={supplierId} onChange={setSupplierId} label="fournisseur" placeholder="ex. Audeo" onNew={() => setNewSupplier(true)} />
          </Field>
          <Field label="Coût total de la sous-location HT (ce que le fournisseur te facture)"><NumInput value={cost} onChange={setCost} aria-label="Coût de la sous-location" /></Field>
        </div>
        <table className="list subrent-calc" style={{ maxWidth: 420, gridColumn: '1 / -1' }}>
          <tbody>
            <tr><td>Prix client (devis)</td><td className="n">{money(client)}</td></tr>
            <tr><td>Coût de la sous-location</td><td className="n">− {money(cost)}</td></tr>
            <tr><td><strong>Marge</strong></td><td className={'n ' + (margin < 0 ? 'ko' : '')}><strong>{money(margin)}</strong>{client > 0 && <span className="muted"> ({Math.round(margin / client * 100)} %)</span>}</td></tr>
          </tbody>
        </table>
        <p className="muted" style={{ gridColumn: '1 / -1' }}>
          {current && current.sr.supplierId === supplierId
            ? <>Reliée à la sous-location <Link to={'/souslocations/' + current.sr.id}>{current.sr.number}</Link> ({SUBRENT_LABELS[current.sr.status]}).</>
            : open ? <>Ajoutée à la sous-location {open.number} déjà ouverte chez ce fournisseur.</>
            : <>Une nouvelle sous-location sera créée {supplierId ? '' : '(fournisseur à choisir plus tard) '}sur les dates du sous-projet.</>}
        </p>
        <div className="form-actions" style={{ gridColumn: '1 / -1' }}>
          <button type="button" className="secondary" onClick={onClose}>Annuler</button>
          <button type="submit" disabled={!name.trim() || busy}>{line ? 'Enregistrer' : 'Ajouter au devis'}</button>
        </div>
      </form>
    </Modal>
  );
}
