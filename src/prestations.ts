import type { ClientPrestaRules, Contact, PrestaBilling, PrestaParkingVat, PrestaDay, PrestaExpense, Prestation, PrestaRateMode, PrestaStatus, PrestaTravelMode, Settings } from './types';
import { PRESTA_EXPENSE_LABELS } from './types';
import { round2 } from './utils';

/*
 * Mes prestations : le propriétaire de FabEvent travaille aussi comme technicien freelance pour d'autres sociétés.
 * Ce module ne contient que des calculs PURS (aucun accès à la base) : heures prestées, km facturés, lignes et
 * totaux d'une presta, règles effectives, statut après la fin, regroupement pour la facturation.
 *
 * Règles de calcul :
 *  - tarif « forfait » : une ligne par jour au prix du forfait (dayHours heures comprises), puis UNE ligne d'heures
 *    sup. (somme, jour par jour, des heures au-delà de dayHours) au taux overtimeRate ;
 *  - tarif « horaire » : une ligne par jour, heures × hourlyRate ;
 *  - tarif « libre » : une seule ligne, freeAmount ;
 *  - trajet : facturé CHAQUE jour travaillé (day.trips allers-retours, 1 par défaut), au prix au km du client
 *    (sinon celui des réglages) ; destination = lieu de la presta, ou dépôt du client avec un véhicule de la boîte ;
 *  - TVA 21 % sur la prestation et le trajet ; forfaits repas et frais refacturés au montant TTC, sans TVA ajoutée.
 */

/** TVA appliquée à la prestation et au trajet (%) */
export const PRESTA_VAT = 21;
/** seuil de la franchise kilométrique par défaut (km, sur l'aller) */
export const DEFAULT_FREE_KM = 50;
/** heures comprises dans le forfait journée par défaut */
export const DEFAULT_DAY_HOURS = 8;

/** Règles d'un client complétées par les valeurs par défaut (résultat de effectiveRules). */
export type EffectivePrestaRules = ClientPrestaRules & {
  rateMode: PrestaRateMode;
  travel: PrestaTravelMode;
  freeKm: number;
  dayHours: number;
  billing: PrestaBilling;
};

export const DEFAULT_PRESTA_RULES: EffectivePrestaRules = {
  rateMode: 'forfait', travel: 'aucun', freeKm: DEFAULT_FREE_KM, dayHours: DEFAULT_DAY_HOURS, billing: 'presta', roundMinutes: 60,
  // frais payés à mon nom : soumis à la TVA (art. 26 du Code de la TVA), TVA comprise dans le montant du ticket
  parkingVat: 'comprise', expenseVat: 'comprise',
};
/** Prestas figées avant la TVA des frais (version 118) : frais sans TVA, comme à leur validation. */

/** Ligne de facture d'une presta (montants HT ; frais : montant TTC avec tva 0). */
export interface PrestaLine {
  /** nature de la ligne, pour l'affichage ou la facture */
  kind: 'jour' | 'heures_sup' | 'libre' | 'trajet' | 'repas' | 'frais';
  libellé: string;
  quantité: number;
  unité: 'jour' | 'h' | 'km' | 'forfait';
  prixUnitaire: number;
  totalHT: number;
  /** 21 : prestation et trajet ; 0 : frais refacturés tels quels */
  tva: 21 | 0;
  /** jour concerné (AAAA-MM-JJ), si la ligne porte sur un jour */
  date?: string;
  /** frais : identifiant du frais de la presta (pour le retirer depuis le récapitulatif) */
  ref?: string;
}

export interface PrestaTotals {
  lignes: PrestaLine[];
  /** total des lignes soumises à TVA (prestation + trajet + parking refacturé avec TVA) */
  baseHT: number;
  /** dont prestation (jours, heures sup., montant libre) et trajet (le reste : parking avec TVA) */
  prestationHT: number;
  trajetHT: number;
  /** total HT de la facture : base soumise à TVA + frais (non soumis) */
  totalHT: number;
  /** TVA (21 % de baseHT) */
  tva: number;
  /** forfaits repas + frais sans TVA : montants TTC refacturés tels quels */
  frais: number;
  /** totalHT + tva */
  totalTTC: number;
  /** heures prestées au total, heures sup. et km facturés */
  heures: number;
  heuresSup: number;
  km: number;
}

const hm = (s: string | undefined): number | null => {
  const m = /^(\d{1,2}):(\d{2})/.exec(s || '');
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};

/**
 * Heures prestées d'une journée : `hours` si saisi, sinon fin − début − pause (une fin avant le début = le lendemain).
 * Arrondi à 2 décimales, jamais négatif.
 */
export function prestaDayHours(day: Pick<PrestaDay, 'hours' | 'start' | 'end' | 'breakMinutes'>, roundMinutes = 0): number {
  if (day.hours != null && Number.isFinite(day.hours)) return roundHours(Math.max(0, day.hours), roundMinutes);
  const a = hm(day.start), b = hm(day.end);
  if (a == null || b == null) return 0;
  const span = b > a ? b - a : b < a ? b + 1440 - a : 0;
  return roundHours(Math.max(0, span - (day.breakMinutes || 0)) / 60, roundMinutes);
}

/** Arrondi des heures prestées au pas du client (minutes), au plus proche : 15 → 9 h 50 = 9,75 h ; 60 → 9 h 50 = 10 h. 0 = exact. */
export function roundHours(hours: number, roundMinutes = 0): number {
  if (!roundMinutes || roundMinutes <= 0) return round2(hours);
  const step = roundMinutes / 60;
  return round2(Math.round(round2(hours) / step + 1e-9) * step);
}

/** Libellé de l'arrondi : « au quart d'heure », « à l'heure »… */
export function roundLabel(roundMinutes = 0): string {
  return roundMinutes === 15 ? 'au quart d\'heure' : roundMinutes === 30 ? 'à la demi-heure' : roundMinutes === 60 ? 'à l\'heure' : roundMinutes ? `à ${roundMinutes} min` : 'exact';
}

/**
 * Km facturés pour une distance ALLER donnée et un nombre d'allers-retours :
 *  - aucun : 0 ;
 *  - complet : aller × 2 × trips ;
 *  - franchise : max(0, aller − freeKm) × 2 × trips (freeKm par défaut 50).
 */
export function billedTravelKm(oneWayKm: number, rule: Pick<ClientPrestaRules, 'travel' | 'freeKm'>, trips = 1): number {
  const km = Math.max(0, oneWayKm || 0), n = Math.max(0, trips);
  if (rule.travel === 'complet') return round2(km * 2 * n);
  if (rule.travel === 'franchise') return round2(Math.max(0, km - (rule.freeKm ?? DEFAULT_FREE_KM)) * 2 * n);
  return 0;
}

const defined = <T extends object>(o: T | undefined): Partial<T> =>
  Object.fromEntries(Object.entries(o || {}).filter(([, v]) => v !== undefined && v !== null && v !== '')) as Partial<T>;

/** Règles effectives d'une presta : valeurs par défaut ← règles du client ← surcharges de la presta. */
export function effectiveRules(
  contact: Pick<Contact, 'prestaRules'> | undefined, presta?: Pick<Prestation, 'rules'> & Partial<Pick<Prestation, 'frozen'>>, settings?: Pick<Settings, 'presta'>,
): EffectivePrestaRules {
  // presta validée : ses tarifs figés (plus les changements faits ensuite sur la presta elle-même)
  if (presta?.frozen) {
    const { at: _at, ...frozen } = presta.frozen;
    return { ...DEFAULT_PRESTA_RULES, ...defined(frozen), ...defined(presta.rules) };
  }
  // valeurs par défaut < paramètres généraux (Mes prestations) < fiche du client < presta
  return { ...DEFAULT_PRESTA_RULES, ...defined(generalRules(settings)), ...defined(contact?.prestaRules), ...defined(presta?.rules) };
}

/**
 * Tarifs à figer à la validation : règles du client et paramètres généraux de maintenant, prix au km compris
 * (les surcharges propres à la presta restent dans presta.rules). Sans le dépôt ni les mots d'agenda.
 */
export function freezeRules(contact: Pick<Contact, 'prestaRules'> | undefined, settings?: Pick<Settings, 'presta'>, at = new Date().toISOString()): ClientPrestaRules & { at: string } {
  const r = effectiveRules(contact, undefined, settings);
  const { agendaKeywords: _k, ...keep } = r;
  return { ...defined(keep), perKm: prestaPerKm(r, settings), at };
}

/** Règles générales (Paramètres › Mes prestations), sans ce qui n'a de sens que pour un client (dépôt, mots d'agenda). */
export function generalRules(settings?: Pick<Settings, 'presta'>): ClientPrestaRules {
  const { depotAddress: _d, depotKm: _k, agendaKeywords: _a, ...rest } = settings?.presta?.defaultRules || {};
  return rest;
}

/** Prix au km HT : celui du client (ou de la presta), sinon celui des réglages « Mes prestations », sinon 0. */
export function prestaPerKm(rules: Pick<ClientPrestaRules, 'perKm'>, settings?: Pick<Settings, 'presta'>): number {
  return rules.perKm ?? settings?.presta?.perKm ?? 0;
}

/**
 * Destination du trajet (le départ est toujours le domicile, Settings.presta.homeAddress) : le lieu de la presta,
 * ou le dépôt du client quand j'ai conduit un véhicule de la boîte (case de la presta, ou du jour s'il est donné).
 * `address` peut être vide (lieu ou dépôt non renseigné) ; `km` = distance aller connue pour cette destination.
 */
export function travelDestination(
  presta: Pick<Prestation, 'companyVehicle' | 'location' | 'oneWayKm'>, rules: Pick<ClientPrestaRules, 'depotAddress' | 'depotKm'>,
  day?: Pick<PrestaDay, 'companyVehicle' | 'oneWayKm'>,
): { kind: 'lieu' | 'depot'; address: string; km: number | undefined } {
  const vehicle = day?.companyVehicle ?? presta.companyVehicle ?? false;
  const km = day?.oneWayKm ?? (vehicle ? rules.depotKm : presta.oneWayKm);
  return vehicle ? { kind: 'depot', address: rules.depotAddress || '', km } : { kind: 'lieu', address: presta.location || '', km };
}

const fmt = (n: number) => String(round2(n)).replace('.', ',');
const dateFr = (d: string) => (/^\d{4}-\d{2}-\d{2}/.test(d) ? `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}` : d);

/** Libellé clair du trajet d'un jour : « Déplacement 12/12/2026 : 2 × (80 − 50) km » (× N allers-retours). */
function travelLabel(date: string, oneWayKm: number, rules: EffectivePrestaRules, trips: number, depot: boolean) {
  const calc = rules.travel === 'franchise' ? `2 × (${fmt(oneWayKm)} − ${fmt(rules.freeKm)}) km` : `2 × ${fmt(oneWayKm)} km`;
  return `Déplacement${date ? ' ' + dateFr(date) : ''}${depot ? ' (dépôt)' : ''} : ${trips > 1 ? `${trips} allers-retours × ` : ''}${calc}`;
}

/** Prix HT d'un frais refacturé : montant ÷ 1,21 si la TVA est comprise dans le ticket, sinon le montant. */
/** Plus aucun frais à 0 % : l'ancien choix « débours (sans TVA) » vaut « TVA comprise ». */
const vatMode = (v?: PrestaParkingVat): 'comprise' | 'en_plus' => (v === 'en_plus' ? 'en_plus' : 'comprise');
const vatPrice = (amount: number, vat: PrestaParkingVat) => (vatMode(vat) === 'comprise' ? amount / (1 + PRESTA_VAT / 100) : amount);

const line = (l: Omit<PrestaLine, 'totalHT'>): PrestaLine => ({ ...l, prixUnitaire: round2(l.prixUnitaire), totalHT: round2(l.quantité * l.prixUnitaire) });

/** Étapes proposées pour un jour (le champ accepte aussi un texte libre). */
export const DAY_STEPS = ['Montage', 'Répétition', 'Presta', 'Démontage'];
/** Étapes d'un jour : « Montage + Presta » → ['Montage', 'Presta']. */
export const stepsOf = (label?: string) => (label || '').split('+').map((x) => x.trim()).filter(Boolean);
/** Ajoute ou retire une étape (les étapes proposées gardent leur ordre, un texte libre reste devant). */
export function toggleStep(label: string | undefined, k: string): string {
  const cur = stepsOf(label);
  const next = cur.includes(k) ? cur.filter((x) => x !== k) : [...cur, k];
  const free = next.filter((x) => !DAY_STEPS.includes(x));
  return [...free, ...DAY_STEPS.filter((x) => next.includes(x))].join(' + ');
}

/** Titre d'un jour sur la facture : « Lundi 15/12/2026 — Montage ». */
export function prestaDayTitle(d: Pick<PrestaDay, 'date' | 'label'>): string {
  const w = /^\d{4}-\d{2}-\d{2}/.test(d.date) ? new Date(`${d.date.slice(0, 10)}T12:00`).toLocaleDateString('fr-BE', { weekday: 'long' }) : '';
  const day = `${w ? w[0].toUpperCase() + w.slice(1) + ' ' : ''}${dateFr(d.date)}`;
  return d.label?.trim() ? `${day} — ${d.label.trim()}` : day;
}

/**
 * Lignes et totaux d'une presta.
 * `rules` : règles effectives (effectiveRules(contact, presta)) ; `settings` : pour le prix au km par défaut.
 * Lignes regroupées par jour : pour chaque jour, la prestation (forfait ou heures), ses heures sup., son trajet,
 * son forfait repas et les frais datés de ce jour ; montant libre en tête ; frais sans date (ou d'un autre jour) à la fin.
 */
export function prestaTotals(
  presta: Pick<Prestation, 'days' | 'freeAmount' | 'expenses' | 'companyVehicle' | 'location' | 'oneWayKm'>,
  rules: EffectivePrestaRules, settings?: Pick<Settings, 'presta'>,
): PrestaTotals {
  const lignes: PrestaLine[] = [];
  const days = [...(presta.days || [])].sort((a, b) => a.date.localeCompare(b.date));
  const hoursOf = days.map((d) => prestaDayHours(d, rules.roundMinutes));
  const heures = round2(hoursOf.reduce((a, h) => a + h, 0));
  let heuresSup = 0;
  let km = 0;
  const perKm = prestaPerKm(rules, settings);
  const meal = rules.mealAllowance || 0;
  // taux des heures sup. : celui de la règle, sinon le taux horaire, sinon le forfait ramené à l'heure
  const otRate = rules.overtimeRate ?? rules.hourlyRate ?? (rules.dayHours > 0 ? (rules.dayRate || 0) / rules.dayHours : 0);
  const expenses = (presta.expenses || []).filter((e) => e.amount);
  const expenseLine = (e: PrestaExpense) => {
    const base = PRESTA_EXPENSE_LABELS[e.type] || 'Frais';
    const vat = e.type === 'parking' ? rules.parkingVat : rules.expenseVat;
    return line({ kind: 'frais', libellé: e.label ? `${base} : ${e.label}` : base, quantité: 1, unité: 'forfait', prixUnitaire: vatPrice(e.amount, vatMode(vat)), tva: PRESTA_VAT, date: e.date, ref: e.id });
  };
  const mealVat = vatMode(rules.expenseVat);

  if (rules.rateMode === 'libre') {
    lignes.push(line({ kind: 'libre', libellé: 'Prestation', quantité: 1, unité: 'forfait', prixUnitaire: presta.freeAmount || 0, tva: PRESTA_VAT }));
  }
  const used = new Set<string>();
  days.forEach((d, i) => {
    const when = dateFr(d.date);
    // prestation du jour
    if (rules.rateMode === 'horaire') {
      lignes.push(line({ kind: 'jour', libellé: `Prestation ${when}`, quantité: hoursOf[i], unité: 'h', prixUnitaire: rules.hourlyRate || 0, tva: PRESTA_VAT, date: d.date }));
    } else if (rules.rateMode !== 'libre') {
      lignes.push(line({ kind: 'jour', libellé: `Forfait journée ${when} (${fmt(rules.dayHours)} h comprises)`, quantité: 1, unité: 'jour', prixUnitaire: rules.dayRate || 0, tva: PRESTA_VAT, date: d.date }));
      const ot = round2(Math.max(0, hoursOf[i] - rules.dayHours));
      if (ot > 0) {
        heuresSup += ot;
        lignes.push(line({ kind: 'heures_sup', libellé: `Heures supplémentaires ${when} (au-delà de ${fmt(rules.dayHours)} h)`, quantité: ot, unité: 'h', prixUnitaire: otRate, tva: PRESTA_VAT, date: d.date }));
      }
    }
    // trajet du jour
    if (rules.travel !== 'aucun') {
      const trips = d.trips ?? 1;
      const dest = travelDestination(presta, rules, d);
      const billed = billedTravelKm(dest.km || 0, rules, trips);
      if (billed > 0) {
        km += billed;
        lignes.push(line({ kind: 'trajet', libellé: travelLabel(d.date, dest.km || 0, rules, trips, dest.kind === 'depot'), quantité: billed, unité: 'km', prixUnitaire: perKm, tva: PRESTA_VAT, date: d.date }));
      }
    }
    // forfait repas du jour (sauf day.meal === false), refacturé TTC sans TVA
    if (meal > 0 && d.meal !== false) lignes.push(line({ kind: 'repas', libellé: `Forfait repas ${when}`, quantité: 1, unité: 'jour', prixUnitaire: vatPrice(meal, mealVat), tva: PRESTA_VAT, date: d.date }));
    // frais (parking, repas, autre) de ce jour : montant TTC tel quel
    if (used.has(d.date)) return;
    used.add(d.date);
    for (const e of expenses) if (e.date === d.date) lignes.push(expenseLine(e));
  });
  // frais sans date, ou datés d'un jour qui n'est pas dans la presta
  for (const e of expenses) if (!e.date || !used.has(e.date)) lignes.push(expenseLine(e));
  heuresSup = round2(heuresSup);

  const sum = (f: (l: PrestaLine) => boolean) => round2(lignes.filter(f).reduce((a, l) => a + l.totalHT, 0));
  const baseHT = sum((l) => l.tva > 0);
  const trajetHT = sum((l) => l.kind === 'trajet');
  const frais = sum((l) => l.tva === 0);
  const tva = round2(baseHT * PRESTA_VAT / 100);
  const totalHT = round2(baseHT + frais);
  const fraisTVA = sum((l) => (l.kind === 'frais' || l.kind === 'repas') && l.tva > 0);
  return { lignes, baseHT, prestationHT: round2(baseHT - trajetHT - fraisTVA), trajetHT, totalHT, tva, frais, totalTTC: round2(totalHT + tva), heures, heuresSup, km: round2(km) };
}

/** Fin effective d'une presta (AAAA-MM-JJTHH:MM) : la plus tardive entre `end` et la fin du dernier jour. */
export function prestaEnd(presta: Pick<Prestation, 'end' | 'days'>): string {
  let end = presta.end || '';
  for (const d of presta.days || []) {
    const a = hm(d.start), b = hm(d.end);
    // fin avant le début : le lendemain ; sans heure de fin : toute la journée
    let e = `${d.date}T${d.end && b != null ? d.end.slice(0, 5) : '23:59'}`;
    if (a != null && b != null && b < a) {
      const n = new Date(`${d.date}T00:00`); n.setDate(n.getDate() + 1);
      e = `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, '0')}-${String(n.getDate()).padStart(2, '0')}T${d.end!.slice(0, 5)}`;
    }
    if (e > end) end = e;
  }
  return end;
}

/**
 * Statut d'une presta à l'instant `now` : une presta « planifiee » dont la fin est passée devient « a_completer ».
 * Les autres statuts ne changent pas. (À appeler au démarrage / périodiquement, puis enregistrer si différent.)
 */
export function statusAfterEnd(presta: Pick<Prestation, 'status' | 'end' | 'days'>, now: Date = new Date()): PrestaStatus {
  if (presta.status !== 'planifiee') return presta.status;
  const end = prestaEnd(presta);
  if (!end) return presta.status;
  const t = new Date(end.length <= 10 ? `${end}T23:59` : end).getTime();
  return Number.isFinite(t) && t < now.getTime() ? 'a_completer' : presta.status;
}

/** Groupe de prestas à facturer ensemble (une facture). */
export interface PrestaInvoiceGroup {
  /** clé stable : « contactId|presta|<id presta> » ou « contactId|mois|AAAA-MM » */
  key: string;
  contactId: string;
  contact?: Contact;
  mode: PrestaBilling;
  /** mois des prestas (AAAA-MM), d'après leur début */
  month: string;
  prestas: Prestation[];
}

/**
 * Prestas prêtes à facturer (statut « completee », avec un client), regroupées selon le mode de facturation du
 * client : une facture par presta, ou un récap par client et par mois (mois du début de la presta).
 * `month` (AAAA-MM) : seulement les prestas de ce mois. Tri : mois, puis client, puis début.
 */
export function prestasToInvoice(prestas: Prestation[], contacts: Contact[], month?: string, settings?: Pick<Settings, 'presta'>): PrestaInvoiceGroup[] {
  const byId = new Map(contacts.map((c) => [c.id, c]));
  const groups = new Map<string, PrestaInvoiceGroup>();
  const list = prestas
    .filter((p) => p.status === 'completee' && p.contactId && (!month || p.start.slice(0, 7) === month))
    .sort((a, b) => a.start.localeCompare(b.start));
  for (const p of list) {
    const contact = byId.get(p.contactId!);
    const mode = effectiveRules(contact, undefined, settings).billing;
    const m = p.start.slice(0, 7);
    const key = mode === 'mois' ? `${p.contactId}|mois|${m}` : `${p.contactId}|presta|${p.id}`;
    const g = groups.get(key) ?? { key, contactId: p.contactId!, contact, mode, month: m, prestas: [] };
    g.prestas.push(p);
    groups.set(key, g);
  }
  return [...groups.values()].sort((a, b) => a.month.localeCompare(b.month)
    || (a.contact?.company || '').localeCompare(b.contact?.company || '', 'fr')
    || a.prestas[0].start.localeCompare(b.prestas[0].start));
}

/* ---------------------------------------------------------------- lieux connus */

const normPlace = (s: string | undefined) => (s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/**
 * Adresse complète d'un lieu donné par son seul nom (« La Sucrerie ») : un contact de type lieu (Lieux) dont le nom
 * correspond, ou est contenu dans le texte saisi. Renvoie undefined si aucun lieu connu n'a d'adresse.
 */
export function knownPlaceAddress(location: string | undefined, contacts: Pick<Contact, 'type' | 'company' | 'address' | 'postalCode' | 'city'>[]): { name: string; address: string } | undefined {
  const loc = normPlace(location);
  if (loc.length < 3) return undefined;
  let best: { name: string; address: string; len: number } | undefined;
  for (const c of contacts) {
    if (c.type !== 'lieu' || !c.address?.trim()) continue;
    const name = normPlace(c.company);
    if (name.length < 3 || !(loc === name || ` ${loc} `.includes(` ${name} `))) continue;
    if (!best || name.length > best.len) best = { name: c.company || '', address: [c.address, [c.postalCode, c.city].filter(Boolean).join(' ')].filter(Boolean).join(', '), len: name.length };
  }
  return best && { name: best.name, address: best.address };
}

/** Km aller déjà connus pour ce lieu : la presta la plus récente au même lieu (hors véhicule de la boîte). */
export function pastKm(location: string | undefined, prestas: Pick<Prestation, 'id' | 'location' | 'oneWayKm' | 'companyVehicle' | 'start'>[], exceptId?: string): { km: number; start: string } | undefined {
  const loc = normPlace(location);
  if (!loc) return undefined;
  const hit = prestas
    .filter((x) => x.id !== exceptId && !x.companyVehicle && x.oneWayKm != null && x.oneWayKm > 0 && normPlace(x.location) === loc)
    .sort((a, b) => b.start.localeCompare(a.start))[0];
  return hit && { km: hit.oneWayKm!, start: hit.start };
}

/** Le lieu (contact de type lieu) dont le nom correspond au texte saisi, adresse connue ou pas. */
export function findPlace<C extends Pick<Contact, 'type' | 'company'>>(location: string | undefined, contacts: C[]): C | undefined {
  const loc = normPlace(location);
  if (loc.length < 3) return undefined;
  return contacts.filter((c) => c.type === 'lieu' && normPlace(c.company).length >= 3 && (loc === normPlace(c.company) || ` ${loc} `.includes(` ${normPlace(c.company)} `)))
    .sort((a, b) => normPlace(b.company).length - normPlace(a.company).length)[0];
}

/** Jours (AAAA-MM-JJ) où a lieu la presta : ses journées saisies, sinon la période prévue (62 jours au plus). */
export function prestaDates(p: Pick<Prestation, 'days' | 'start' | 'end'>): string[] {
  if (p.days?.length) return Array.from(new Set(p.days.map((d) => d.date))).sort();
  const a = p.start.slice(0, 10), b = (p.end || p.start).slice(0, 10);
  const out: string[] = [];
  const d = new Date(`${a}T12:00`);
  const iso = (x: Date) => `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
  for (let i = 0; i < 62 && iso(d) <= b; i++) { out.push(iso(d)); d.setDate(d.getDate() + 1); }
  return out.length ? out : [a];
}
