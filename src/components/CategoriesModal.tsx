import { useLiveQuery } from 'dexie-react-hooks';
import { useState } from 'react';
import { categoryTree, descendants, inCategory, mainCategories, moveCategory, siblings, subCategories } from '../categories';
import { categoryLetter, cleanLetter, suggestCategoryLetter } from '../codegen';
import { db } from '../db';
import type { Category, EquipmentOwner } from '../types';
import { OwnerCategories } from './OwnerCategories';
import { patch, save } from '../utils';
import { Icon } from './Icon';
import { Modal } from './ui';

/**
 * Catégories du matériel en arbre, sans limite de niveaux (Son › Micro › Sans fil…) : créer à n'importe quel niveau,
 * renommer, déplacer, supprimer. Supprimer une catégorie ne supprime pas son matériel : il passe dans la catégorie
 * au-dessus (ou sans catégorie), et ses sous-catégories remontent d'un niveau.
 */
export function CategoriesModal({ onClose, onOwners }: { onClose: () => void; /** brouillon de Paramètres ouvert : propriétaires créés */ onOwners?: (owners: EquipmentOwner[]) => void }) {
  const [asOwners, setAsOwners] = useState(false);
  const cats = useLiveQuery(() => db.categories.toArray(), []) || [];
  const equipment = useLiveQuery(() => db.equipment.toArray(), []) || [];
  const [newMain, setNewMain] = useState('');
  const [adding, setAdding] = useState<string | null>(null);
  const [newSub, setNewSub] = useState('');
  const [closed, setClosed] = useState<Set<string>>(new Set());
  /** catégories cochées, à déplacer ou fusionner ensemble */
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [dragId, setDragId] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  /** articles de la catégorie, sous-catégories comprises */
  const count = (id: string) => equipment.filter((e) => inCategory(cats, e.categoryId, id, true) && !e.archived).length;
  const direct = (id: string) => equipment.filter((e) => e.categoryId === id).length;
  const taken = cats.map((c) => c.letter || '');
  const tree = categoryTree(cats);

  const rename = (c: Category, name: string) => { if (name.trim() && name.trim() !== c.name) patch(db.categories, c.id, { name: name.trim() }); };
  const remove = async (c: Category) => {
    const n = direct(c.id);
    const subs = subCategories(cats, c.id);
    const parent = c.parentId ? cats.find((x) => x.id === c.parentId) : undefined;
    const msg = [`Supprimer la catégorie « ${c.name} » ?`,
      n ? `${n} article(s) passeront ${parent ? `dans « ${parent.name} »` : 'sans catégorie'}.` : '',
      subs.length ? `Ses ${subs.length} sous-catégorie(s) passeront ${parent ? `dans « ${parent.name} »` : 'en catégories principales'}.` : ''].filter(Boolean).join('\n');
    if (!confirm(msg)) return;
    await db.transaction('rw', db.categories, db.equipment, async () => {
      for (const e of equipment.filter((x) => x.categoryId === c.id)) await patch(db.equipment, e.id, { categoryId: parent?.id });
      for (const s of subs) await patch(db.categories, s.id, { parentId: parent?.id, letter: s.letter || (parent ? undefined : c.letter) });
      await db.categories.delete(c.id);
    });
  };
  const addSub = async (parent: Category) => {
    const name = newSub.trim();
    if (!name) return;
    await save(db.categories, { name, parentId: parent.id });
    setNewSub(''); setAdding(null);
    setClosed((s) => { const n = new Set(s); n.delete(parent.id); return n; });
  };
  /** monter / descendre parmi ses voisines */
  const reorder = async (c: Category, dir: -1 | 1) => {
    await db.transaction('rw', db.categories, async () => { for (const [id, order] of moveCategory(cats, c.id, dir)) await patch(db.categories, id, { order }); });
  };
  const ordered = cats.some((c) => c.order != null);
  /** déplacer des catégories dans `to` (sans catégorie = principale) ; jamais dans elle-même ni dans une de ses sous-catégories */
  const canMove = (id: string, to?: string) => !to || (to !== id && !descendants(cats, id).some((x) => x.id === to));
  const move = async (ids: string[], to?: string) => {
    const ok = ids.filter((id) => canMove(id, to) && (cats.find((c) => c.id === id)?.parentId || undefined) !== to);
    await db.transaction('rw', db.categories, async () => { for (const id of ok) await patch(db.categories, id, { parentId: to, order: undefined }); });
    if (to) setClosed((s) => { const n = new Set(s); n.delete(to); return n; });
    return ok.length;
  };
  /** fusionner les catégories cochées dans `to` : leur matériel et leurs sous-catégories y passent, elles disparaissent */
  const merge = async (ids: string[], to: string) => {
    const target = cats.find((c) => c.id === to);
    const src = ids.filter((id) => id !== to && canMove(id, to));
    if (!target || !src.length) return;
    const n = equipment.filter((e) => e.categoryId && src.includes(e.categoryId)).length;
    if (!confirm(`Fusionner ${src.map((id) => `« ${cats.find((c) => c.id === id)?.name} »`).join(', ')} dans « ${target.name} » ?
${n} article(s) et leurs sous-catégories passeront dans « ${target.name} ».`)) return;
    await db.transaction('rw', db.categories, db.equipment, async () => {
      for (const e of equipment.filter((x) => x.categoryId && src.includes(x.categoryId))) await patch(db.equipment, e.id, { categoryId: to });
      for (const c of cats.filter((x) => x.parentId && src.includes(x.parentId) && !src.includes(x.id))) await patch(db.categories, c.id, { parentId: to });
      for (const id of src) await db.categories.delete(id);
    });
    setSel(new Set());
  };
  const [bulkTo, setBulkTo] = useState('');
  const selIds = [...sel].filter((id) => cats.some((c) => c.id === id));
  /** une ligne est masquée si une catégorie au-dessus est repliée */
  const hidden = (c: Category) => { let p = c.parentId; const seen = new Set<string>(); while (p && !seen.has(p)) { if (closed.has(p)) return true; seen.add(p); p = cats.find((x) => x.id === p)?.parentId; } return false; };

  return (
    <Modal title="Catégories du matériel" onClose={onClose} wide>
      <p className="muted" style={{ marginTop: 0 }}>
        Autant de niveaux que tu veux : Son › Micro › Sans fil… « + » ajoute une sous-catégorie à n'importe quel niveau, « Dans » la déplace.
        Pour remanier : glisse une catégorie (par sa poignée) sur une autre pour la ranger dessous, ou sur « Catégories principales » ;
        ou coche-en plusieurs et déplace-les d'un coup. « Fusionner » réunit deux catégories en double.
        Les flèches ↑ ↓ changent l'ordre (repris dans les listes, les filtres et les documents).
        Filtrer sur une catégorie montre aussi le matériel de toutes ses sous-catégories. La lettre sert dans les codes des articles
        (F-S-0010) ; une sous-catégorie sans lettre prend celle de la catégorie au-dessus.
      </p>
      <button type="button" className="secondary small" style={{ marginBottom: 8 }} onClick={() => setAsOwners(true)}>
        Mes catégories principales sont des propriétaires (ex. MiiL › Lumière, Fabri › Son)…
      </button>
      {asOwners && <OwnerCategories onClose={() => setAsOwners(false)} onOwners={onOwners} />}
      {selIds.length > 0 && (
        <div className="cat-bulk" role="group" aria-label="Catégories cochées">
          <strong>{selIds.length} cochée(s)</strong>
          <select value={bulkTo} onChange={(e) => setBulkTo(e.target.value)} aria-label="Déplacer les catégories cochées dans">
            <option value="">Dans : (catégorie principale)</option>
            {tree.filter((x) => selIds.every((id) => canMove(id, x.cat.id))).map((x) => <option key={x.cat.id} value={x.cat.id}>Dans : {x.label}</option>)}
          </select>
          <button type="button" className="small" onClick={async () => { await move(selIds, bulkTo || undefined); setSel(new Set()); }}>Déplacer</button>
          <button type="button" className="secondary small" disabled={!bulkTo} title={bulkTo ? '' : 'Choisis d\'abord la catégorie qui reste'} onClick={() => merge(selIds, bulkTo)}>Fusionner dedans</button>
          <button type="button" className="ghost small" onClick={() => setSel(new Set())}>Annuler</button>
        </div>
      )}
      <div className={'cat-drop-root' + (over === '' ? ' over' : '') + (dragId ? ' active' : '')}
        onDragOver={(e) => { e.preventDefault(); setOver(''); }} onDragLeave={() => setOver(null)}
        onDrop={async (e) => { e.preventDefault(); if (dragId) await move([dragId], undefined); setDragId(null); setOver(null); }}>
        {dragId ? 'Déposer ici : en faire une catégorie principale' : 'Glisse une catégorie par sa poignée pour la ranger ailleurs'}
      </div>
      <div className="cat-tree">
        {tree.filter(({ cat }) => !hidden(cat)).map(({ cat: c, depth, label }) => {
          const kids = subCategories(cats, c.id).length;
          const isClosed = closed.has(c.id);
          const no = new Set([c.id, ...descendants(cats, c.id).map((x) => x.id)]);
          const sib = siblings(cats, c);
          const pos = sib.findIndex((x) => x.id === c.id);
          return (
            <div key={c.id}>
              <div className={'cat-row' + (over === c.id ? ' over' : '') + (dragId === c.id ? ' dragging' : '')} style={{ paddingLeft: depth * 22 }} data-path={label}
                onDragOver={(e) => { if (dragId && canMove(dragId, c.id)) { e.preventDefault(); setOver(c.id); } }}
                onDragLeave={() => setOver((o) => (o === c.id ? null : o))}
                onDrop={async (e) => { e.preventDefault(); if (dragId) await move([dragId], c.id); setDragId(null); setOver(null); }}>
                <span className="cat-grip" draggable aria-hidden title="Glisser sur une autre catégorie pour la ranger dessous"
                  onDragStart={(e) => { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', c.id); setDragId(c.id); }}
                  onDragEnd={() => { setDragId(null); setOver(null); }}><Icon name="grip" /></span>
                <input type="checkbox" checked={sel.has(c.id)} aria-label={`Cocher ${label}`}
                  onChange={(e) => setSel((s) => { const n = new Set(s); if (e.target.checked) n.add(c.id); else n.delete(c.id); return n; })} />
                <button type="button" className="ghost small cat-fold" disabled={!kids} aria-label={isClosed ? `Déplier ${label}` : `Replier ${label}`}
                  onClick={() => setClosed((s) => { const n = new Set(s); if (n.has(c.id)) n.delete(c.id); else n.add(c.id); return n; })}>
                  {kids ? <Icon name={isClosed ? 'chevron-right' : 'chevron-down'} /> : <span className="muted">·</span>}
                </button>
                <span className="cat-order">
                  <button type="button" className="ghost small" disabled={pos <= 0} aria-label={`Monter ${label}`} title="Monter" onClick={() => reorder(c, -1)}><Icon name="arrow-up" /></button>
                  <button type="button" className="ghost small" disabled={pos < 0 || pos >= sib.length - 1} aria-label={`Descendre ${label}`} title="Descendre" onClick={() => reorder(c, 1)}><Icon name="arrow-down" /></button>
                </span>
                <input className="cat-name" key={c.name} defaultValue={c.name} aria-label={`Nom de la catégorie ${label}`} onBlur={(e) => rename(c, e.target.value)} />
                <input className="cat-letter" value={c.letter || ''} maxLength={3} placeholder={depth ? categoryLetter(c, cats) : suggestCategoryLetter(c.name, taken)} title="Lettre dans les codes"
                  aria-label={`Lettre de la catégorie ${label}`} onChange={(e) => patch(db.categories, c.id, { letter: cleanLetter(e.target.value) || undefined })} />
                <select className="cat-move" value={c.parentId || ''} aria-label={`Catégorie au-dessus de ${label}`} title="Déplacer dans une autre catégorie"
                  onChange={(e) => patch(db.categories, c.id, { parentId: e.target.value || undefined, order: undefined })}>
                  <option value="">Dans : (catégorie principale)</option>
                  {tree.filter((x) => !no.has(x.cat.id)).map((x) => <option key={x.cat.id} value={x.cat.id}>Dans : {x.label}</option>)}
                </select>
                <span className="muted cat-count">{count(c.id) ? `${count(c.id)} article(s)` : ''}</span>
                <button type="button" className="secondary small" aria-label={`Nouvelle sous-catégorie de ${label}`} title="Ajouter une sous-catégorie"
                  onClick={() => { setAdding(adding === c.id ? null : c.id); setNewSub(''); }}>+</button>
                <button type="button" className="ghost small" aria-label={`Supprimer la catégorie ${label}`} onClick={() => remove(c)}>Supprimer</button>
              </div>
              {adding === c.id && (
                <div className="cat-row" style={{ paddingLeft: (depth + 1) * 22 }}>
                  <span className="muted">+</span>
                  <input className="cat-name" autoFocus placeholder={`Nouvelle sous-catégorie de ${c.name}`} value={newSub} aria-label={`Nom de la nouvelle sous-catégorie de ${label}`}
                    onChange={(e) => setNewSub(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addSub(c); } if (e.key === 'Escape') setAdding(null); }} />
                  <button type="button" className="small" disabled={!newSub.trim()} onClick={() => addSub(c)}>Ajouter</button>
                </div>
              )}
            </div>
          );
        })}
      </div>
      {!mainCategories(cats).length && <p className="muted">Aucune catégorie.</p>}
      {ordered && <button type="button" className="ghost small" style={{ marginTop: 6 }} onClick={async () => {
        if (!confirm('Remettre toutes les catégories par ordre alphabétique ?')) return;
        await db.transaction('rw', db.categories, async () => { for (const c of cats.filter((x) => x.order != null)) await patch(db.categories, c.id, { order: undefined }); });
      }}>Remettre par ordre alphabétique</button>}
      <div className="cat-row" style={{ marginTop: 12 }}>
        <input className="cat-name" placeholder="Nouvelle catégorie principale (ex. Son)" value={newMain} onChange={(e) => setNewMain(e.target.value)} aria-label="Nouvelle catégorie"
          onKeyDown={async (e) => { if (e.key === 'Enter' && newMain.trim()) { e.preventDefault(); await save(db.categories, { name: newMain.trim(), letter: suggestCategoryLetter(newMain, taken) }); setNewMain(''); } }} />
        <button type="button" disabled={!newMain.trim()} onClick={async () => {
          await save(db.categories, { name: newMain.trim(), letter: suggestCategoryLetter(newMain, taken) });
          setNewMain('');
        }}>+ Catégorie</button>
      </div>
    </Modal>
  );
}
