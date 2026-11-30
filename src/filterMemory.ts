import { useEffect, useState, type Dispatch, type SetStateAction } from 'react';

/**
 * Filtres des listes retenus pendant la session : quand on revient sur une page (bouton Retour,
 * menu, onglet), les filtres choisis (recherche, catégorie, statut, dépôt…) sont toujours là.
 */
const KEY = 'fab.filters';
let mem: Record<string, unknown> = {};
try { mem = JSON.parse(sessionStorage.getItem(KEY) || '{}'); } catch { /* sans stockage */ }
let t: number | undefined;
const persist = () => { window.clearTimeout(t); t = window.setTimeout(() => { try { sessionStorage.setItem(KEY, JSON.stringify(mem)); } catch { /* sans stockage */ } }, 200); };

/** comme useState, mais la valeur est retenue sous `key` (ex. « materiel.cat ») ; `override` (ex. ?q= de l'adresse) l'emporte */
export function useFilter<T>(key: string, initial: T | (() => T), override?: T | null): [T, Dispatch<SetStateAction<T>>] {
  const [v, setV] = useState<T>(() => {
    if (override !== undefined && override !== null && override !== '') return override;
    if (key in mem) return mem[key] as T;
    return typeof initial === 'function' ? (initial as () => T)() : initial;
  });
  useEffect(() => { mem[key] = v; persist(); }, [key, v]);
  return [v, setV];
}

/** paramètre ?nom= de l'adresse (#/page?q=…) */
export const hashParam = (name: string) => new URLSearchParams(window.location.hash.split('?')[1] || '').get(name);
