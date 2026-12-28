import { db, getSettings, nextNumber } from './db';
import { createDocument } from './documents';
import { effectiveRules, prestaDayHours, prestaDayTitle, prestaEnd, prestaTotals, type PrestaLine } from './prestations';
import type { Contact, Doc, PrestaDay, Prestation, Settings } from './types';
import { round2, save, toLocalInput } from './utils';

/*
 * Facture de mes prestations (technicien freelance) : un projet FabEvent « Prestation technicien – client – mois »,
 * rempli comme un projet ordinaire (fillPrestaProject : équipe avec les horaires, transport, frais supplémentaires),
 * dans lequel on peut ajouter du matériel ; la facture est ensuite générée par createDocument, comme
 * n'importe quelle facture (numérotation, communication structurée, Peppol), puis les prestas passent « facturées ».
 */

/** Ligne de la facture d'un groupe de prestas (prestaId vide : ligne ajoutée à la main). */
export interface PrestaInvoiceLine extends Omit<PrestaLine, 'tva'> { prestaId: string; tva: number }

/** Ligne ajoutée à la main sur la facture (prix HT ; TVA 21, 6 ou 0 %). */
export interface ExtraInvoiceLine { label: string; qty: number; price: number; vat: number }

/** Taux de TVA proposés pour une ligne ajoutée à la main. */
export const EXTRA_VAT_RATES = [21, 6, 0];

const dateFr = (d: string) => (/^\d{4}-\d{2}-\d{2}/.test(d) ? `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}` : d);

/**
 * Lignes et totaux de la facture d'un groupe de prestas d'un même client : exactement les lignes de prestaTotals,
 * dans l'ordre des prestas. Avec plusieurs prestas (récap mensuel), chaque libellé est précédé du titre de sa presta.
 * La TVA est calculée sur la base totale (comme sur la facture) : elle peut différer d'1 cent de la somme des TVA par presta.
 */
export function prestaInvoiceLines(prestas: Prestation[], contact: Pick<Contact, 'prestaRules'> | undefined, settings?: Pick<Settings, 'presta'>, extras: ExtraInvoiceLine[] = []) {
  const sorted = [...prestas].sort((a, b) => a.start.localeCompare(b.start));
  const many = sorted.length > 1;
  const lignes: PrestaInvoiceLine[] = [];
  for (const p of sorted) {
    const t = prestaTotals(p, effectiveRules(contact, p, settings), settings);
    for (const l of t.lignes) {
      const prefix = many ? `${p.title || 'Prestation'} (${dateFr(p.start.slice(0, 10))}) — ` : '';
      lignes.push({ ...l, libellé: prefix + l.libellé, prestaId: p.id });
    }
  }
  for (const x of extras) {
    const qty = Number(x.qty) || 0, price = Number(x.price) || 0;
    if (!x.label.trim() && !price) continue;
    lignes.push({ kind: 'libre', libellé: x.label.trim() || 'Divers', quantité: qty, unité: 'forfait', prixUnitaire: price, totalHT: round2(qty * price), tva: Number(x.vat) || 0, prestaId: '' });
  }
  const sum = (f: (l: PrestaInvoiceLine) => boolean) => round2(lignes.filter(f).reduce((a, l) => a + l.totalHT, 0));
  const baseHT = sum((l) => l.tva > 0);
  const frais = sum((l) => l.tva === 0);
  const totalHT = round2(baseHT + frais);
  // TVA par taux, sur la base de chaque taux (comme la facture)
  const rates = Array.from(new Set(lignes.map((l) => l.tva).filter((r) => r > 0)));
  const tva = round2(rates.reduce((a, r) => a + round2(sum((l) => l.tva === r) * r / 100), 0));
  return { lignes, baseHT, frais, totalHT, tva, totalTTC: round2(totalHT + tva) };
}

/** Nom du projet de la facture : « Prestation technicien – Client – décembre 2026 » (récap) ou « – 12/12/2026 ». */
export function prestaInvoiceName(prestas: Prestation[], contact: Pick<Contact, 'company'> | undefined, monthly: boolean): string {
  const sorted = [...prestas].sort((a, b) => a.start.localeCompare(b.start));
  const first = sorted[0]?.start.slice(0, 10) || '';
  let when: string;
  if (monthly && first) {
    when = new Date(`${first.slice(0, 7)}-01T12:00`).toLocaleDateString('fr-BE', { month: 'long', year: 'numeric' });
  } else {
    const days = sorted.flatMap((p) => (p.days?.length ? p.days.map((d) => d.date) : [p.start.slice(0, 10)])).sort();
    const a = days[0] || first, b = days[days.length - 1] || first;
    when = a === b ? dateFr(a) : `${dateFr(a)} au ${dateFr(b)}`;
  }
  return ['Prestation technicien', contact?.company?.trim(), when].filter(Boolean).join(' – ');
}

/** Horaires d'un jour de presta : début et fin (AAAA-MM-JJTHH:MM), fin le lendemain si elle précède le début. */
function dayWindow(d: PrestaDay, hours: number): [string, string] {
  const st = d.start?.slice(0, 5) || '08:00';
  const a = `${d.date}T${st}`;
  let b: string;
  // heures saisies directement (prioritaires sur début/fin) : fin = début + heures + pause
  if (d.hours != null && d.hours > 0) b = toLocalInput(new Date(new Date(a).getTime() + (d.hours * 60 + (d.breakMinutes || 0)) * 60000));
  else if (d.end && d.end.slice(0, 5) !== st) {
    b = `${d.date}T${d.end.slice(0, 5)}`;
    if (b < a) b = toLocalInput(new Date(new Date(`${d.date}T${d.end.slice(0, 5)}`).getTime() + 86400000));
  } else b = toLocalInput(new Date(new Date(a).getTime() + Math.max(hours, 1) * 3600000));
  return [a, b];
}

/** Véhicule utilisé pour les trajets facturés de mes prestations (créé au besoin, sans forfait journalier). */
export const PRESTA_VEHICLE_ID = 'vehicule-prestations';
async function prestaVehicle(): Promise<string> {
  if (!(await db.vehicles.get(PRESTA_VEHICLE_ID))) {
    await save(db.vehicles, { id: PRESTA_VEHICLE_ID, name: 'Véhicule personnel', dailyPrice: 0, notes: 'Trajets facturés de mes prestations (prix au km selon le client).' });
  }
  return PRESTA_VEHICLE_ID;
}

/** Moi, le technicien des prestas : affecté aux postes (sinon « à pourvoir »), créé au besoin au nom de ma société. */
export const PRESTA_PERSON_ID = 'moi-prestations';
async function prestaPerson(settings: Settings): Promise<string> {
  if (!(await db.people.get(PRESTA_PERSON_ID))) {
    await save(db.people, { id: PRESTA_PERSON_ID, name: settings.company?.name?.trim() || 'Moi', dailyRate: 0, external: false, notes: 'Moi, pour mes prestations de technicien (factures « Mes prestations »).' });
  }
  return PRESTA_PERSON_ID;
}

/**
 * Remplit le projet d'une facture de prestas comme un projet ordinaire (on peut ensuite y ajouter du matériel),
 * une salle par jour presté (« Lundi 15/12/2026 — Montage », précédé du titre de la presta dans un récap) :
 *  - équipe : le poste « Technicien » du jour, avec les vrais horaires ; montant figé selon les règles du client
 *    (forfait journée + heures sup. du jour, ou heures × taux horaire) ;
 *  - transport : le trajet facturé du jour (km et prix au km) ;
 *  - frais du jour (forfait repas, parking, repas, autres frais ; refacturés TTC à 0 %, ou parking avec TVA selon le client),
 *    rangés dans la salle du jour.
 * Montant libre : une salle pour la presta. Frais sans date et lignes ajoutées à la main : frais supplémentaires, à la fin.
 */
async function fillPrestaProject(projectId: string, sorted: Prestation[], contact: Contact | undefined, settings: Settings, extras: ExtraInvoiceLine[]) {
  const many = sorted.length > 1;
  let costN = 0;
  const cost = (label: string, qty: number, price: number, total: number, vat: number, subprojectId?: string, mine = vat === 0) => save(db.costs, {
    id: `${projectId}-${String(++costN).padStart(3, '0')}`, projectId, label, qty, price, billable: true, billVatRate: vat,
    // frais avancés (parking, repas) : ce sont aussi mes coûts
    amount: mine ? total : 0, category: 'Mes prestations', ...(subprojectId ? { subprojectId } : {}),
  });
  const personId = await prestaPerson(settings);
  let order = 0;
  for (const p of sorted) {
    const rules = effectiveRules(contact, p, settings);
    const t = prestaTotals(p, rules, settings);
    const pEnd = prestaEnd(p) || p.end || p.start;
    const days = [...(p.days || [])].sort((a, b) => a.date.localeCompare(b.date));
    const hoursOf = days.map((d) => prestaDayHours(d, rules.roundMinutes));
    const prefix = many ? `${p.title || 'Prestation'} — ` : '';
    const notePrefix = many ? `${p.title || 'Prestation'} (${dateFr(p.start.slice(0, 10))}) — ` : '';
    // une salle par jour (créée à la première ligne de ce jour), une pour la presta (montant libre)
    const subs = new Map<string, string>();
    const subFor = async (i: number): Promise<string> => {
      const key = i >= 0 ? days[i].date : '';
      let id = subs.get(key);
      if (!id) {
        const [a, b] = i >= 0 ? dayWindow(days[i], hoursOf[i]) : [p.start, pEnd < p.start ? p.start : pEnd];
        const sub = await save(db.subprojects, {
          projectId, name: prefix + (i >= 0 ? prestaDayTitle(days[i]) : p.title || 'Prestation'), venue: p.location?.trim() || undefined,
          status: 'termine', start: a, end: b < a ? a : b, order: order++,
        });
        id = sub.id;
        subs.set(key, id);
      }
      return id;
    };
    // heures sup. du jour : ajoutées au poste du jour
    const otOf = new Map(t.lignes.filter((l) => l.kind === 'heures_sup' && l.date).map((l) => [l.date!, l]));
    for (const l of t.lignes) {
      if (l.kind === 'heures_sup') continue;
      const i = l.date ? days.findIndex((d) => d.date === l.date) : -1;
      const d = i >= 0 ? days[i] : undefined;
      if (l.kind === 'jour' && d) {
        const [a, b] = dayWindow(d, hoursOf[i]);
        const ot = otOf.get(d.date);
        const price = round2(l.totalHT + (ot?.totalHT || 0));
        if (!price) continue;
        await save(db.crew, {
          projectId, subprojectId: await subFor(i), billable: true, final: true, personId, function: 'Technicien', start: a, end: b,
          rateUnit: l.unité === 'h' ? 'heure' : 'jour', rate: l.prixUnitaire, fixedPrice: price,
          ...(l.unité === 'h' ? { fixedHours: l.quantité } : {}), ...(ot ? { fixedOvertime: ot.quantité } : {}),
          notes: notePrefix + l.libellé,
        });
      } else if (l.kind === 'libre') {
        if (!l.totalHT) continue;
        await save(db.crew, { projectId, subprojectId: await subFor(-1), billable: true, final: true, personId, function: 'Technicien', start: p.start, end: pEnd < p.start ? p.start : pEnd, rateUnit: 'jour', rate: l.totalHT, fixedPrice: l.totalHT, notes: notePrefix + l.libellé });
      } else if (l.kind === 'trajet') {
        if (!l.totalHT) continue;
        const [a, b] = d ? dayWindow(d, hoursOf[i]) : [p.start, pEnd];
        await save(db.vehicleAssignments, {
          projectId, subprojectId: await subFor(d ? i : -1), billable: true, driverId: personId, vehicleId: await prestaVehicle(),
          start: a, end: b, km: l.quantité, kmManual: true, perKm: l.prixUnitaire, trips: d?.trips ?? 1, price: l.totalHT, notes: notePrefix + l.libellé,
        });
      } else if (l.totalHT) {
        // forfait repas, parking, repas et autres frais : dans la salle du jour ; sans jour : frais supplémentaires
        await cost(d ? l.libellé : notePrefix + l.libellé, l.quantité, l.prixUnitaire, l.totalHT, l.tva, d ? await subFor(i) : undefined, true);
      }
    }
  }
  for (const x of extras) {
    const qty = Number(x.qty) || 0, price = Number(x.price) || 0;
    if (!price || !qty) continue;
    await cost(x.label.trim() || 'Divers', qty, price, round2(qty * price), Number(x.vat) || 0);
  }
}

/**
 * Crée la facture d'un groupe de prestas « complétées » d'un même client (une presta, ou le récap d'un mois) :
 * projet + lignes refacturées, facture (createDocument), puis prestas « facturées » liées à la facture.
 * Renvoie la facture (à ouvrir : /documents/:id).
 */
export async function createPrestaInvoice(prestaIds: string[], opts: { monthly?: boolean; extras?: ExtraInvoiceLine[] } = {}): Promise<Doc> {
  const prestas = (await db.prestations.bulkGet(prestaIds)).filter((p): p is Prestation => !!p);
  if (!prestas.length) throw new Error('Aucune prestation à facturer.');
  const contactId = prestas[0].contactId;
  if (!contactId) throw new Error('Choisis d\'abord le client de la prestation.');
  if (prestas.some((p) => p.contactId !== contactId)) throw new Error('Une facture ne peut regrouper que les prestations d\'un même client.');
  const done = prestas.find((p) => p.status === 'facturee');
  if (done) throw new Error(`« ${done.title} » est déjà facturée.`);
  const notReady = prestas.find((p) => p.status !== 'completee');
  if (notReady) throw new Error(`« ${notReady.title} » n'est pas encore complétée : enregistre d'abord le formulaire de fin de presta.`);

  const [contact, settings] = await Promise.all([db.contacts.get(contactId), getSettings()]);
  // plusieurs prestas du même mois : « décembre 2026 » ; sinon la période (du … au …)
  const monthly = opts.monthly ?? (prestas.length > 1 && new Set(prestas.map((p) => p.start.slice(0, 7))).size === 1);
  const inv = prestaInvoiceLines(prestas, contact, settings, opts.extras);
  if (!inv.lignes.some((l) => l.totalHT)) throw new Error('La facture serait vide : vérifie le tarif du client (forfait, taux horaire ou montant).');

  const sorted = [...prestas].sort((a, b) => a.start.localeCompare(b.start));
  const start = sorted[0].start;
  const end = sorted.map((p) => prestaEnd(p) || p.end).reduce((a, b) => (b > a ? b : a), sorted[0].end || start);
  // lieu du projet : seulement si toutes les prestas ont le même lieu (sinon une presta sans lieu reprendrait celui d'une autre)
  const locations = Array.from(new Set(sorted.map((p) => p.location?.trim() || '')));
  const project = await save(db.projects, {
    number: await nextNumber('P'), name: prestaInvoiceName(sorted, contact, monthly), clientId: contactId,
    status: 'termine', start, end: end < start ? start : end, discount: 0,
    vatRegime: contact?.vatRegime, externalRef: contact?.purchaseNumber, venue: locations.length === 1 && locations[0] ? locations[0] : undefined,
    tags: ['Mes prestations'],
    notes: sorted.map((p) => `${dateFr(p.start.slice(0, 10))} · ${p.title}${p.location ? ` · ${p.location}` : ''}`).join('\n'),
  });
  await fillPrestaProject(project.id, sorted, contact, settings, opts.extras || []);
  const doc = await createDocument(project.id, 'facture');
  if (Math.abs(doc.snapshot.totalHT - inv.totalHT) > 0.005) {
    throw new Error(`Le total de la facture (${doc.snapshot.totalHT} € HT) diffère de celui des prestations (${inv.totalHT} € HT) : facture laissée en brouillon, vérifie-la.`);
  }
  const now = new Date().toISOString();
  await db.prestations.bulkPut(prestas.map((p) => ({ ...p, status: 'facturee' as const, docId: doc.id, updatedAt: now })));
  return doc;
}

/**
 * Défaire la facture de prestas : les prestas reviennent « complétées » (à facturer), prêtes pour une nouvelle facture.
 *  - facture encore en brouillon (pas envoyée) : elle est supprimée, avec le projet créé pour elle s'il ne sert à rien
 *    d'autre (le serveur garde toutes les versions : récupérable) ;
 *  - facture déjà envoyée ou payée : une facture envoyée ne s'efface pas (numérotation, comptabilité) → un avoir
 *    total l'annule, puis les prestas reviennent à facturer.
 * Renvoie l'avoir créé, le cas échéant (à ouvrir / envoyer au client).
 */
export async function undoPrestaInvoice(docId: string): Promise<{ credit?: Doc; prestas: number }> {
  const doc = await db.docs.get(docId);
  const prestas = (await db.prestations.where('status').equals('facturee').toArray()).filter((p) => p.docId === docId);
  let credit: Doc | undefined;
  if (doc && doc.status === 'brouillon') {
    await db.docs.delete(doc.id);
    const project = await db.projects.get(doc.projectId);
    const others = await db.docs.where({ projectId: doc.projectId }).count();
    if (project && !others && (project.tags || []).includes('Mes prestations')) {
      await db.costs.where({ projectId: project.id }).delete();
      await db.crew.where({ projectId: project.id }).delete();
      await db.vehicleAssignments.where({ projectId: project.id }).delete();
      await db.subprojects.where({ projectId: project.id }).delete();
      await db.projects.delete(project.id);
    }
  } else if (doc) {
    credit = await createDocument(doc.projectId, 'avoir', { invoiceId: doc.id, note: `Annule la facture ${doc.number}.` });
  }
  const now = new Date().toISOString();
  await db.prestations.bulkPut(prestas.map((p) => { const n: Prestation = { ...p, status: 'completee', updatedAt: now }; delete n.docId; return n; }));
  return { credit, prestas: prestas.length };
}
