/*
 * Import Rentman : choisir ce qu'on lit, ce qu'on garde (fiche par fiche), et l'attribuer avant d'importer
 * (propriétaire et dépôt du matériel, catégorie, type de contact). Fonctions pures, testées.
 */

type Row = { id: string } & Record<string, unknown>;
export type RmData = Record<string, Row[] | undefined>;

/** ce qu'on peut lire dans Rentman (groupes de l'écran) → collections de l'API */
export const RM_GROUPS = {
  contacts: { label: 'Contacts (clients, lieux, fournisseurs, avec leurs interlocuteurs)', paths: ['contacts', 'contactpersons'] },
  materiel: { label: 'Matériel (catégories, articles, kits, accessoires, unités numérotées, dépôts)', paths: ['folders', 'equipment', 'equipmentsetscontent', 'serialnumbers', 'stockmovements', 'accessories', 'stocklocations'] },
  equipe: { label: 'Équipe et indisponibilités', paths: [['crew', 'crewmembers'], ['crewavailability', 'crewavailabilities']] },
  vehicules: { label: 'Véhicules', paths: ['vehicles'] },
  projets: { label: 'Projets (sous-projets, lignes de matériel, postes, véhicules, coûts, rendez-vous)', paths: ['statuses', 'projecttypes', 'projects', 'subprojects', 'projectequipmentgroup', 'projectequipment', 'projectfunctiongroups', 'projectfunctions', 'projectcrew', 'projectvehicles', 'costs', 'appointments', 'appointmentcrew', 'factorgroups', 'factors'] },
  finances: { label: 'Devis, factures et paiements', paths: ['quotes', 'invoices', 'payments', 'ledgercodes'] },
  souslocations: { label: 'Sous-locations', paths: ['subrentals', 'subrentalequipment'] },
  reparations: { label: 'Réparations', paths: ['repairs'] },
  fichiers: { label: 'Fichiers (documents des projets et de l\'équipe, photos du matériel)', paths: ['files'] },
} as const;
export type RmGroup = keyof typeof RM_GROUPS;

/** groupes qu'un autre groupe demande (un projet a besoin de son client, de son matériel, de son équipe…) */
export const RM_NEEDS: Partial<Record<RmGroup, RmGroup[]>> = {
  projets: ['contacts', 'materiel', 'equipe', 'vehicules'],
  finances: ['projets'],
  souslocations: ['projets', 'contacts', 'materiel'],
  reparations: ['materiel'],
};

/** groupes choisis + ceux dont ils ont besoin */
export function withNeeds(groups: RmGroup[]): RmGroup[] {
  const out = new Set<RmGroup>();
  const add = (g: RmGroup) => { if (out.has(g)) return; out.add(g); for (const n of RM_NEEDS[g] || []) add(n); };
  groups.forEach(add);
  return (Object.keys(RM_GROUPS) as RmGroup[]).filter((g) => out.has(g));
}

/** collections Rentman à lire (chacune une fois ; [a, b] = b essayé si a n'existe pas) */
export function collectionsFor(groups: RmGroup[]): (string | readonly string[])[] {
  const seen = new Set<string>();
  const out: (string | readonly string[])[] = [];
  // les statuts servent partout (projets, sous-locations) ; les projets classent les contacts (client / lieu)
  const extra: (string | readonly string[])[] = groups.includes('contacts') && !groups.includes('projets') ? ['statuses', 'projects', 'subprojects'] : [];
  for (const p of [...groups.flatMap((g) => RM_GROUPS[g].paths as readonly (string | readonly string[])[]), ...extra]) {
    const k = [p].flat().join('|');
    if (!seen.has(k)) { seen.add(k); out.push(p); }
  }
  return out;
}

/** fiches qu'on choisit une à une (les autres suivent leur fiche parente) */
export const PICK_TABLES = ['contacts', 'categories', 'equipment', 'people', 'vehicles', 'projects', 'docs', 'subrentals', 'repairs', 'appointments', 'files'] as const;
export type PickTable = (typeof PICK_TABLES)[number];
export const PICK_LABELS: Record<PickTable, string> = {
  contacts: 'Contacts', categories: 'Catégories', equipment: 'Matériel', people: 'Équipe', vehicles: 'Véhicules', projects: 'Projets',
  docs: 'Devis et factures', subrentals: 'Sous-locations', repairs: 'Réparations', appointments: 'Rendez-vous', files: 'Fichiers et photos',
};

const s = (v: unknown) => (v == null ? '' : String(v));
const day = (v: unknown) => { const x = s(v); return /^\d{4}-\d\d-\d\d/.test(x) ? `${x.slice(8, 10)}/${x.slice(5, 7)}/${x.slice(0, 4)}` : ''; };
const TYPE_FR: Record<string, string> = { client: 'client', lieu: 'lieu', fournisseur: 'fournisseur' };

/** nom et détail d'une fiche, pour la liste de l'aperçu */
export function rowText(t: PickTable, r: Row): { name: string; detail: string } {
  switch (t) {
    case 'contacts': return { name: s(r.company), detail: [TYPE_FR[s(r.type)] || s(r.type), s(r.city)].filter(Boolean).join(' · ') };
    case 'equipment': return { name: s(r.name), detail: [r.trackSerials ? 'numéroté' : `${Number(r.quantity) || 0} en stock`, r.isKit ? 'kit' : '', r.archived ? 'archivé' : ''].filter(Boolean).join(' · ') };
    case 'projects': return { name: [s(r.number), s(r.name)].filter(Boolean).join(' '), detail: [day(r.start), s(r.status)].filter(Boolean).join(' · ') };
    case 'docs': return { name: [s(r.type), s(r.number)].filter(Boolean).join(' '), detail: day(r.issuedAt || r.createdAt) };
    case 'appointments': return { name: s(r.title), detail: day(r.start) };
    case 'subrentals': return { name: s(r.number), detail: day(r.start) };
    case 'repairs': return { name: s(r.label || r.description || r.id), detail: day(r.start || r.createdAt) };
    case 'files': return { name: s(r.name), detail: r.photoOf ? 'photo du matériel' : r.personId ? 'équipe' : 'projet' };
    default: return { name: s(r.name || r.company || r.title || r.id), detail: '' };
  }
}

/** attributions faites dans l'aperçu (par identifiant de fiche) */
export interface RmAssign {
  /** matériel : propriétaire ('' = moi) */
  owner?: Record<string, string>;
  /** matériel : dépôt où il se trouve */
  depot?: Record<string, string>;
  /** matériel : catégorie */
  category?: Record<string, string>;
  /** contacts : client / lieu / fournisseur */
  contactType?: Record<string, string>;
}

/**
 * Données à importer : seulement les fiches cochées ; les fiches liées suivent leur parent
 * (sous-projets, lignes, postes, coûts… d'un projet non coché ne viennent pas). Un lien vers une fiche
 * ni importée ni déjà dans la base est retiré (ligne gardée sans article, projet sans client…).
 * `picked` : pour chaque table à choisir, les identifiants gardés (table absente = tout).
 * `existing` : identifiants déjà dans la base (contacts, matériel, équipe, catégories).
 */
export function applySelection(data: RmData, picked: Partial<Record<PickTable, Set<string>>>, assign: RmAssign = {}, existing: Set<string> = new Set(), mainDepot = 'main'): RmData {
  const keep = <T extends Row>(t: string, rows: T[] | undefined): T[] => {
    const p = picked[t as PickTable];
    return (rows || []).filter((r) => !p || p.has(r.id));
  };
  const ids = (rows: Row[]) => new Set(rows.map((r) => r.id));
  const out: RmData = {};
  const clone = (r: Row) => ({ ...r });

  out.categories = keep('categories', data.categories).map(clone);
  out.contacts = keep('contacts', data.contacts).map((r) => (assign.contactType?.[r.id] ? { ...r, type: assign.contactType[r.id] } : clone(r)));
  out.people = keep('people', data.people).map(clone);
  out.vehicles = keep('vehicles', data.vehicles).map(clone);
  const cat = new Set([...ids(out.categories), ...existing]);
  out.equipment = keep('equipment', data.equipment).map((r) => {
    const e = { ...r };
    if (assign.category?.[e.id] !== undefined) e.categoryId = assign.category[e.id] || undefined;
    if (e.categoryId && !cat.has(s(e.categoryId))) e.categoryId = undefined;
    const owner = assign.owner?.[e.id], depot = assign.depot?.[e.id];
    if (!e.trackSerials && (owner || (depot && depot !== mainDepot))) {
      const q = Number(e.quantity) || 0, d = depot || mainDepot;
      e.stock = d !== mainDepot && q ? { [d]: q } : undefined;
      e.lots = q ? [{ depotId: d, ownerId: owner || undefined, qty: q }] : undefined;
    }
    return e;
  });
  const has = (set: Set<string>) => (v: unknown) => !!v && (set.has(s(v)) || existing.has(s(v)));
  const eqOk = has(ids(out.equipment)), cOk = has(ids(out.contacts)), pOk = has(ids(out.people)), vOk = has(ids(out.vehicles));
  for (const e of out.equipment) {
    if (Array.isArray(e.kitItems)) e.kitItems = (e.kitItems as { equipmentId: string }[]).filter((k) => eqOk(k.equipmentId));
    if (Array.isArray(e.accessories)) { e.accessories = (e.accessories as { equipmentId: string }[]).filter((k) => eqOk(k.equipmentId)); if (!(e.accessories as unknown[]).length) e.accessories = undefined; }
  }
  const eqKept = ids(out.equipment);
  out.units = (data.units || []).filter((u) => eqKept.has(s(u.equipmentId))).map((u) => {
    const x = { ...u };
    const owner = assign.owner?.[s(u.equipmentId)], depot = assign.depot?.[s(u.equipmentId)];
    if (owner !== undefined) x.ownerId = owner || undefined;
    if (depot) x.depotId = depot;
    return x;
  });

  out.projects = keep('projects', data.projects).map((p) => ({ ...p, clientId: cOk(p.clientId) ? p.clientId : undefined, venueId: cOk(p.venueId) ? p.venueId : undefined }));
  const pKept = ids(out.projects);
  out.subprojects = (data.subprojects || []).filter((x) => pKept.has(s(x.projectId))).map((x) => ({ ...x, venueId: x.venueId && !cOk(x.venueId) ? undefined : x.venueId }));
  const spKept = ids(out.subprojects);
  out.lines = (data.lines || []).filter((l) => spKept.has(s(l.subprojectId))).map((l) => (l.equipmentId && !eqOk(l.equipmentId) ? { ...l, equipmentId: undefined } : clone(l)));
  out.crew = (data.crew || []).filter((c) => spKept.has(s(c.subprojectId))).map((c) => (c.personId && !pOk(c.personId) ? { ...c, personId: undefined } : clone(c)));
  out.vehicleAssignments = (data.vehicleAssignments || []).filter((v) => spKept.has(s(v.subprojectId)) && vOk(v.vehicleId)).map(clone);
  out.costs = (data.costs || []).filter((c) => pKept.has(s(c.projectId))).map((c) => (c.supplierId && !cOk(c.supplierId) ? { ...c, supplierId: undefined } : clone(c)));
  out.docs = keep('docs', data.docs).filter((d) => pKept.has(s(d.projectId))).map(clone);
  out.subrentals = keep('subrentals', data.subrentals).filter((x) => !x.projectId || pKept.has(s(x.projectId))).map((x) => ({ ...x, supplierId: x.supplierId && !cOk(x.supplierId) ? undefined : x.supplierId }));
  out.repairs = keep('repairs', data.repairs).filter((r) => eqOk(r.equipmentId)).map(clone);
  out.unavailability = (data.unavailability || []).filter((u) => pOk(u.personId)).map(clone);
  out.appointments = keep('appointments', data.appointments).map((a) => ({
    ...a, projectId: a.projectId && !pKept.has(s(a.projectId)) ? undefined : a.projectId,
    personIds: Array.isArray(a.personIds) ? (a.personIds as string[]).filter((x) => pOk(x)) : a.personIds,
  }));
  out.settings = data.settings;
  out.files = keep('files', data.files).filter((f) => (f.photoOf ? eqOk(f.photoOf) : f.personId ? pOk(f.personId) : !f.projectId || pKept.has(s(f.projectId))));
  return out;
}
