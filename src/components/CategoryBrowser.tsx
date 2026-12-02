import type { ReactElement } from 'react';
import { NO_CATEGORY, ancestors, categoryLabel, inCategory, mainCategories, subCategories } from '../categories';
import type { Category } from '../types';

/** niveau au-dessus des catégories : rien, le propriétaire ou le dépôt */
export type MasterKind = 'aucun' | 'proprietaire' | 'depot';
export interface Master { id: string; name: string }

/**
 * Arborescence du matériel : un niveau « maître » (propriétaire ou dépôt), puis les catégories, sous-catégories,
 * sous-sous-catégories… Chaque nœud montre combien d'articles il contient ; un clic filtre la liste.
 * Seule la branche choisie est dépliée (avec les catégories principales), pour rester lisible.
 */
export function CategoryBrowser<T extends { categoryId?: string }>({ cats, items, kind, setKind, masters, inMaster, master, setMaster, cat, setCat }: {
  cats: Category[];
  items: T[];
  kind: MasterKind;
  setKind: (k: MasterKind) => void;
  /** propriétaires (« Moi » compris) ou dépôts, selon `kind` */
  masters: Master[];
  inMaster: (item: T, masterId: string) => boolean;
  master: string;
  setMaster: (id: string) => void;
  cat: string;
  setCat: (id: string) => void;
}) {
  const current = cat && cat !== NO_CATEGORY ? cats.find((c) => c.id === cat) : undefined;
  const open = new Set(current ? [...ancestors(cats, current), current].map((c) => c.id) : []);
  const count = (list: T[], id: string) => list.filter((e) => inCategory(cats, e.categoryId, id)).length;
  // même chemin = même nœud (doublons d'import), comme les filtres
  const same = (a: string, b: string) => inCategory(cats, a, b) && inCategory(cats, b, a);

  const tree = (list: T[], masterId: string) => {
    const rows: ReactElement[] = [];
    const walk = (c: Category, depth: number) => {
      const n = count(list, c.id);
      if (!n) return;
      const on = master === masterId && !!cat && cat !== NO_CATEGORY && same(cat, c.id);
      const hasKids = subCategories(cats, c.id, true).some((s) => count(list, s.id));
      const expanded = master === masterId && [...open].some((id) => same(id, c.id));
      rows.push(
        <button key={masterId + c.id} type="button" className={'cb-node' + (on ? ' on' : '')} style={{ paddingLeft: 10 + depth * 16 }} title={on ? `Remonter d'un niveau (${categoryLabel(cats, c.id)})` : `Afficher ${categoryLabel(cats, c.id)} et ses sous-catégories`}
          onClick={() => { setMaster(masterId); setCat(on ? (c.parentId && cats.some((x) => x.id === c.parentId) ? c.parentId : '') : c.id); }}>
          <span className="cb-arrow">{hasKids ? (expanded ? '▾' : '▸') : ''}</span>{c.name}<span className="cb-n">{n}</span>
        </button>,
      );
      if (expanded) for (const s of subCategories(cats, c.id, true)) walk(s, depth + 1);
    };
    for (const m of mainCategories(cats, true)) walk(m, kind === 'aucun' ? 0 : 1);
    const none = list.filter((e) => inCategory(cats, e.categoryId, NO_CATEGORY)).length;
    if (none) rows.push(
      <button key={masterId + 'none'} type="button" title="Afficher le matériel sans catégorie" className={'cb-node' + (master === masterId && cat === NO_CATEGORY ? ' on' : '')} style={{ paddingLeft: 10 + (kind === 'aucun' ? 0 : 16) }}
        onClick={() => { setMaster(masterId); setCat(cat === NO_CATEGORY && master === masterId ? '' : NO_CATEGORY); }}>
        <span className="cb-arrow" />Sans catégorie<span className="cb-n">{none}</span>
      </button>,
    );
    return rows;
  };

  return (
    <div className="cat-browser">
      <div className="cb-head">
        <strong>Parcourir</strong>
        <select value={kind} onChange={(e) => { setKind(e.target.value as MasterKind); setMaster(''); }} aria-label="Niveau principal" title="Ranger d'abord par propriétaire ou par dépôt, puis par catégorie">
          <option value="aucun">Par catégorie</option>
          <option value="proprietaire">Par propriétaire, puis catégorie</option>
          <option value="depot">Par dépôt, puis catégorie</option>
        </select>
      </div>
      <div className="cb-tree">
        <button type="button" className={'cb-node' + (!cat && !master ? ' on' : '')} title="Afficher tout le matériel" onClick={() => { setMaster(''); setCat(''); }}>
          <span className="cb-arrow" />Tout le matériel<span className="cb-n">{items.length}</span>
        </button>
        {kind === 'aucun' ? tree(items, '') : masters.map((m) => {
          const list = items.filter((e) => inMaster(e, m.id));
          if (!list.length) return null;
          const on = master === m.id;
          return (
            <div key={m.id}>
              <button type="button" className={'cb-node cb-master' + (on && !cat ? ' on' : '')} title={`Matériel ${kind === 'depot' ? 'du dépôt' : 'de'} ${m.name}, par catégorie`} onClick={() => { setMaster(on && !cat ? '' : m.id); setCat(''); }}>
                <span className="cb-arrow">{on ? '▾' : '▸'}</span>{m.name}<span className="cb-n">{list.length}</span>
              </button>
              {on && tree(list, m.id)}
            </div>
          );
        })}
      </div>
    </div>
  );
}
