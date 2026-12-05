/**
 * Variables d'un article pour l'éditeur graphique d'étiquettes : {marque}, {poids}, {depot}…
 * et les champs personnalisés du matériel ({perso_nom_du_champ}).
 */
import { articleOwner } from './codegen';
import type { CustomField, Equipment, SerialUnit, Settings } from './types';
import { money } from './utils';

const num = (n: number) => n.toLocaleString('fr-BE', { maximumFractionDigits: 2 });
/** « Date d'achat » → perso_date_d_achat */
export const customVarKey = (label: string) => 'perso_' + label.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');

/** champs personnalisés du matériel, comme variables (pour la liste de l'éditeur) */
export const customLabelVars = (fields: CustomField[] = []) =>
  fields.filter((f) => f.entity === 'materiel').map((f) => ({ key: customVarKey(f.label), label: f.label, example: f.type === 'oui_non' ? 'Oui' : f.type === 'nombre' ? '12' : f.label }));

export function equipmentLabelVars(e: Equipment, u: SerialUnit | undefined, s: Pick<Settings, 'depots' | 'customFields'> & Partial<Pick<Settings, 'owners' | 'company'>>): Record<string, string> {
  const depotId = u?.depotId || e.homeDepotId;
  // propriétaire : celui de l'unité, ou celui de tout le stock de l'article (sinon moi)
  const ownerId = u ? u.ownerId : articleOwner(e);
  const owner = ownerId ? s.owners?.find((o) => o.id === ownerId) : undefined;
  const v: Record<string, string> = {
    marque: e.brand || '', modele: e.model || '', description: e.summary || '',
    depot: (depotId && s.depots?.find((d) => d.id === depotId)?.name) || s.depots?.[0]?.name || '',
    poids: e.weight ? `${num(e.weight)} kg` : '',
    dimensions: e.dims && (e.dims.l || e.dims.w || e.dims.h) ? `${num(e.dims.l)} × ${num(e.dims.w)} × ${num(e.dims.h)} cm` : '',
    puissance: e.power ? `${num(e.power)} W` : '', intensite: e.amps ? `${num(e.amps)} A` : '',
    valeur: e.replacementValue ? money(e.replacementValue) : '', prix: e.dailyPrice ? money(e.dailyPrice) : '',
    pays: e.originCountry || '', remarques: (u?.notes || e.notes || '').split('\n')[0],
    proprietaire: owner?.name || s.company?.name || '',
    /** interne : logo du propriétaire (étiquettes « logo du propriétaire ») */
    _logo: owner?.logo || '',
    controle: u?.lastInspection ? new Date(u.lastInspection).toLocaleDateString('fr-BE') : '',
  };
  for (const f of s.customFields || []) {
    if (f.entity !== 'materiel') continue;
    const x = e.custom?.[f.id];
    v[customVarKey(f.label)] = x === undefined || x === '' ? '' : typeof x === 'boolean' ? (x ? 'Oui' : 'Non') : f.type === 'date' ? new Date(String(x)).toLocaleDateString('fr-BE') : String(x);
  }
  return v;
}
