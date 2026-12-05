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
  const move = async (c: Category, dir: -1 | 1) => {
    await db.transaction('rw', db.categories, async () => { for (const [id, order] of moveCategory(cats, c.id, dir)) await patch(db.categories, id, { order }); });
  };
  const ordered = cats.some((c) => c.order != null);
  /** une ligne est masquée si une catégorie au-dessus est repliée */
  const hidden = (c: Category) => { let p = c.parentId; const seen = new Set<string>(); while (p && !seen.has(p)) { if (closed.has(p)) return true; seen.add(p); p = cats.find((x) => x.id === p)?.parentId; } return false; };

  return (
    <Modal title="Catégories du matériel" onClose={onClose} wide>
      <p className="muted" style={{ marginTop: 0 }}>
        Autant de niveaux que tu veux : Son › Micro › Sans fil… « + » ajoute une sous-catégorie à n'importe quel niveau (sous-sous-catégorie…), « Dans » la déplace,
        les flèches ↑ ↓ changent l'ordre (repris dans les listes, les filtres et les documents).
        Filtrer sur une catégorie montre aussi le matériel de toutes ses sous-catégories. La lettre sert dans les codes des articles
        (F-S-0010) ; une sous-catégorie sans lettre prend celle de la catégorie au-dessus.
      </p>
      <button type="button" className="secondary small" style={{ marginBottom: 8 }} onClick={() => setAsOwners(true)}>
        Mes catégories principales sont des propriétaires (ex. MiiL › Lumière, Fabri › Son)…
      </button>
      {asOwners && <OwnerCategories onClose={() => setAsOwners(false)} onOwners={onOwners} />}
      <div className="cat-tree">
        {tree.filter(({ cat }) => !hidden(cat)).map(({ cat: c, depth, label }) => {
          const kids = subCategories(cats, c.id).length;
          const isClosed = closed.has(c.id);
          const no = new Set([c.id, ...descendants(cats, c.id).map((x) => x.id)]);
          const sib = siblings(cats, c);
          const pos = sib.findIndex((x) => x.id === c.id);
          return (
            <div key={c.id}>
              <div className="cat-row" style={{ paddingLeft: depth * 22 }} data-path={label}>
                <button type="button" className="ghost small cat-fold" disabled={!kids} aria-label={isClosed ? `Déplier ${label}` : `Replier ${label}`}
                  onClick={() => setClosed((s) => { const n = new Set(s); if (n.has(c.id)) n.delete(c.id); else n.add(c.id); return n; })}>
                  {kids ? <Icon name={isClosed ? 'chevron-right' : 'chevron-down'} /> : <span className="muted">·</span>}
                </button>
                <span className="cat-order">
                  <button type="button" className="ghost small" disabled={pos <= 0} aria-label={`Monter ${label}`} title="Monter" onClick={() => move(c, -1)}><Icon name="arrow-up" /></button>
                  <button type="button" className="ghost small" disabled={pos < 0 || pos >= sib.length - 1} aria-label={`Descendre ${label}`} title="Descendre" onClick={() => move(c, 1)}><Icon name="arrow-down" /></button>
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
