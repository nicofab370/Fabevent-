import { useLiveQuery } from 'dexie-react-hooks';
import { useState } from 'react';
import { db } from '../db';
import { readFileRows } from '../importList';
import { matchLines, parseSupplierQuote, type ParsedQuote } from '../supplierQuote';
import type { Contact, Subrental } from '../types';
import { money, save, uid } from '../utils';
import { Icon } from './Icon';
import { Modal, NumInput, useSettings } from './ui';

interface Row { on: boolean; qty: number; name: string; cost: number; ref?: string; target: number }

/**
 * Importer le devis du fournisseur dans une sous-location : fichier lu sur l'appareil (PDF, Word, Excel,
 * CSV, texte), aperçu modifiable, puis fournisseur, période, coûts et lignes appliqués d'un coup.
 */
export function SupplierQuoteImport({ sr, onClose }: { sr: Subrental; onClose: () => void }) {
  const settings = useSettings();
  const contacts = useLiveQuery(() => db.contacts.orderBy('company').toArray(), []) || [];
  const project = useLiveQuery(() => db.projects.get(sr.projectId), [sr.projectId]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [q, setQ] = useState<ParsedQuote | null>(null);
  const [rows, setRows] = useState<Row[]>([]);
  const [supplierId, setSupplierId] = useState('');
  const [newSupplier, setNewSupplier] = useState('');
  const [dates, setDates] = useState({ on: false, start: '', end: '' });
  const [attach, setAttach] = useState(true);

  const read = async (f: File) => {
    setBusy(true); setErr(''); setFile(f);
    try {
      const client = project?.clientId ? contacts.find((c) => c.id === project.clientId)?.company : '';
      const r = parseSupplierQuote(await readFileRows(f), contacts, { exclude: [settings.company.name, client || ''] });
      if (!r.lines.length) throw new Error('Aucune ligne de matériel reconnue dans ce fichier. Un PDF scanné (image) ne peut pas être lu : demande au fournisseur son devis en PDF « texte », en Excel ou en CSV.');
      const match = matchLines(r.lines, sr.lines);
      setQ(r);
      setRows(r.lines.map((l, i) => ({ on: true, qty: l.qty, name: l.name, cost: l.cost, ref: l.ref, target: match[i] })));
      setSupplierId(r.supplierId || sr.supplierId || (r.supplierGuess ? 'nouveau' : ''));
      setNewSupplier(r.supplierGuess || '');
      setDates({ on: !!(r.start && r.end), start: r.start || sr.start, end: r.end || sr.end });
    } catch (e) {
      setErr((e as Error).message || 'Fichier illisible.');
      setQ(null);
    } finally { setBusy(false); }
  };

  const chosen = rows.filter((r) => r.on);
  const sum = chosen.reduce((a, r) => a + r.cost, 0);
  const set = (i: number, p: Partial<Row>) => setRows(rows.map((r, j) => (j === i ? { ...r, ...p } : r)));
  const taken = (j: number, i: number) => rows.some((r, k) => k !== i && r.on && r.target === j);

  const apply = async () => {
    let sid = supplierId === 'nouveau' ? '' : supplierId;
    if (supplierId === 'nouveau' && newSupplier.trim()) sid = (await save(db.contacts, { type: 'fournisseur', company: newSupplier.trim() } as Omit<Contact, 'id' | 'createdAt' | 'updatedAt'>)).id;
    const lines = sr.lines.map((l) => ({ ...l }));
    for (const r of chosen) {
      const name = r.ref && !r.name.includes(r.ref) ? `${r.name} (${r.ref})` : r.name;
      if (r.target >= 0 && lines[r.target]) lines[r.target] = { ...lines[r.target], qty: r.qty, cost: r.cost };
      else lines.push({ name, qty: r.qty, cost: r.cost });
    }
    const ref = q?.reference ? `Devis fournisseur n° ${q.reference}` : `Devis fournisseur : ${file?.name}`;
    const notes = sr.notes?.includes(ref) ? sr.notes : [sr.notes, ref].filter(Boolean).join('\n');
    await save(db.subrentals, { ...sr, lines, notes, ...(sid ? { supplierId: sid } : {}), ...(dates.on && dates.start && dates.end ? { start: dates.start, end: dates.end } : {}) });
    if (attach && file) await db.files.put({ id: uid(), projectId: sr.projectId, name: file.name, type: file.type, size: file.size, blob: file, createdAt: new Date().toISOString() });
    onClose();
  };

  return (
    <Modal title="Importer le devis du fournisseur" onClose={onClose} wide>
      <p className="muted" style={{ marginTop: 0 }}>
        PDF, Word, Excel, CSV ou texte. FabEvent lit le fichier sur cet appareil et propose le fournisseur, la période et les lignes : vérifie et corrige avant d'appliquer.
      </p>
      <label className="btn secondary">
        <Icon name="upload" />{file ? 'Choisir un autre fichier' : 'Choisir le devis…'}
        <input type="file" hidden accept=".pdf,.docx,.xlsx,.csv,.txt,.html,.htm" aria-label="Devis du fournisseur" onChange={(e) => { const f = e.target.files?.[0]; if (f) void read(f); e.target.value = ''; }} />
      </label>
      {busy && <p className="muted">Lecture du fichier…</p>}
      {err && <p className="avail ko">{err}</p>}
      {q && !busy && (
        <div className="sq-import">
          <div className="form" style={{ marginTop: 12 }}>
            <label className="field"><span>Fournisseur</span>
              <select value={supplierId} onChange={(e) => setSupplierId(e.target.value)} aria-label="Fournisseur">
                <option value="">— ne pas changer —</option>
                {newSupplier && <option value="nouveau">+ Nouveau contact : {newSupplier}</option>}
                {contacts.map((c) => <option key={c.id} value={c.id}>{c.company}</option>)}
              </select>
              {supplierId === 'nouveau' && <input value={newSupplier} onChange={(e) => setNewSupplier(e.target.value)} aria-label="Nom du nouveau fournisseur" style={{ marginTop: 6 }} />}
              {!q.supplierId && <small className="muted">Fournisseur non reconnu dans tes contacts.</small>}
            </label>
            <div className="field"><span>Période</span>
              <label className="check-row"><input type="checkbox" checked={dates.on} onChange={(e) => setDates({ ...dates, on: e.target.checked })} />
                {q.start ? 'Reprendre la période du devis' : 'Changer la période (pas trouvée dans le devis)'}</label>
              {dates.on && <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                <input type="datetime-local" value={dates.start} onChange={(e) => setDates({ ...dates, start: e.target.value })} aria-label="Début" />
                <input type="datetime-local" value={dates.end} onChange={(e) => setDates({ ...dates, end: e.target.value })} aria-label="Fin" />
              </div>}
            </div>
          </div>
          {q.reference && <p style={{ margin: '8px 0' }}>Devis n° <strong>{q.reference}</strong></p>}
          <table className="list">
            <thead><tr><th /><th>Qté</th><th>Désignation (devis du fournisseur)</th><th>Coût total HT</th><th>Dans la sous-location</th></tr></thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={i} className={r.on ? '' : 'muted'}>
                  <td><input type="checkbox" checked={r.on} onChange={(e) => set(i, { on: e.target.checked })} aria-label={`Importer ${r.name}`} /></td>
                  <td><NumInput className="w-qty" step="1" min={0} value={r.qty} onChange={(n) => set(i, { qty: n })} /></td>
                  <td><input value={r.name} onChange={(e) => set(i, { name: e.target.value })} aria-label="Désignation" />{r.ref && <small className="muted">réf. {r.ref}</small>}</td>
                  <td><NumInput className="w-price" value={r.cost} onChange={(n) => set(i, { cost: n })} /></td>
                  <td>
                    <select value={r.target} onChange={(e) => set(i, { target: +e.target.value })} aria-label={`Ligne de la sous-location pour ${r.name}`}>
                      <option value={-1}>+ nouvelle ligne</option>
                      {sr.lines.map((l, j) => <option key={j} value={j} disabled={taken(j, i)}>remplace : {l.qty} × {l.name}</option>)}
                    </select>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p>
            <strong>Total importé : {money(sum)} HT</strong>
            {q.totalHt != null && Math.abs(q.totalHt - sum) > 0.05 && <span className="avail ko" style={{ marginLeft: 8 }}>le devis annonce {money(q.totalHt)} HT : vérifie les lignes (remise, frais…)</span>}
            {q.totalHt != null && Math.abs(q.totalHt - sum) <= 0.05 && <span className="avail ok" style={{ marginLeft: 8 }}><Icon name="check" />identique au total du devis</span>}
          </p>
          <label className="check-row"><input type="checkbox" checked={attach} onChange={(e) => setAttach(e.target.checked)} /> Joindre le devis aux fichiers du projet</label>
          <div className="form-actions">
            <button className="secondary" onClick={onClose}>Annuler</button>
            <button disabled={!chosen.length} onClick={() => void apply()}>Appliquer à la sous-location</button>
          </div>
        </div>
      )}
    </Modal>
  );
}
