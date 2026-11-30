import { db, getSettings } from './db';
import { ownedQty, stockLots } from './lots';
import { notify } from './notify';
import type { Equipment, EquipmentLine, EquipmentOwner, OwnerPortal, SerialUnit, Settings, Subproject } from './types';
import { effectiveEquipment, fmtRange } from './utils';

/*
 * Lien du propriétaire (public.php?o=…) : FabEvent publie une fiche réduite, synchronisée vers le
 * serveur — son matériel et les périodes où mes projets en ont besoin (sans client ni projet).
 * Depuis son lien, il bloque ses dates (table ownerBlocks) : au plus ce qui est à lui, et pas
 * quand mes projets l'utilisent déjà ; ses blocages reviennent dans FabEvent comme les miens.
 */

export interface OwnerUse { subprojectId: string; projectId: string; start: string; end: string; e: Equipment; qty: number; his: number; line: EquipmentLine }

/**
 * quand mes projets ont besoin du matériel d'un propriétaire : mon stock est pris d'abord, puis
 * celui des propriétaires dans l'ordre des Paramètres ; seul ce qui dépasse compte pour lui
 */
export function ownerUses(owner: EquipmentOwner, owners: EquipmentOwner[], equipment: Equipment[], units: SerialUnit[], depots: { id: string }[], lines: EquipmentLine[], subs: Subproject[]): OwnerUse[] {
  const idx = owners.findIndex((o) => o.id === owner.id);
  const subMap = new Map(subs.map((s) => [s.id, s]));
  const gear = new Map<string, { e: Equipment; his: number; before: number }>();
  for (const e of equipment) {
    if (e.archived) continue;
    const lots = stockLots(e, units, depots);
    const his = ownedQty(lots, owner.id);
    if (his > 0) gear.set(e.id, { e, his, before: ownedQty(lots) + owners.slice(0, idx).reduce((a, o) => a + ownedQty(lots, o.id), 0) });
  }
  const out: OwnerUse[] = [];
  for (const l of lines) {
    const g = l.equipmentId ? gear.get(l.equipmentId) : undefined;
    const sp = subMap.get(l.subprojectId);
    if (!g || !sp || l.optional || sp.status === 'annule') continue;
    const his = Math.min(g.his, Math.max(0, l.qty - g.before));
    if (his > 0) out.push({ subprojectId: sp.id, projectId: sp.projectId, start: sp.prepStart || sp.start, end: sp.returnEnd || sp.end, e: g.e, qty: l.qty, his, line: l });
  }
  return out.sort((a, b) => a.start.localeCompare(b.start));
}

/** fiche publiée pour un propriétaire (périodes en cours et à venir seulement) */
export function buildPortal(owner: EquipmentOwner, s: Pick<Settings, 'owners' | 'depots' | 'company'>, equipment: Equipment[], units: SerialUnit[], lines: EquipmentLine[], subs: Subproject[], now = new Date()): Omit<OwnerPortal, 'id' | 'createdAt' | 'updatedAt'> {
  const depots = s.depots?.length ? s.depots : [{ id: 'main' }];
  const eff = effectiveEquipment(equipment, units, depots.map((d) => d.id));
  const gear = eff.filter((e) => !e.archived).map((e) => ({ id: e.id, name: e.name, qty: ownedQty(stockLots(e, units, depots), owner.id) })).filter((g) => g.qty > 0)
    .sort((a, b) => a.name.localeCompare(b.name, 'fr'));
  const from = now.toISOString().slice(0, 10);
  // une période par sous-projet et article (plusieurs lignes du même article : additionnées)
  const busy = new Map<string, { equipmentId: string; start: string; end: string; qty: number }>();
  for (const u of ownerUses(owner, s.owners || [], eff, units, depots, lines, subs)) {
    if (u.end.slice(0, 10) < from) continue;
    const k = u.subprojectId + '|' + u.e.id;
    const b = busy.get(k);
    if (b) b.qty = Math.min(gear.find((g) => g.id === u.e.id)?.qty || b.qty, b.qty + u.his);
    else busy.set(k, { equipmentId: u.e.id, start: u.start, end: u.end, qty: u.his });
  }
  return { ownerId: owner.id, token: owner.token!, ownerName: owner.name, company: s.company?.name || 'FabEvent', gear, busy: [...busy.values()].sort((a, b) => a.start.localeCompare(b.start)) };
}

const portalId = (ownerId: string) => 'portal-' + ownerId;
let running = false;

/**
 * met à jour les fiches publiées (au démarrage, toutes les 10 minutes, après un changement sur la page
 * des propriétaires) ; une fiche n'est réécrite que si son contenu a changé (pas de synchronisation inutile)
 */
export async function publishOwnerPortals(): Promise<void> {
  if (running) return;
  running = true;
  try {
    const s = await getSettings();
    const owners = s.owners || [];
    const [equipment, units, lines, subs, existing] = await Promise.all([db.equipment.toArray(), db.units.toArray(), db.lines.toArray(), db.subprojects.toArray(), db.ownerPortals.toArray()]);
    for (const o of owners.filter((x) => x.token)) {
      const next = buildPortal(o, s, equipment, units, lines, subs);
      const cur = existing.find((p) => p.id === portalId(o.id));
      const same = cur && JSON.stringify({ ...cur, id: 0, createdAt: 0, updatedAt: 0 }) === JSON.stringify({ ...next, id: 0, createdAt: 0, updatedAt: 0 });
      if (!same) {
        const t = new Date().toISOString();
        await db.ownerPortals.put({ ...next, id: portalId(o.id), createdAt: cur?.createdAt || t, updatedAt: t });
      }
    }
    // lien coupé ou propriétaire retiré : la fiche disparaît du serveur
    for (const p of existing) if (!owners.some((o) => o.id === p.ownerId && o.token === p.token)) await db.ownerPortals.delete(p.id);
    // blocages faits par un propriétaire depuis son lien : une notification chacun
    const names = new Map(owners.map((o) => [o.id, o.name]));
    const eqName = new Map(equipment.map((e) => [e.id, e.name]));
    for (const b of await db.ownerBlocks.toArray()) {
      if (b.by !== 'proprietaire') continue;
      await notify('proprietaire', `ownerblock:${b.id}`, `${names.get(b.ownerId) || 'Un propriétaire'} utilise son matériel ${fmtRange(b.start, b.end)} : ${b.lines.map((l) => `${l.qty} ${eqName.get(l.equipmentId) || '?'}`).join(', ')}${b.note ? ` (${b.note})` : ''}.`, '/proprietaires');
    }
  } finally { running = false; }
}
