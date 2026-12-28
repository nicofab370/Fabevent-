import Dexie, { type Table } from 'dexie';
import { reloadApp } from './splash';
import type {
  CrewRequest, FreeTask, MailLog, Notification, PurchaseOrder, StoragePlan, OwnerBlock, OwnerPortal, Prestation,
  Appointment, Category, FreeChecklist, Contact, CrewAssignment, Doc, DocStyle, Transfer, Equipment, EquipmentLine, Inspection, LogEntry, Person, Project, ProjectCost, ProjectFile, Repair,
  SerialUnit, Settings, Subproject, Subrental, Unavailability, User, Vehicle, VehicleAssignment,
} from './types';

const WS_KEY = 'fabevent.workspace';
const WS_LIST_KEY = 'fabevent.workspaces';

function safeGet(key: string): string | null {
  try { return localStorage.getItem(key); } catch { return null; }
}
function safeSet(key: string, value: string) {
  try { localStorage.setItem(key, value); } catch { /* stockage indisponible */ }
}

/** Chaque "base" est une base IndexedDB séparée sur l'appareil. */
/** la base par défaut (« principal ») a été supprimée de cet appareil : elle n'est plus proposée */
const NO_DEFAULT_KEY = 'fabevent.noDefault';
export function currentWorkspace(): string {
  return safeGet(WS_KEY) || listWorkspaces()[0] || 'principal';
}
export function listWorkspaces(): string[] {
  let list: string[] = [];
  try { list = JSON.parse(safeGet(WS_LIST_KEY) || '[]') as string[]; } catch { /* liste illisible */ }
  const all = Array.from(new Set([...(safeGet(NO_DEFAULT_KEY) ? [] : ['principal']), ...list]));
  return all.length ? all : ['principal'];
}
export function switchWorkspace(name: string) {
  // rouvrir (ou recréer) la base par défaut la fait revenir dans la liste
  if (name === 'principal') try { localStorage.removeItem(NO_DEFAULT_KEY); } catch { /* stockage indisponible */ }
  const list = listWorkspaces();
  if (!list.includes(name)) safeSet(WS_LIST_KEY, JSON.stringify([...list, name]));
  safeSet(WS_KEY, name);
  location.hash = '#/';
  reloadApp();
}

/* ---------- métadonnées des bases (ex. « société isolée ») ---------- */
interface WsMeta { label?: string; /** base d'une autre société : aucun lien avec les autres bases */ society?: boolean }
const WS_META_KEY = 'fabevent.wsmeta';

export function wsMeta(name: string): WsMeta {
  try { return ((JSON.parse(safeGet(WS_META_KEY) || '{}') as Record<string, WsMeta>)[name]) || {}; } catch { return {}; }
}
export function setWsMeta(name: string, meta: WsMeta) {
  let all: Record<string, WsMeta> = {};
  try { all = JSON.parse(safeGet(WS_META_KEY) || '{}') as Record<string, WsMeta>; } catch { /* ignore */ }
  all[name] = { ...all[name], ...meta };
  safeSet(WS_META_KEY, JSON.stringify(all));
}

/**
 * Supprime définitivement une base de cet appareil (données, onglets, file de synchro), y compris la base par défaut
 * (« principal »). Si c'est la base ouverte, on passe à une autre base ; s'il n'en reste aucune, une base par défaut
 * vide est créée.
 */
export async function deleteWorkspace(name: string, opts: { stay?: boolean } = {}) {
  const active = currentWorkspace() === name;
  if (active && opts.stay) {
    // on reste sur cette base (ex. supprimée du serveur sans autre base) : copie vidée sans fermer la base,
    // sinon l'application ne peut plus rien lire et reste sur l'écran de chargement
    await db.transaction('rw', db.tables, async (tx) => {
      (tx as unknown as { __remote: boolean }).__remote = true;
      for (const t of db.tables) await t.clear();
    }).catch(() => undefined);
  } else {
    if (active) db.close();
    await Dexie.delete('fabevent_' + name);
  }
  if (name === 'principal') safeSet(NO_DEFAULT_KEY, '1');
  safeSet(WS_LIST_KEY, JSON.stringify(listWorkspaces().filter((w) => w !== name && w !== 'principal')));
  try {
    let all: Record<string, WsMeta> = {};
    try { all = JSON.parse(safeGet(WS_META_KEY) || '{}') as Record<string, WsMeta>; } catch { /* ignore */ }
    delete all[name];
    safeSet(WS_META_KEY, JSON.stringify(all));
    for (const k of Object.keys(localStorage)) if (k.endsWith('.' + name) && /^(fabevent\.tabs|fab\.sync\.(pending|seq|last|url|gen))\./.test(k)) localStorage.removeItem(k);
  } catch { /* stockage indisponible */ }
  if (active && !opts.stay) switchWorkspace(listWorkspaces().find((w) => w !== name && w !== 'demo') || listWorkspaces().find((w) => w !== name) || 'principal');
}

class FabDB extends Dexie {
  contacts!: Table<Contact, string>;
  categories!: Table<Category, string>;
  equipment!: Table<Equipment, string>;
  projects!: Table<Project, string>;
  subprojects!: Table<Subproject, string>;
  lines!: Table<EquipmentLine, string>;
  people!: Table<Person, string>;
  crew!: Table<CrewAssignment, string>;
  vehicles!: Table<Vehicle, string>;
  vehicleAssignments!: Table<VehicleAssignment, string>;
  docs!: Table<Doc, string>;
  settings!: Table<Settings, string>;
  units!: Table<SerialUnit, string>;
  repairs!: Table<Repair, string>;
  inspections!: Table<Inspection, string>;
  subrentals!: Table<Subrental, string>;
  costs!: Table<ProjectCost, string>;
  unavailability!: Table<Unavailability, string>;
  files!: Table<ProjectFile, string>;
  log!: Table<LogEntry, string>;
  transfers!: Table<Transfer, string>;
  appointments!: Table<Appointment, string>;
  checklists!: Table<FreeChecklist, string>;
  crewRequests!: Table<CrewRequest, string>;
  users!: Table<User, string>;
  notifications!: Table<Notification, string>;
  mails!: Table<MailLog, string>;
  purchaseOrders!: Table<PurchaseOrder, string>;
  tasks!: Table<FreeTask, string>;
  plans!: Table<StoragePlan, string>;
  ownerBlocks!: Table<OwnerBlock, string>;
  ownerPortals!: Table<OwnerPortal, string>;
  /** Mes prestations (technicien freelance chez d'autres sociétés) : voir src/prestations.ts */
  prestations!: Table<Prestation, string>;

  constructor(name: string) {
    super(name);
    this.version(1).stores({
      contacts: 'id, type, company, updatedAt',
      categories: 'id, name',
      equipment: 'id, name, code, categoryId, barcode, updatedAt',
      projects: 'id, number, clientId, status, start, end, updatedAt',
      subprojects: 'id, projectId, start, end, status',
      lines: 'id, projectId, subprojectId, equipmentId',
      people: 'id, name',
      crew: 'id, projectId, subprojectId, personId, start',
      vehicles: 'id, name',
      vehicleAssignments: 'id, projectId, subprojectId, vehicleId, start',
      docs: 'id, projectId, type, number, createdAt',
      settings: 'id',
    });
    this.version(2).stores({
      units: 'id, equipmentId, serial, barcode',
      repairs: 'id, equipmentId, status',
      inspections: 'id, equipmentId, unitId, date',
      subrentals: 'id, projectId, subprojectId, supplierId, status',
      costs: 'id, projectId',
      unavailability: 'id, personId',
    });
    this.version(3).stores({
      files: 'id, projectId',
      log: 'id, projectId, at',
    });
    this.version(4).stores({
      transfers: 'id, fromDepotId, toDepotId, status, start',
    });
    this.version(5).stores({
      files: 'id, projectId, personId',
    });
    this.version(6).stores({
      appointments: 'id, start',
    });
    this.version(8).stores({
      checklists: 'id, updatedAt',
    });
    this.version(9).stores({
      crewRequests: 'id, projectId, personId, token',
    });
    this.version(10).stores({
      users: 'id, email, role, active',
    });
    this.version(11).stores({
      notifications: 'id, key, kind, createdAt, read',
      mails: 'id, createdAt, projectId, contactId, personId',
      purchaseOrders: 'id, number, supplierId, projectId, status',
      tasks: 'id, due, done',
    });
    this.version(12).stores({
      plans: 'id, depotId',
    });
    this.version(13).stores({
      ownerBlocks: 'id, ownerId, start',
    });
    this.version(14).stores({
      ownerPortals: 'id, ownerId, token',
    });
    this.version(15).stores({
      prestations: 'id, contactId, status, start, agendaUid',
    });
    // interlocuteurs identifiés (services du client) : on numérote les fiches existantes
    this.version(7).stores({}).upgrade(async (tx) => {
      await tx.table('contacts').toCollection().modify((c: Contact) => {
        if (c.persons?.some((p) => !p.id)) c.persons = c.persons.map((p) => (p.id ? p : { ...p, id: Math.random().toString(36).slice(2, 10) + Date.now().toString(36) }));
      });
    });
  }
}

export const db = new FabDB('fabevent_' + currentWorkspace());

export const TABLES = [
  'contacts', 'categories', 'equipment', 'projects', 'subprojects', 'lines', 'people', 'crew', 'vehicles',
  'vehicleAssignments', 'docs', 'settings', 'units', 'repairs', 'inspections', 'subrentals', 'costs', 'unavailability', 'files', 'log', 'transfers', 'appointments', 'checklists', 'crewRequests', 'users',
  'notifications', 'mails', 'purchaseOrders', 'tasks', 'plans', 'ownerBlocks', 'ownerPortals', 'prestations',
] as const;

/** Identifiant du dépôt principal (ou 'main' s'il n'y a pas de dépôts déclarés). */
export function mainDepotId(s: Pick<Settings, 'depots'>): string {
  return s.depots?.[0]?.id || 'main';
}

export const DEFAULT_DOC_STYLE: DocStyle = {
  color: '#1d4ed8', color2: '#0f766e', theme: 'moderne', font: 'sans', logoPosition: 'gauche', showCode: true, showFactor: true, showDiscount: true, showGroups: true,
  showSubtotals: true, showPeriods: true, hideZero: false, hideEquipmentDetail: false, showSignature: true,
};

export const DEFAULT_PROJECT_TYPES: { name: string; color: string; moments?: string[] }[] = [
  { name: 'Prestation', color: '#2563eb' },
  { name: 'Location sèche', color: '#16a34a' },
  { name: 'Vente', color: '#9333ea' },
  { name: 'Tournée', color: '#ea580c' },
];

export const defaultSettings: Settings = {
  id: 'main',
  company: { name: 'FabEvent' },
  vatRate: 21,
  factors: [1, 1.5, 2, 2.5, 3, 3.5, 4],
  factorExtraPerDay: 0.5,
  quoteValidityDays: 30,
  paymentDays: 30,
  structuredComm: true,
  overtimeAfter: 10,
  overtimeRate: 50,
  reminderDays: 10,
  pricePerKm: 1,
  defaultTrips: 2,
  footer: 'Conditions générales de location disponibles sur demande.',
  appUrl: '',
  counters: {},
};

export async function getSettings(): Promise<Settings> {
  const s = await db.settings.get('main');
  return { ...defaultSettings, ...s, company: { ...defaultSettings.company, ...s?.company } };
}

/** Numérotation : P-2026-001, D-2026-001, F-2026-001… */
export async function nextNumber(kind: 'P' | 'D' | 'F' | 'AV' | 'BS' | 'FR' | 'SL' | 'TR' | 'RP' | 'CT'): Promise<string> {
  const year = new Date().getFullYear();
  const key = `${kind}-${year}`;
  const local = ((await getSettings()).counters[key] || 0) + 1;
  // avec la synchro, le serveur attribue le numéro : pas de doublon entre appareils (factures)
  // (jamais au milieu d'une transaction : un appel réseau la fermerait)
  const remote = numberProvider && !Dexie.currentTransaction ? await numberProvider(key, local) : null;
  return db.transaction('rw', db.settings, async () => {
    const s = await getSettings();
    const n = Math.max(remote ?? 0, (s.counters[key] || 0) + 1);
    await db.settings.put({ ...s, counters: { ...s.counters, [key]: n } });
    return `${key}-${String(n).padStart(3, '0')}`;
  });
}

/** Numéro suivant d'une série nommée (Paramètres → Séries de numéros) : préfixe + compteur propre. */
export async function nextSeriesNumber(seriesId: string): Promise<string | null> {
  const sr = (await getSettings()).numberSeries?.find((x) => x.id === seriesId);
  if (!sr) return null;
  const key = `S-${sr.id}`;
  const local = Math.max(((await getSettings()).counters[key] || 0) + 1, sr.next || 1);
  const remote = numberProvider && !Dexie.currentTransaction ? await numberProvider(key, local) : null;
  return db.transaction('rw', db.settings, async () => {
    const s = await getSettings();
    const n = Math.max(remote ?? 0, (s.counters[key] || 0) + 1, sr.next || 1);
    await db.settings.put({ ...s, counters: { ...s.counters, [key]: n } });
    return `${sr.prefix}${String(n).padStart(3, '0')}`;
  });
}

let numberProvider: ((key: string, localNext: number) => Promise<number | null>) | null = null;
let counterSetter: ((key: string, n: number) => Promise<boolean>) | null = null;
/** Branche la numérotation sur le serveur de synchronisation. */
export function setNumberProvider(f: typeof numberProvider, set?: typeof counterSetter) { numberProvider = f; counterSetter = set || null; }

/** Compteur d'un numéro : F-2026-012 → (F-2026, 12) ; numéro d'une série (préfixe + chiffres) → (S-id, n). */
export function counterOf(number: string, s: Settings): { key: string; n: number } | null {
  const sr = [...(s.numberSeries || [])].sort((a, b) => b.prefix.length - a.prefix.length)
    .find((x) => x.prefix && number.startsWith(x.prefix) && /^\d+$/.test(number.slice(x.prefix.length)));
  if (sr) return { key: `S-${sr.id}`, n: +number.slice(sr.prefix.length) };
  const m = /^([A-Z]{1,3}-\d{4})-(\d+)$/.exec(number);
  return m ? { key: m[1], n: +m[2] } : null;
}

/** La numérotation reprend après ce numéro (le suivant sera n + 1), ici et sur le serveur. Faux si le numéro ne suit aucun compteur. */
export async function resumeNumberingAt(number: string): Promise<boolean> {
  const c = counterOf(number, await getSettings());
  if (!c) return false;
  await db.transaction('rw', db.settings, async () => {
    const s = await getSettings();
    await db.settings.put({ ...s, counters: { ...s.counters, [c.key]: c.n } });
  });
  if (counterSetter) await counterSetter(c.key, c.n);
  return true;
}

export function appBaseUrl(s: Settings): string {
  if (s.appUrl) return s.appUrl.replace(/#.*$/, '').replace(/\/?$/, '/');
  return location.origin + location.pathname;
}

/* ---------- Registre des modifications (onglet Registre du projet) ---------- */

let logSuppressed = false;
/** Désactive le registre (ex. pendant la création des données de démo). */
export function suppressLog(v: boolean) { logSuppressed = v; }
export const logIsSuppressed = () => logSuppressed;

const LOGGED: Record<string, string> = {
  projects: 'Projet', subprojects: 'Sous-projet', lines: 'Matériel', crew: 'Poste', vehicleAssignments: 'Transport',
  costs: 'Coût supplémentaire', docs: 'Document', subrentals: 'Sous-location', files: 'Fichier',
};
const FIELD_LABELS: Record<string, string> = {
  name: 'nom', qty: 'quantité', unitPrice: 'prix', discount: 'remise', status: 'statut', start: 'début', end: 'fin',
  periods: 'horaires', groups: 'groupes', personId: 'personne', rate: 'tarif', cost: 'coût', billable: 'facturation', optional: 'option',
  clientId: 'client', venue: 'lieu', venueId: 'lieu', notes: 'notes', tasks: 'tâches', function: 'fonction', vehicleId: 'véhicule',
  driverId: 'chauffeur', price: 'prix', amount: 'montant', label: 'libellé', groupId: 'groupe', periodId: 'créneau', lines: 'lignes',
  supplierId: 'fournisseur', contactPerson: 'interlocuteur', typeName: 'type', color: 'couleur', externalRef: 'référence externe',
  outQty: 'sortie entrepôt', inQty: 'retour entrepôt', outSerials: 'sortie entrepôt', inSerials: 'retour entrepôt', prepStart: 'préparation', returnEnd: 'retour',
};

function describe(obj: Record<string, unknown>): string {
  const v = obj.name ?? obj.function ?? obj.label ?? obj.number ?? '';
  return v ? ` « ${String(v)} »` : '';
}

function writeLog(projectId: string | undefined, entityId: string, text: string, fields?: string[]) {
  if (logSuppressed || !projectId) return;
  // en dehors de la transaction en cours
  setTimeout(async () => {
    try {
      if (!(await db.projects.get(projectId))) return;
      const at = new Date().toISOString();
      const last = await db.log.where('projectId').equals(projectId).last();
      // les saisies successives sur la même ligne sont regroupées (2 min)
      if (last && fields && last.fields && last.entityId === entityId && Date.parse(at) - Date.parse(last.at) < 120000) {
        const merged = Array.from(new Set([...last.fields, ...fields]));
        await db.log.put({ ...last, at, fields: merged, text: text.replace(/ : .*$/, ' : ' + merged.join(', ')) });
      } else {
        await db.log.add({ id: crypto.randomUUID?.() || String(Math.random()), projectId, entityId, at, text, fields });
      }
    } catch { /* registre indisponible */ }
  }, 0);
}

for (const [table, label] of Object.entries(LOGGED)) {
  const t = db.table(table);
  const pid = (o: Record<string, unknown>) => (table === 'projects' ? (o.id as string) : (o.projectId as string));
  const remote = (tx: unknown) => !!(tx as { __remote?: boolean } | undefined)?.__remote;
  t.hook('creating', (_k, obj, tx) => { if (!remote(tx)) writeLog(pid(obj), obj.id, `${label}${describe(obj)} ajouté`); });
  t.hook('updating', (mods, _k, obj, tx) => {
    if (remote(tx)) return;
    const keys = Array.from(new Set(Object.keys(mods).map((k) => k.split('.')[0]).filter((k) => k !== 'updatedAt' && k !== 'createdAt')));
    if (!keys.length) return;
    const fields = Array.from(new Set(keys.map((k) => FIELD_LABELS[k] || k)));
    writeLog(pid(obj), obj.id, `${label}${describe({ ...obj, ...mods })} modifié : ${fields.join(', ')}`, fields);
  });
  t.hook('deleting', (_k, obj, tx) => { if (obj && !remote(tx)) writeLog(pid(obj), obj.id, `${label}${describe(obj)} supprimé`); });
}
