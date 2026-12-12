import { db, getSettings, nextNumber } from './db';
import { createDocument } from './documents';
import { effectiveRules, prestaEnd, prestaTotals, type PrestaLine } from './prestations';
import type { Contact, Doc, Prestation, Settings } from './types';
import { round2, save } from './utils';

/*
 * Facture de mes prestations (technicien freelance) : un projet FabEvent « Prestation technicien – client – mois »
 * porte une ligne refacturée (ProjectCost) par ligne de prestaTotals, avec son taux de TVA (21 % prestation et
 * trajet, 0 % frais et forfait repas refacturés TTC) ; la facture est ensuite générée par createDocument, comme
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
  const locations = Array.from(new Set(sorted.map((p) => p.location?.trim()).filter((x): x is string => !!x)));
  const project = await save(db.projects, {
    number: await nextNumber('P'), name: prestaInvoiceName(sorted, contact, monthly), clientId: contactId,
    status: 'termine', start, end: end < start ? start : end, discount: 0,
    vatRegime: contact?.vatRegime, externalRef: contact?.purchaseNumber, venue: locations.length === 1 ? locations[0] : undefined,
    tags: ['Mes prestations'],
    notes: sorted.map((p) => `${dateFr(p.start.slice(0, 10))} · ${p.title}${p.location ? ` · ${p.location}` : ''}`).join('\n'),
  });
  await save(db.subprojects, { projectId: project.id, name: 'Principal', venue: project.venue, status: 'termine', start: project.start, end: project.end, order: 0 });
  // une ligne refacturée par ligne de la presta ; identifiants triables : l'ordre des lignes est gardé sur la facture
  let i = 0;
  for (const l of inv.lignes) {
    if (!l.totalHT) continue;
    await save(db.costs, {
      id: `${project.id}-${String(++i).padStart(3, '0')}`, projectId: project.id, label: l.libellé,
      qty: l.quantité, price: l.prixUnitaire, billable: true, billVatRate: l.tva,
      // frais avancés (parking, repas) : ce sont aussi mes coûts ; la prestation, elle, ne coûte rien
      amount: l.tva === 0 ? l.totalHT : 0, category: 'Mes prestations',
    });
  }
  const doc = await createDocument(project.id, 'facture');
  if (Math.abs(doc.snapshot.totalHT - inv.totalHT) > 0.005) {
    throw new Error(`Le total de la facture (${doc.snapshot.totalHT} € HT) diffère de celui des prestations (${inv.totalHT} € HT) : facture laissée en brouillon, vérifie-la.`);
  }
  // pas de salle vide sur la facture ; les lignes sont présentées comme la prestation, pas comme des « frais supplémentaires »
  const snapshot = { ...doc.snapshot, subprojects: doc.snapshot.subprojects.filter((sp) => sp.equipment.length || sp.crew.length || sp.vehicles.length), extrasTitle: 'Prestations' };
  await db.docs.update(doc.id, { snapshot });
  const now = new Date().toISOString();
  await db.prestations.bulkPut(prestas.map((p) => ({ ...p, status: 'facturee' as const, docId: doc.id, updatedAt: now })));
  return { ...doc, snapshot };
}
