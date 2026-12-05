import { useLiveQuery } from 'dexie-react-hooks';
import { useState } from 'react';
import { articleCode, categoryLetter, cleanLetter, depotLetter, leadLetter, nextArticleNumber, nextUnitCode, ownerLetter, suggestCategoryLetter } from '../codegen';
import type { Category, Settings } from '../types';
import { categoryTree } from '../categories';
import { CategoriesModal } from './CategoriesModal';
import { db } from '../db';
import { patch, save } from '../utils';
import { Icon } from './Icon';

/**
 * Codes du matériel (Paramètres › Matériel) : 1re lettre (dépôt ou propriétaire), lettre de chaque
 * catégorie et sous-catégorie, et génération des codes manquants (F-S-0010, unités F-S-0010-03).
 * Les codes déjà attribués ne sont jamais modifiés : ils sont sur les étiquettes.
 */
export function CodesPanel({ s, setS }: { s: Settings; setS: (s: Settings) => void }) {
  const cats = useLiveQuery(() => db.categories.orderBy('name').toArray(), []) || [];
  const equipment = useLiveQuery(() => db.equipment.toArray(), []) || [];
  const units = useLiveQuery(() => db.units.toArray(), []) || [];
  const [msg, setMsg] = useState('');
  const [newCat, setNewCat] = useState({ name: '', letter: '', parentId: '' });
  const [organize, setOrganize] = useState(false);
  const tree = categoryTree(cats);
  const missingEq = equipment.filter((e) => !e.code?.trim() && !e.archived && !e.accessoryOnly);
  const missingUnits = units.filter((u) => !u.barcode?.trim());
  const taken = cats.map((c) => c.letter || '');
  const byOwner = s.codeScheme === 'proprietaire';
  const owners = s.owners || [];
  const lead = byOwner ? ownerLetter(s) : depotLetter(s);
  const used = new Map<string, string[]>();
  for (const c of cats) if (c.letter) used.set(c.letter, [...(used.get(c.letter) || []), c.name]);
  const catRow = (c: Category, depth: number) => (
    <label key={c.id} className={'code-cat' + (depth ? ' code-sub' : '')} style={depth ? { ['--d' as string]: depth } : undefined}>
      <span>{c.name}</span>
      <input value={c.letter || ''} maxLength={3} placeholder={depth ? categoryLetter(c, cats) : suggestCategoryLetter(c.name, taken)} aria-label={`Lettre de la catégorie ${c.name}`}
        title={depth ? 'Vide : même lettre que la catégorie au-dessus' : 'Lettre dans les codes'}
        onChange={(e) => patch(db.categories, c.id, { letter: cleanLetter(e.target.value) || undefined })} />
      <code className="muted">{lead}-{c.letter || categoryLetter(c, cats)}-0001</code>
      {c.letter && (used.get(c.letter)?.length || 0) > 1 && <small className="avail ko">aussi : {used.get(c.letter)!.filter((n) => n !== c.name).join(', ')}</small>}
    </label>
  );
  return (
    <>
      <p className="muted" style={{ marginTop: 0 }}>
        Chaque nouvel article reçoit un code <strong>{byOwner ? 'propriétaire' : 'dépôt'}-catégorie-numéro</strong>, ex. <code>{lead}-L-0010</code> (L lumière, S son, V vidéo…
        ; K pour un kit). Le numéro est unique et jamais réutilisé. Une unité à numéro de série reçoit le code de son article suivi de son rang :
        <code> {lead}-L-0010-03</code>. Les codes déjà attribués ne changent jamais (ils sont sur les étiquettes) : ces réglages valent pour les nouveaux codes.
      </p>
      <div className="field">
        <span>1re lettre du code</span>
        <div className="seg" role="group" aria-label="1re lettre du code">
          <button type="button" className={!byOwner ? 'on' : ''} aria-pressed={!byOwner} onClick={() => setS({ ...s, codeScheme: undefined })}>Dépôt</button>
          <button type="button" className={byOwner ? 'on' : ''} aria-pressed={byOwner} onClick={() => setS({ ...s, codeScheme: 'proprietaire' })}>Propriétaire</button>
        </div>
      </div>
      {byOwner && (
        <div className="code-owners">
          <label className="code-cat"><span><strong>Moi</strong> ({s.company.name || 'ma société'})</span>
            <input value={s.codeLetter ?? 'F'} maxLength={3} aria-label="Ma lettre" onChange={(e) => setS({ ...s, codeLetter: cleanLetter(e.target.value) || undefined })} />
            <code className="muted">{ownerLetter(s)}-L-0001</code>
          </label>
          {owners.map((o, i) => (
            <label key={o.id} className="code-cat"><span>{o.name}</span>
              <input value={o.letter || ''} maxLength={3} placeholder={ownerLetter(s, o.id)} aria-label={`Lettre du propriétaire ${o.name}`}
                onChange={(e) => setS({ ...s, owners: owners.map((x, j) => (j === i ? { ...x, letter: cleanLetter(e.target.value) || undefined } : x)) })} />
              <code className="muted">{ownerLetter(s, o.id)}-L-0001</code>
              {owners.some((x) => x.id !== o.id && ownerLetter(s, x.id) === ownerLetter(s, o.id)) || ownerLetter(s, o.id) === ownerLetter(s) ? <small className="avail ko">lettre déjà prise</small> : null}
            </label>
          ))}
          {!owners.length && <p className="muted" style={{ margin: 0 }}>Ajoute tes propriétaires (onglet Société › Propriétaires du matériel) pour leur donner une lettre.</p>}
          <small className="muted">Le propriétaire d'un article est celui de tout son stock ; s'il est partagé, c'est toi. Une unité suivie par n° de série prend la lettre de son propriétaire.</small>
        </div>
      )}
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', margin: '14px 0 6px' }}>
        <h3 style={{ margin: 0 }}>Lettres des catégories</h3>
        <button type="button" className="secondary small" onClick={() => setOrganize(true)}><Icon name="list" />Organiser les catégories (ordre, sous-catégories, déplacer)</button>
      </div>
      <div className="code-cats">
        {tree.map(({ cat, depth }) => catRow(cat, depth))}
      </div>
      {organize && <CategoriesModal onClose={() => setOrganize(false)} onOwners={(owners) => setS({ ...s, owners })} />}
      <div className="toolbar" style={{ marginTop: 8, flexWrap: 'wrap' }}>
        <input placeholder="Nouvelle catégorie" aria-label="Nom de la nouvelle catégorie" value={newCat.name} onChange={(e) => setNewCat({ ...newCat, name: e.target.value })} style={{ maxWidth: 200 }} />
        <select aria-label="Catégorie au-dessus" value={newCat.parentId} onChange={(e) => setNewCat({ ...newCat, parentId: e.target.value })} style={{ width: 'auto' }}>
          <option value="">Catégorie principale</option>
          {tree.map(({ cat, label }) => <option key={cat.id} value={cat.id}>sous-catégorie de {label}</option>)}
        </select>
        <input placeholder={newCat.name ? suggestCategoryLetter(newCat.name, taken) : 'Lettre'} aria-label="Lettre de la nouvelle catégorie" maxLength={3} value={newCat.letter} onChange={(e) => setNewCat({ ...newCat, letter: cleanLetter(e.target.value) })} style={{ width: 70 }} />
        <button type="button" className="secondary small" disabled={!newCat.name.trim()} onClick={async () => {
          await save(db.categories, { name: newCat.name.trim(), parentId: newCat.parentId || undefined, letter: newCat.letter || (newCat.parentId ? undefined : suggestCategoryLetter(newCat.name, taken)) });
          setNewCat({ name: '', letter: '', parentId: '' });
        }}>+ Ajouter</button>
      </div>
      <button type="button" className="secondary small" style={{ marginTop: 10 }} disabled={!missingEq.length && !missingUnits.length} onClick={async () => {
        if (!confirm(`Donner un code à ${missingEq.length} article(s) et ${missingUnits.length} unité(s) qui n'en ont pas ? Les codes existants ne changent pas.`)) return;
        const all = await db.equipment.toArray();
        let n = nextArticleNumber(all);
        // lettres proposées enregistrées pour les catégories qui n'en ont pas
        for (const c of cats) if (!c.letter && !c.parentId) await patch(db.categories, c.id, { letter: suggestCategoryLetter(c.name, taken) });
        const fresh = await db.categories.toArray();
        for (const e of missingEq.sort((a, b) => a.name.localeCompare(b.name))) {
          const cat = e.isKit ? 'K' : categoryLetter(fresh.find((c) => c.id === e.categoryId), fresh);
          await patch(db.equipment, e.id, { code: articleCode(leadLetter(s, e), cat, n++) });
        }
        const eqs = await db.equipment.toArray();
        const allUnits = await db.units.toArray();
        for (const u of missingUnits) {
          const e = eqs.find((x) => x.id === u.equipmentId);
          if (!e) continue;
          const code = nextUnitCode(e, allUnits.filter((x) => x.equipmentId === e.id), byOwner ? ownerLetter(s, u.ownerId) : undefined);
          await patch(db.units, u.id, { barcode: code });
          const i = allUnits.findIndex((x) => x.id === u.id);
          allUnits[i] = { ...allUnits[i], barcode: code };
        }
        setMsg(`${missingEq.length} article(s) et ${missingUnits.length} unité(s) codés.`);
      }}>Générer les codes manquants ({missingEq.length} article(s), {missingUnits.length} unité(s))</button>
      {msg && <span className="avail ok" style={{ marginLeft: 8 }}>{msg}</span>}
      {byOwner && <p className="muted" style={{ fontSize: 12 }}>Pense à « Enregistrer » en bas de page pour garder le choix « Propriétaire » et les lettres des propriétaires avant de générer des codes.</p>}
    </>
  );
}
