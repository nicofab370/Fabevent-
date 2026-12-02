import { NO_CATEGORY, ancestors, inCategory, mainCategories, subCategories } from '../categories';
import type { Category, Equipment } from '../types';

/**
 * Pastilles de catégorie d'un choix de matériel, sur autant de niveaux que l'arbre :
 * une ligne pour les catégories principales, puis une ligne par niveau sous la catégorie choisie.
 * Les nombres comptent les articles de `items` (sous-catégories comprises) ; une catégorie vide est masquée.
 */
export function CategoryChips({ cats, items, cat, setCat }: { cats: Category[]; items: Pick<Equipment, 'categoryId'>[]; cat: string; setCat: (id: string) => void }) {
  const n = (id: string) => items.filter((e) => inCategory(cats, e.categoryId, id)).length;
  const current = cat && cat !== NO_CATEGORY ? cats.find((c) => c.id === cat) : undefined;
  // chemin choisi : chaque niveau qui a des sous-catégories ouvre une ligne
  const path = current ? [...ancestors(cats, current), current] : [];
  const none = n(NO_CATEGORY);
  const chip = (c: Category, level: number) => {
    const k = n(c.id);
    if (!k) return null;
    const on = !!path[level] && inCategory(cats, path[level].id, c.id, false) && inCategory(cats, c.id, path[level].id, false);
    // recliquer sur la catégorie choisie remonte d'un niveau
    const up = level ? path[level - 1].id : '';
    return <button type="button" key={c.id} className={'chip' + (on ? ' on' : '')} onClick={() => setCat(on && cat === path[level].id ? up : c.id)}>{c.name} ({k})</button>;
  };
  return (
    <>
      <div className="chips">
        <button type="button" className={'chip' + (!cat ? ' on' : '')} onClick={() => setCat('')}>Tout ({items.length})</button>
        {mainCategories(cats, true).map((c) => chip(c, 0))}
        {none > 0 && <button type="button" className={'chip' + (cat === NO_CATEGORY ? ' on' : '')} onClick={() => setCat(cat === NO_CATEGORY ? '' : NO_CATEGORY)}>Sans catégorie ({none})</button>}
      </div>
      {path.map((p, i) => {
        const subs = subCategories(cats, p.id, true).filter((c) => n(c.id));
        return subs.length ? (
          <div key={p.id} className="chips sub-chips" aria-label={`Sous-catégories de ${p.name}`} style={{ paddingLeft: Math.min(i, 4) * 12 }}>
            {subs.map((c) => chip(c, i + 1))}
          </div>
        ) : null;
      })}
    </>
  );
}
