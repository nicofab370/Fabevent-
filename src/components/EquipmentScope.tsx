import { useLiveQuery } from 'dexie-react-hooks';
import { Fragment, useState, type ReactNode } from 'react';
import { db } from '../db';
import { ME, groupEquipment, ownedBy, type GroupBy, type ScopeCtx } from '../equipmentScope';
import { useFilter } from '../filterMemory';
import type { Equipment, SerialUnit } from '../types';
import { inDepot } from '../utils';
import { useSettings } from './ui';

/**
 * Filtres « propriétaire / dépôt » et regroupement communs à tous les choix de matériel
 * (projet, kits, accessoires, transferts, plans, étiquettes). Le regroupement choisi est retenu, pas les filtres.
 * `depotFilter: false` quand la fenêtre a déjà son propre filtre de dépôt.
 */
export function useEquipmentScope(depotFilter = true) {
  const settings = useSettings();
  const units = useLiveQuery(() => db.units.toArray(), []) || [];
  const depots = settings.depots || [];
  const owners = settings.owners || [];
  const ctx: ScopeCtx = { units, depots, owners };
  const [by, setBy] = useFilter<GroupBy>('choix.regrouper', '');
  // filtres remis à zéro à chaque ouverture : un filtre oublié cacherait du matériel
  const [owner, setOwner] = useState('');
  const [depot, setDepot] = useState('');
  const okOwner = owner && (owner === ME || owners.some((o) => o.id === owner)) ? owner : '';
  const okDepot = depotFilter && depot && depots.some((d) => d.id === depot) ? depot : '';
  const groupBy: GroupBy = by === 'proprietaire' && !owners.length ? '' : by === 'depot' && depots.length < 2 ? '' : by;

  /** l'article passe-t-il les filtres propriétaire / dépôt ? */
  const keep = (e: Equipment) => ownedBy(e, okOwner, ctx) && inDepot(e, okDepot, depots);
  /** une unité numérotée passe-t-elle les filtres ? (sans propriétaire = moi, sans dépôt = dépôt principal) */
  const keepUnit = (u: SerialUnit) => (!okOwner || (u.ownerId || ME) === okOwner) && (!okDepot || (depots.some((d) => d.id === u.depotId) ? u.depotId : depots[0]?.id) === okDepot);
  /** liste rangée en groupes (un seul groupe sans titre si pas de regroupement) */
  const groups = <T extends Equipment>(list: T[]) => groupEquipment(list, groupBy, ctx);

  const controls = (owners.length > 0 || depots.length > 1) ? (
    <>
      <select value={groupBy} onChange={(e) => setBy(e.target.value as GroupBy)} style={{ width: 'auto' }} aria-label="Regrouper le matériel">
        <option value="">Sans regroupement</option>
        {owners.length > 0 && <option value="proprietaire">Par propriétaire</option>}
        {depots.length > 1 && <option value="depot">Par dépôt</option>}
      </select>
      {owners.length > 0 && (
        <select value={okOwner} onChange={(e) => setOwner(e.target.value)} style={{ width: 'auto' }} aria-label="Filtrer par propriétaire">
          <option value="">Tous les propriétaires</option>
          <option value={ME}>Mon matériel</option>
          {owners.map((o) => <option key={o.id} value={o.id}>Matériel de {o.name}</option>)}
        </select>
      )}
      {depotFilter && depots.length > 1 && (
        <select value={okDepot} onChange={(e) => setDepot(e.target.value)} style={{ width: 'auto' }} aria-label="Filtrer par dépôt">
          <option value="">Tous les dépôts</option>
          {depots.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
        </select>
      )}
    </>
  ) : null;

  return { keep, keepUnit, groups, controls, groupBy, ctx };
}

/** liste affichée par groupes : un titre par propriétaire / dépôt, puis ses articles */
export function Grouped<T extends Equipment>({ groups, row }: { groups: { key: string; label: string; items: T[] }[]; row: (e: T) => ReactNode }) {
  return (
    <>
      {groups.map((g) => (
        <Fragment key={g.key}>
          {g.label && <div className="pick-group" role="heading" aria-level={3}>{g.label} <span className="muted">({g.items.length})</span></div>}
          {g.items.map(row)}
        </Fragment>
      ))}
    </>
  );
}
