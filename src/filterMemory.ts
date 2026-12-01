import { useEffect, useState, type Dispatch, type SetStateAction } from 'react';

/**
 * Filtres des listes retenus pendant la session : quand on revient sur une page (bouton Retour,
 * menu, onglet), les filtres choisis (recherche, catégorie, statut, dépôt…) sont toujours là.
 */
const KEY = 'fab.filters';
const read = (): Record<string, unknown> => { try { return JSON.parse(sessionStorage.getItem(KEY) || '{}'); } catch { return {}; } };
const write = (key: string, v: unknown) => { try { sessionStorage.setItem(KEY, JSON.stringify({ ...read(), [key]: v })); } catch { /* sans stockage */ } };

/** comme useState, mais la valeur est retenue sous `key` (ex. « materiel.cat ») ; `override` (ex. ?q= de l'adresse) l'emporte */
export function useFilter<T>(key: string, initial: T | (() => T), override?: T | null): [T, Dispatch<SetStateAction<T>>] {
  const [v, setV] = useState<T>(() => {
    if (override !== undefined && override !== null && override !== '') return override;
    const mem = read();
    if (key in mem) return mem[key] as T;
    return typeof initial === 'function' ? (initial as () => T)() : initial;
  });
  useEffect(() => { write(key, v); }, [key, v]);
  return [v, setV];
}

/** paramètre ?nom= de l'adresse (#/page?q=…) */
export const hashParam = (name: string) => new URLSearchParams(window.location.hash.split('?')[1] || '').get(name);
