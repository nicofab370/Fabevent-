import { useLiveQuery } from 'dexie-react-hooks';
import { useState } from 'react';
import { descendants, inCategory, mainCategories } from '../categories';
import { applyOwnerCategories, planOwnerCategories, type OwnerChoice } from '../categoryOwners';
import { db } from '../db';
import type { EquipmentOwner } from '../types';
import { Modal, useSettings } from './ui';

const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

/**
 * « MiiL › Lumière › Spot », « Fabri › Son › Console » : ces catégories principales deviennent des
 * propriétaires (ou « mon matériel »), et leurs sous-catégories sont réunies par nom (Lumière › Spot).
 */
export function OwnerCategories({ onClose, onOwners }: { onClose: () => void; onOwners?: (owners: EquipmentOwner[]) => void }) {
  const settings = useSettings();
  const cats = useLiveQuery(() => db.categories.toArray(), []) || [];
  const equipment = useLiveQuery(() => db.equipment.toArray(), []) || [];
  const owners = settings.owners || [];
  const tops = mainCategories(cats);
  /** proposition : une catégorie qui porte le nom d'un propriétaire ou de ma société */
  const guess = (name: string): OwnerChoice => {
    const o = owners.find((x) => norm(x.name) === norm(name));
    if (o) return o.id;
    const me = norm(settings.company.name || '');
    return me && (me === norm(name) || me.split(/\s+/).includes(norm(name))) ? 'moi' : '';
  };
  const [choice, setChoice] = useState<Record<string, OwnerChoice>>({});
  const pick = (id: string, name: string) => choice[id] ?? guess(name);
  const [merge, setMerge] = useState(true);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState('');

  const chosen = Object.fromEntries(tops.map((c) => [c.id, pick(c.id, c.name)]).filter(([, v]) => v));
  const count = (id: string) => equipment.filter((e) => inCategory(cats, e.categoryId, id, true)).length;
  const plan = merge && Object.keys(chosen).length ? planOwnerCategories(cats, Object.keys(chosen)) : null;
  const merged = plan ? plan.removed.filter((id) => !(id in chosen)).length : 0;
  const label = (v: OwnerChoice, name: string) => (v === 'moi' ? 'mon matériel' : v === 'nouveau' ? `nouveau propriétaire « ${name} »` : `matériel de ${owners.find((o) => o.id === v)?.name}`);

  const apply = async () => {
    const lines = tops.filter((c) => chosen[c.id]).map((c) => `• ${c.name} (${count(c.id)} article(s)) → ${label(chosen[c.id], c.name)}`);
    if (!confirm(['Appliquer ?', ...lines, merge ? `Les catégories « ${tops.filter((c) => chosen[c.id]).map((c) => c.name).join(' », « ')} » sont retirées et leurs sous-catégories réunies par nom (${merged} fusionnée(s)).` : 'Les catégories ne changent pas.'].join('\n'))) return;
    setBusy(true);
    try {
      const r = await applyOwnerCategories(chosen, merge);
      onOwners?.(r.owners);
      setDone(`${r.articles} article(s) mis à jour (${r.pieces} pièce(s) changent de propriétaire).`);
      setChoice({});
    } finally { setBusy(false); }
  };

  return (
    <Modal title="Catégories qui sont des propriétaires" onClose={onClose}>
      <p className="muted" style={{ marginTop: 0 }}>
        Si tes catégories principales disent à qui est le matériel (ex. « MiiL › Lumière › Spot » et « Fabri › Son › Console »), fais-en des propriétaires :
        le matériel de chacune passe à ce propriétaire (ou à toi), et le filtre « Mon matériel / Matériel de … » marche partout (listes, choix du matériel, étiquettes, codes).
      </p>
      <div className="owner-cats">
        {tops.map((c) => {
          const v = pick(c.id, c.name);
          return (
            <label key={c.id} className="owner-cat">
              <span><strong>{c.name}</strong> <span className="muted">{count(c.id)} article(s) · {descendants(cats, c.id).length} sous-catégorie(s)</span></span>
              <select value={v} onChange={(e) => setChoice({ ...choice, [c.id]: e.target.value })} aria-label={`Propriétaire pour ${c.name}`}>
                <option value="">Catégorie normale</option>
                <option value="moi">Mon matériel</option>
                {owners.map((o) => <option key={o.id} value={o.id}>Matériel de {o.name}</option>)}
                {!owners.some((o) => norm(o.name) === norm(c.name)) && <option value="nouveau">Nouveau propriétaire « {c.name} »</option>}
              </select>
            </label>
          );
        })}
      </div>
      <label className="check-row" style={{ marginTop: 10 }}>
        <input type="checkbox" checked={merge} onChange={(e) => setMerge(e.target.checked)} />
        Retirer ces catégories et réunir leurs sous-catégories par nom (MiiL › Son et Fabri › Son → Son ; Light et light → une seule)
      </label>
      {plan && <p className="muted">{plan.removed.length - merged} catégorie(s) retirée(s), {merged} sous-catégorie(s) fusionnée(s) avec une du même nom, {plan.updates.length} déplacée(s).</p>}
      {done && <div className="flash ok">{done}</div>}
      <div className="form-actions">
        <button type="button" className="secondary" onClick={onClose}>Fermer</button>
        <button type="button" disabled={busy || !Object.keys(chosen).length} onClick={() => void apply()}>Appliquer</button>
      </div>
    </Modal>
  );
}
