import { peppolLocked } from './peppolState';
import { balanceDue, depositsToDeduct } from './invoicing';
import { db, DEFAULT_DOC_STYLE, getSettings, nextNumber, nextSeriesNumber, resumeNumberingAt } from './db';
import { newToken } from './mailer';
import type { Contact, CustomField, Project, Doc, DocSnapshot, DocType, Lang, ProjectStatus, Settings, SnapshotSub, VatRegime } from './types';
import { FRANCHISE_MENTIONS, VAT_MENTIONS_I18N } from './i18n';
import { DEFAULT_VAT_MENTIONS, structuredCommunication } from './payment';
import { DISCOUNT_PARTS, DOC_LABELS, INVOICE_TYPES, VENUE_INFO_LABELS, type DiscountPart, type VenueInfo } from './types';
import { contentsText } from './codes';
import { categoryLabel, categoryTree } from './categories';
import { deptOf, ownAddress, placeAddress, placeLinks, placeName, projectPerson, spotOf } from './places';
import { vatOf, crewAmount, crewCostProfile, crewWindow, factorFor, lineDays, lineTotal, round2, save, sortPeriods } from './utils';

const PREFIX: Record<DocType, 'D' | 'F' | 'AV' | 'BS' | 'FR' | 'RP' | 'CT'> = {
  devis: 'D', facture: 'F', acompte: 'F', avoir: 'AV', rappel: 'RP', bon_sortie: 'BS', feuille_route: 'FR', contrat: 'CT',
};

/** Taux et mention selon le régime de TVA du projet (ou, à défaut, du client). */
function vatFor(regime: VatRegime, s: Settings, lang: Lang = 'fr'): { rate: number; mention?: string } {
  // franchise des petites entreprises : aucune TVA, mention légale propre au régime
  if (s.company?.vatFranchise) return { rate: 0, mention: FRANCHISE_MENTIONS[lang] };
  if (regime === 'normal') return { rate: s.vatRate };
  if (lang !== 'fr') return { rate: 0, mention: VAT_MENTIONS_I18N[lang][regime] };
  return { rate: 0, mention: s.vatMentions?.[regime] || DEFAULT_VAT_MENTIONS[regime] };
}

/** Clé de variable d'un champ personnalisé : « Repas fourni » → repas_fourni */
export function fieldKey(label: string): string {
  return label.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
}

interface DocOptions {
  /** acompte : pourcentage du total TTC du projet */
  percent?: number;
  /** acompte / avoir : montant HT fixe (prioritaire sur percent) */
  amountHT?: number;
  /** avoir : facture d'origine */
  invoiceId?: string;
  /** facture partielle : uniquement ces salles */
  subIds?: string[];
  note?: string;
  /** libellé de la ligne d'acompte (ex. moment de facturation) */
  label?: string;
  /** matériel sans prix par article, seulement le total de chaque catégorie */
  priceMode?: 'categories';
}

/** Contacts utiles sur place : interlocuteur du client (ou son service) et contacts du lieu. */
async function contactsFor(client: Contact | undefined, project: { venueId?: string; spotId?: string; contactPersonId?: string; contactPerson?: string; departmentId?: string }) {
  const out: NonNullable<DocSnapshot['contacts']> = [];
  if (client) {
    const person = projectPerson(client, project);
    const dept = deptOf(client, project.departmentId);
    out.push({
      role: 'Client', name: person?.name || dept?.name || [client.firstName, client.lastName].filter(Boolean).join(' ') || client.company,
      detail: [person?.role, client.company !== person?.name ? client.company : '', dept && person ? dept.name : ''].filter(Boolean).join(' · ') || undefined,
      phone: person?.phone || dept?.phone || client.phone, email: person?.email || dept?.email || client.email,
    });
  }
  const venue = project.venueId ? await db.contacts.get(project.venueId) : undefined;
  if (venue) {
    const spot = spotOf(venue, project.spotId);
    const persons = (venue.persons || []).filter((p) => p.phone || p.email);
    if (persons.length) for (const p of persons.slice(0, 3)) out.push({ role: 'Lieu', name: p.name, detail: [p.role, placeName(venue, spot)].filter(Boolean).join(' · '), phone: p.phone, email: p.email });
    else if (venue.phone || venue.email) out.push({ role: 'Lieu', name: placeName(venue, spot), phone: venue.phone, email: venue.email });
  }
  return out.length ? out : undefined;
}

/** Construit une photo figée du projet à l'instant T. */
async function buildSnapshot(projectId: string, type: DocType, only?: { include?: string[]; exclude?: string[] }): Promise<DocSnapshot> {
  const s = await getSettings();
  const project = await db.projects.get(projectId);
  if (!project) throw new Error('Projet introuvable');
  const [client, allContacts, subs, lines, crew, vas, people, vehicles, equipment] = await Promise.all([
    project.clientId ? db.contacts.get(project.clientId) : undefined,
    db.contacts.toArray(),
    db.subprojects.where({ projectId }).sortBy('order'),
    db.lines.where({ projectId }).toArray(),
    db.crew.where({ projectId }).toArray(),
    db.vehicleAssignments.where({ projectId }).toArray(),
    db.people.toArray(),
    db.vehicles.toArray(),
    db.equipment.toArray(),
  ]);
  const pMap = new Map(people.map((p) => [p.id, p]));
  const cMap = new Map(allContacts.map((c) => [c.id, c]));
  const allCats = await db.categories.toArray();
  const catMap = new Map(allCats.map((c) => [c.id, c]));
  const catRank = new Map(categoryTree(allCats).map((x, i) => [x.cat.id, i]));
  const vMap = new Map(vehicles.map((v) => [v.id, v]));
  const eMap = new Map(equipment.map((e) => [e.id, e]));
  const isQuote = type === 'devis';
  const isPacking = type === 'bon_sortie' || type === 'feuille_route';
  // franchise des petites entreprises : exonéré sur tous les documents
  const regime: VatRegime = s.company?.vatFranchise ? 'exonere' : project.vatRegime || client?.vatRegime || 'normal';
  const lang: Lang = project.language || client?.language || 'fr';
  const { rate: vatRate, mention: vatMention } = vatFor(regime, s, lang);

  const venueC = project.venueId ? await db.contacts.get(project.venueId) : undefined;
  // lignes enfants d'un kit : le prix du kit les inclut, on ne les met pas en double sur le document
  const lineIds = new Set(lines.map((l) => l.id));
  const kitLineIds = new Set(lines.filter((l) => !l.parentLineId && l.equipmentId && eMap.get(l.equipmentId)?.isKit).map((l) => l.id));
  const snapSubs: SnapshotSub[] = subs
    .filter((sp) => sp.status !== 'annule' && (!only?.include || only.include.includes(sp.id)) && !only?.exclude?.includes(sp.id))
    .map((sp) => {
      const groupName = new Map((sp.groups || []).map((g) => [g.id, g.name]));
      const groupRank = new Map((sp.groups || []).map((g, i) => [g.id, i]));
      const eq = kitsTogether(lines
        .filter((l) => l.subprojectId === sp.id && (isQuote || isPacking || !l.optional))
        .sort((a, b) => a.order - b.order))
        .map((l) => {
          const e = l.equipmentId ? eMap.get(l.equipmentId) : undefined;
          const perPiece = e?.kind === 'vente';
          const days = lineDays(l, sp);
          const own = l.periodIds?.length ? (sp.periods || []).filter((p) => l.periodIds!.includes(p.id)).map((p) => p.name).join(', ') : '';
          return {
            name: l.name,
            code: e?.code,
            qty: l.qty,
            unitPrice: l.unitPrice,
            days: perPiece ? 1 : days,
            factor: perPiece ? 1 : l.factor ?? factorFor(days, s, e?.factorGroupId),
            discount: l.discount,
            total: lineTotal(l, days, s, perPiece, e?.factorGroupId),
            ledger: (() => { const id = e?.ledger || catMap.get(e?.categoryId || '')?.ledger || s.ledgerDefaults?.[perPiece ? 'vente' : 'location']; return id ? s.ledgers?.find((x) => x.id === id)?.code : undefined; })(),
            origin: e?.originCountry, weight: e?.weight,
            vatRate: regime === 'normal' && e?.vatRate !== undefined ? e.vatRate : undefined,
            optionGroup: l.optional ? (l.optionGroup?.trim() || undefined) : undefined,
            optId: l.id,
            kid: !!(l.parentLineId && (kitLineIds.has(l.parentLineId) || (l.kitPart && !l.unitPrice && lineIds.has(l.parentLineId)))),
            group: (l.groupId && groupName.get(l.groupId)) || l.group,
            groupSort: l.groupId ? groupRank.get(l.groupId) : undefined,
            category: (e?.categoryId && categoryLabel(allCats, e.categoryId)) || undefined,
            catSort: e?.categoryId ? catRank.get(e.categoryId) : undefined,
            optional: !!l.optional,
            unit: perPiece ? 'pièce' as const : 'jour' as const,
            remark: (isPacking ? l.internalRemark || l.remark : l.remark) || undefined,
            contents: isPacking && e?.contents?.length ? contentsText(e) : undefined,
            periods: own || undefined,
          };
        });
      const cr = crew
        .filter((c) => c.subprojectId === sp.id)
        .sort((a, b) => a.start.localeCompare(b.start))
        .map((c) => {
          const a = crewAmount(c, s, project.travelMinutes, crewCostProfile(c, c.personId ? pMap.get(c.personId) : undefined));
          const [dep, back] = crewWindow(c, project.travelMinutes);
          const p = c.personId ? pMap.get(c.personId) : undefined;
          return {
            function: c.function, person: c.final === false ? (p ? 'à confirmer' : undefined) : p?.name, phone: c.final === false ? undefined : p?.phone, start: c.start, end: c.end, days: a.unit === 'jour' ? a.qty : 0, rate: c.rate, total: a.billed,
            billable: c.billable, unit: a.unit, hours: a.unit === 'heure' ? a.hours : undefined, overtime: a.overtime || undefined,
            departure: dep !== c.start ? dep : undefined, back: back !== c.end ? back : undefined,
          };
        });
      const vh = vas
        .filter((v) => v.subprojectId === sp.id)
        .map((v) => ({
          name: vMap.get(v.vehicleId)?.name || 'Véhicule',
          plate: vMap.get(v.vehicleId)?.plate,
          driver: v.driverId ? pMap.get(v.driverId)?.name : undefined,
          start: v.start, end: v.end, price: v.price, billable: v.billable, km: v.km || undefined, trips: v.km ? v.trips : undefined,
        }));
      const subtotal = round2(
        eq.filter((l) => !l.optional).reduce((a, l) => a + l.total, 0) +
        cr.filter((c) => c.billable).reduce((a, c) => a + c.total, 0) +
        vh.filter((v) => v.billable).reduce((a, v) => a + v.price, 0),
      );
      // créneaux masqués sur les documents du client (devis, factures) ou sur les documents internes (bon de sortie, feuille de route)
      const shown = (sp.periods || []).filter((p) => !(isPacking ? p.hideInternal : p.hideExternal));
      const periods = shown.length ? sortPeriods(shown).map(({ name, kind, start, end }) => ({ name, kind, start, end })) : undefined;
      // salle installée dans un endroit du lieu : nom de l'endroit, et son adresse si elle diffère
      const spot = spotOf(venueC, sp.spotId);
      const address = spot && ownAddress(spot) ? placeAddress(venueC, spot) : undefined;
      return { subId: sp.id, name: sp.name, venue: spot ? placeName(venueC, spot) : sp.venue || project.venue, address, start: sp.prepStart || sp.start, end: sp.returnEnd || sp.end, periods, equipment: eq, crew: cr, vehicles: vh, subtotal, ...(sp.prestaDays?.length ? { prestaDays: sp.prestaDays } : {}) };
    });

  // projet offert (gratuit) : tous les montants du document passent à 0
  if (project.free) for (const sp of snapSubs) {
    for (const l of sp.equipment) { l.unitPrice = 0; l.total = 0; }
    for (const c of sp.crew) { c.total = 0; c.billable = false; }
    for (const v of sp.vehicles) { v.price = 0; v.billable = false; }
    sp.subtotal = 0;
  }

  const costs = await db.costs.where({ projectId }).toArray();
  // les frais supplémentaires vont sur la facture finale, pas sur une facture partielle par salle
  // fournisseur en texte libre, ou nom du contact relié ; absent du document s'il est vide
  const extras: NonNullable<DocSnapshot['extras']> = only?.include || project.free ? [] : costs.filter((c) => c.billable && c.price).map((c) => ({
    label: c.label, qty: c.qty || 1, unitPrice: c.price!, total: round2((c.qty || 1) * c.price!),
    supplier: c.supplierName?.trim() || (c.supplierId ? cMap.get(c.supplierId)?.company?.trim() : '') || undefined,
    // taux propre au frais refacturé (ex. 0 % : frais refacturés TTC d'une facture « Mes prestations »), en TVA normale seulement
    ...(regime === 'normal' && c.billVatRate !== undefined ? { vatRate: c.billVatRate } : {}),
    // frais rattaché à une salle du document : affiché dans cette salle
    ...(c.subprojectId && snapSubs.some((sp) => sp.subId === c.subprojectId) ? { subId: c.subprojectId } : {}),
    ...(c.date ? { date: c.date } : {}),
  }));
  // remises sur une partie seulement (matériel, personnel, transport, frais), avant la remise globale
  const partBase: Record<DiscountPart, number> = {
    materiel: snapSubs.reduce((a, sp) => a + sp.equipment.filter((l) => !l.optional).reduce((b, l) => b + l.total, 0), 0),
    personnel: snapSubs.reduce((a, sp) => a + sp.crew.filter((c) => c.billable).reduce((b, c) => b + c.total, 0), 0),
    transport: snapSubs.reduce((a, sp) => a + sp.vehicles.filter((v) => v.billable).reduce((b, v) => b + v.price, 0), 0),
    frais: extras.reduce((a, x) => a + x.total, 0),
  };
  const partDiscounts = (Object.keys(DISCOUNT_PARTS) as DiscountPart[])
    .map((k) => ({ label: DISCOUNT_PARTS[k], pct: project.partDiscounts?.[k] || 0, amount: round2(partBase[k] * (project.partDiscounts?.[k] || 0) / 100) }))
    .filter((x) => x.pct > 0 && x.amount > 0);
  const partsTotal = round2(partDiscounts.reduce((a, x) => a + x.amount, 0));
  // assurance du matériel loué (sur les salles du document)
  const insPct = project.insurancePct ?? s.insurancePct ?? 0;
  const rentalHT = snapSubs.reduce((a, sp) => a + sp.equipment.filter((l) => !l.optional && l.unit === 'jour').reduce((b, l) => b + l.total, 0), 0);
  if (insPct > 0 && rentalHT > 0) extras.push({ label: `Assurance du matériel (${insPct} %)`, qty: 1, unitPrice: round2(rentalHT * insPct / 100), total: round2(rentalHT * insPct / 100) });
  const gross = round2(snapSubs.reduce((a, sp) => a + sp.subtotal, 0) + extras.reduce((a, x) => a + x.total, 0));
  const discountAmount = round2(partsTotal + (gross - partsTotal) * (project.discount || 0) / 100);
  const totalHT = round2(gross - discountAmount);
  const customFields = (s.customFields || []).filter((f) => f.entity === 'projet' || f.entity === 'contact').map((f) => {
    const v = f.entity === 'projet' ? project.custom?.[f.id] : client?.custom?.[f.id];
    return { key: fieldKey(f.label), label: f.label, value: v === undefined || v === '' ? '' : f.type === 'oui_non' ? (v ? 'Oui' : 'Non') : f.type === 'date' ? new Date(String(v)).toLocaleDateString('fr-FR') : String(v) };
  });
  // TVA par article : si des lignes ont un taux spécifique, la TVA est détaillée par taux (détail exigé sur une facture belge)
  const byRate = new Map<number, number>();
  const addRate = (rate: number, ht: number) => byRate.set(rate, round2((byRate.get(rate) || 0) + ht));
  for (const sp of snapSubs) {
    for (const l of sp.equipment) if (!l.optional) addRate(l.vatRate ?? vatRate, l.total);
    for (const c of sp.crew) if (c.billable) addRate(vatRate, c.total);
    for (const v of sp.vehicles) if (v.billable) addRate(vatRate, v.price);
  }
  for (const x of extras) addRate(x.vatRate ?? vatRate, x.total);
  const { vat: vatAll, breakdown } = vatOf(byRate, gross, totalHT, vatRate);
  const vatBreakdown: DocSnapshot['vatBreakdown'] = regime === 'normal' ? breakdown : undefined;
  const vat = regime === 'normal' ? vatAll : 0;
  const issued = new Date();
  const optionalTotal = round2(snapSubs.reduce((a, sp) => a + sp.equipment.filter((l) => l.optional).reduce((b, l) => b + l.total, 0), 0));
  return {
    company: s.company,
    client,
    project: { number: project.number, name: project.name, venue: project.venue, start: project.start, end: project.end, notes: project.notes, discount: project.discount, externalRef: project.externalRef },
    // projet « Mes prestations » : pas de salle vide (presta sans montant) sur le document
    subprojects: (project.tags || []).includes('Mes prestations') ? snapSubs.filter((sp) => sp.equipment.length || sp.crew.length || sp.vehicles.length || extras.some((x) => x.subId === sp.subId)) : snapSubs,
    extras: isPacking || !extras.length ? undefined : extras,
    totalHT, discountAmount, partDiscounts: partDiscounts.length ? partDiscounts : undefined, vatRate, vat, vatBreakdown, totalTTC: round2(totalHT + vat), vatRegime: regime, vatMention, lang, customFields,
    issuedAt: issued.toISOString(),
    validUntil: isQuote ? new Date(issued.getTime() + s.quoteValidityDays * 86400000).toISOString() : undefined,
    dueDate: INVOICE_TYPES.includes(type) ? new Date(issued.getTime() + (client?.paymentDays ?? s.paymentDays) * 86400000).toISOString() : undefined,
    venueNotes: isPacking ? await venueNotesFor(project, [project.spotId, ...subs.map((x) => x.spotId)].filter((x): x is string => !!x), s.customFields) : undefined,
    contacts: isPacking ? await contactsFor(client, project) : undefined,
    // factures, acomptes, avoirs, rappels : adressés au service et au contact de facturation de la société s'ils sont définis
    ...(() => {
      const billing = INVOICE_TYPES.includes(type) || type === 'rappel';
      const dept = billing && client?.billingDepartmentId ? deptOf(client, client.billingDepartmentId) : deptOf(client, project.departmentId);
      const bp = billing && client?.billingPersonId ? client.persons?.find((x) => x.id === client.billingPersonId) : undefined;
      return {
        department: dept,
        billingPerson: bp ? [bp.name, bp.role].filter(Boolean).join(', ') : undefined,
        contactEmail: bp?.email || (billing && client?.billingDepartmentId ? dept?.email : undefined) || projectPerson(client, project)?.email || deptOf(client, project.departmentId)?.email,
      };
    })(),
    notes: (() => { const n = (project.noteList || []).filter((x) => x.on.includes(type) && x.text.trim()).map(({ title, text }) => ({ title, text })); return n.length ? n : undefined; })(),
    deposit: project.deposit?.amount && project.deposit.status !== 'aucune' && (isQuote || type === 'facture' || type === 'bon_sortie') ? project.deposit : undefined,
    terms: (() => {
      // conditions générales + conditions supplémentaires du projet (ou de son type de projet), sur les devis
      const extraId = project.extraTermsId || s.projectTypes?.find((t) => t.name === project.typeName)?.termsId;
      const extra = (isQuote || type === 'contrat') && extraId ? s.extraTerms?.find((t) => t.id === extraId)?.text?.trim() : '';
      const base = s.terms?.trim() && (isQuote || type === 'contrat' || (s.termsOnInvoices && (type === 'facture' || type === 'acompte'))) ? s.terms : '';
      return [base, extra].filter(Boolean).join('\n\n') || undefined;
    })(),
    footer: s.footer,
    hidePrices: isPacking,
    free: project.free || undefined,
    template: { style: { ...DEFAULT_DOC_STYLE, ...s.templates?.style }, html: s.templates?.html, ...s.templates?.types?.[type] },
    optionalTotal: isQuote && optionalTotal ? optionalTotal : undefined,
  };
}

function simple(base: DocSnapshot, label: string, ht: number): DocSnapshot {
  const totalHT = round2(ht);
  const vat = round2(totalHT * base.vatRate / 100);
  return { ...base, subprojects: [], simpleLines: [{ label, ht: totalHT }], discountAmount: 0, totalHT, vat, totalTTC: round2(totalHT + vat), optionalTotal: undefined };
}

/**
 * Génère un NOUVEAU document. Les versions précédentes restent intactes.
 * - devis / bon de sortie / feuille de route : même numéro, version +1
 * - facture, acompte : numérotation continue F-…, avoir : AV-…
 */
export async function createDocument(projectId: string, type: DocType, opts: DocOptions = {}): Promise<Doc> {
  const projectDocs = await db.docs.where({ projectId }).toArray();
  // salles déjà facturées séparément (facture partielle non annulée par un avoir total)
  const fullyCredited = new Set(projectDocs.filter((d) => d.type === 'avoir').map((d) => {
    const inv = projectDocs.find((x) => x.number === d.snapshot.refNumber);
    return inv && Math.abs(d.snapshot.totalHT) >= Math.abs(inv.snapshot.totalHT) - 0.01 ? inv.number : '';
  }));
  const partials = projectDocs.filter((d) => d.type === 'facture' && d.subprojectIds?.length && !fullyCredited.has(d.number));
  const alreadyInvoiced = partials.flatMap((d) => d.subprojectIds || []);
  const only = type !== 'facture' ? undefined : opts.subIds?.length ? { include: opts.subIds.filter((x) => !alreadyInvoiced.includes(x)) } : alreadyInvoiced.length ? { exclude: alreadyInvoiced } : undefined;
  if (only?.include && !only.include.length) throw new Error('Ces sous-projets sont déjà facturés.');
  let snapshot = await buildSnapshot(projectId, type, only);
  if (type === 'facture' && partials.length && !opts.subIds?.length) {
    snapshot = { ...snapshot, partialInvoices: partials.map((d) => ({ number: d.number, rooms: d.snapshot.subprojects.map((x) => x.name), ht: d.snapshot.totalHT })) };
  }
  if (type === 'facture' && opts.subIds?.length) snapshot = { ...snapshot, partialRooms: snapshot.subprojects.map((x) => x.name) };

  if (type === 'facture') {
    // On déduit les acomptes déjà facturés (hors acomptes annulés par un avoir)
    // acomptes déjà facturés, moins ce qu'un avoir en a remboursé (un avoir partiel n'annule pas tout l'acompte)
    const deposits = depositsToDeduct(projectDocs);
    if (deposits.length) snapshot = { ...snapshot, deposits };
  }
  if (type === 'acompte') {
    const quote = projectDocs.filter((d) => d.type === 'devis').sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
    const baseHT = quote ? quote.snapshot.totalHT : snapshot.totalHT;
    const pct = opts.percent ?? 30;
    const ht = opts.amountHT ?? baseHT * pct / 100;
    const label = opts.label ? `${opts.label} — projet ${snapshot.project.number} ${snapshot.project.name}` : opts.amountHT != null
      ? `Acompte — projet ${snapshot.project.number} ${snapshot.project.name}`
      : `Acompte de ${pct} % — projet ${snapshot.project.number} ${snapshot.project.name}`;
    snapshot = { ...simple(snapshot, label, ht), refNumber: quote?.number };
  }
  if (type === 'avoir') {
    const inv = opts.invoiceId ? await db.docs.get(opts.invoiceId) : undefined;
    if (!inv) throw new Error('Facture d\'origine introuvable');
    const ht = -(opts.amountHT ?? inv.snapshot.totalHT);
    snapshot = {
      ...simple({ ...snapshot, vatRate: inv.snapshot.vatRate, vatRegime: inv.snapshot.vatRegime, vatMention: inv.snapshot.vatMention },
        `Avoir sur ${inv.type === 'acompte' ? "facture d'acompte" : 'facture'} ${inv.number}`, ht),
      refNumber: inv.number,
    };
  }
  if (type === 'rappel') {
    const inv = opts.invoiceId ? await db.docs.get(opts.invoiceId) : undefined;
    if (!inv) throw new Error('Facture introuvable');
    const st = await getSettings();
    const level = projectDocs.filter((d) => d.type === 'rappel' && d.snapshot.reminder?.invoiceNumber === inv.number).length + 1;
    const due = balanceDue(inv, projectDocs);
    snapshot = {
      ...inv.snapshot, subprojects: [], extras: undefined, deposits: undefined, optionalTotal: undefined, hidePrices: false,
      simpleLines: [{ label: `Facture ${inv.number} du ${new Date(inv.snapshot.issuedAt).toLocaleDateString('fr-FR')}`, ht: due }],
      totalHT: due, vat: 0, vatRate: 0, discountAmount: 0, totalTTC: due, vatMention: undefined,
      issuedAt: new Date().toISOString(), dueDate: new Date(Date.now() + (st.reminderDays ?? 10) * 86400000).toISOString(),
      refNumber: inv.number, template: snapshot.template,
      reminder: { level, invoiceNumber: inv.number, invoiceDate: inv.snapshot.issuedAt, invoiceDue: inv.snapshot.dueDate, amount: due },
      payment: inv.snapshot.payment,
    };
  }

  const previous = projectDocs.filter((d) => d.type === type);
  let number: string;
  let version = 1;
  if (!INVOICE_TYPES.includes(type) && previous.length) {
    const last = previous.reduce((a, b) => (a.version > b.version ? a : b));
    number = last.number;
    version = last.version + 1;
  } else {
    // série de numéros du type de projet (devis, factures), sinon la numérotation habituelle
    const st0 = await getSettings();
    const proj = await db.projects.get(projectId);
    // factures de mes prestations : leur propre série (le projet créé pour elles n'a pas de type)
    const seriesId = st0.projectTypes?.find((t) => t.name === proj?.typeName)?.seriesId
      || (proj?.tags?.includes('Mes prestations') ? st0.presta?.seriesId : undefined);
    const sr = seriesId ? st0.numberSeries?.find((x) => x.id === seriesId) : undefined;
    const kind = type === 'devis' ? 'devis' : type === 'contrat' ? 'contrat' : INVOICE_TYPES.includes(type) ? 'facture' : '';
    const draw = async () => (sr && kind && sr.types.includes(kind as 'devis' | 'facture' | 'contrat') ? await nextSeriesNumber(sr.id) : null) || await nextNumber(PREFIX[type]);
    number = await draw();
    // numérotation reprise plus bas (numéro de facture changé à la main) : on saute les numéros déjà pris
    if (INVOICE_TYPES.includes(type)) {
      const taken = new Set((await db.docs.filter((d) => INVOICE_TYPES.includes(d.type)).toArray()).map((d) => d.number));
      for (let i = 0; taken.has(number) && i < 1000; i++) number = await draw();
    }
  }
  // virement : communication structurée belge (ou numéro de facture)
  if ((type === 'facture' || type === 'acompte') && !snapshot.payment) {
    const st = await getSettings();
    snapshot = { ...snapshot, payment: st.structuredComm !== false ? { communication: structuredCommunication(number), structured: true } : { communication: number, structured: false } };
  }
  const project = await db.projects.get(projectId);
  // un devis émis fait passer le projet « en attente » de la réponse du client
  if (type === 'devis' && project && (project.status === 'demande' || project.status === 'brouillon')) await setStatusDeep(projectId, 'option');
  return save(db.docs, {
    projectId, type, number, version, status: 'brouillon', note: opts.note, contactPerson: snapshot.billingPerson || project?.contactPerson, snapshot,
    subprojectIds: type === 'facture' && only?.include ? only.include : undefined,
    // devis : lien public pour que le client accepte / refuse en ligne (public.php?d=…)
    publicToken: type === 'devis' ? newToken(24) : undefined,
    priceMode: opts.priceMode,
  });
}

/**
 * Met à jour un document encore en brouillon avec le contenu actuel du projet (matériel, équipe, transport, frais
 * ajoutés depuis) : même numéro, même communication de paiement. Pas pour une facture d'acompte, un avoir ou un rappel
 * (montants saisis), ni pour un document déjà envoyé.
 */
export async function refreshDocument(docId: string): Promise<Doc> {
  const doc = await db.docs.get(docId);
  if (!doc) throw new Error('Document introuvable');
  if (doc.status !== 'brouillon' || peppolLocked(doc)) throw new Error('Seul un brouillon peut être mis à jour.');
  if (!REFRESHABLE.includes(doc.type)) throw new Error('Ce type de document ne se met pas à jour depuis le projet.');
  const only = doc.subprojectIds?.length ? { include: doc.subprojectIds } : undefined;
  const fresh = await buildSnapshot(doc.projectId, doc.type, only);
  const snapshot: DocSnapshot = {
    ...fresh,
    payment: doc.snapshot.payment, partialInvoices: doc.snapshot.partialInvoices, partialRooms: doc.snapshot.partialRooms,
    deposits: doc.type === 'facture' ? depositsToDeduct(await db.docs.where({ projectId: doc.projectId }).toArray()) : undefined,
  };
  if (snapshot.deposits && !snapshot.deposits.length) delete snapshot.deposits;
  await db.docs.update(doc.id, { snapshot });
  return { ...doc, snapshot };
}

/** Documents qu'on peut mettre à jour depuis le projet tant qu'ils sont en brouillon. */
export const REFRESHABLE: DocType[] = ['devis', 'facture', 'bon_sortie', 'feuille_route', 'contrat'];

/** Change le statut du projet et de ses salles non annulées (sans autre effet). */
export async function setStatusDeep(projectId: string, status: ProjectStatus, onlyFrom?: ProjectStatus[]) {
  const p = await db.projects.get(projectId);
  if (!p || (onlyFrom && !onlyFrom.includes(p.status))) return;
  await db.projects.update(projectId, { status, updatedAt: new Date().toISOString(), ...(status === 'confirme' && !p.confirmedAt ? { confirmedAt: new Date().toISOString() } : {}) });
  await db.subprojects.where({ projectId }).modify((sp) => {
    if (sp.status !== 'annule' && (!onlyFrom || onlyFrom.includes(sp.status))) { sp.status = status; sp.updatedAt = new Date().toISOString(); }
  });
}

/** Infos pratiques et commentaires « feuille de route » du lieu, pour les documents de terrain. */
async function venueNotesFor(project: Project, spotIds: string[], fields: CustomField[] = []): Promise<{ label: string; text: string; url?: string; note?: string }[] | undefined> {
  const v = project.venueId ? await db.contacts.get(project.venueId) : undefined;
  // plans cliquables : le lieu, puis les champs « Lieu » du projet et du lieu (parking, entrée artistes…)
  const plans = placeLinks(project, v, spotOf(v, project.spotId), fields).map((l) => ({ label: l.label === 'Lieu' ? 'Plan du lieu' : l.label, text: l.text, url: l.url, note: l.note }));
  if (!v) return plans.length ? plans : undefined;
  const keys = Object.keys(VENUE_INFO_LABELS) as (keyof VenueInfo)[];
  const out: { label: string; text: string; url?: string; note?: string }[] = [...plans, ...keys.filter((k) => v.venueInfo?.[k]).map((k) => ({ label: VENUE_INFO_LABELS[k], text: v.venueInfo![k]! }))];
  // infos propres aux endroits utilisés par le projet (endroit principal et endroits des salles)
  for (const sp of v.spots || []) {
    if (!spotIds.includes(sp.id)) continue;
    if (ownAddress(sp)) out.push({ label: `${sp.name} — adresse`, text: placeAddress(v, sp) });
    for (const k of keys) if (sp.info?.[k]) out.push({ label: `${sp.name} — ${VENUE_INFO_LABELS[k]}`, text: sp.info[k]! });
  }
  for (const c of v.comments || []) if (c.onRoadmap) out.push({ label: c.important ? 'Remarque importante' : 'Remarque', text: c.text });
  return out.length ? out : undefined;
}

/**
 * Contenu d'un kit (et accessoires) juste sous sa ligne parente, quel que soit son numéro d'ordre
 * (pièces ajoutées plus tard, kit déplacé…) ; lignes dont le parent n'est pas là : à leur place.
 */
export function kitsTogether<T extends { id: string; parentLineId?: string }>(sorted: T[]): T[] {
  const ids = new Set(sorted.map((l) => l.id));
  const kids = new Map<string, T[]>();
  for (const l of sorted) if (l.parentLineId && ids.has(l.parentLineId) && l.parentLineId !== l.id) kids.set(l.parentLineId, [...(kids.get(l.parentLineId) || []), l]);
  const out: T[] = [];
  const seen = new Set<string>();
  const push = (l: T) => { if (seen.has(l.id)) return; seen.add(l.id); out.push(l); for (const k of kids.get(l.id) || []) push(k); };
  for (const l of sorted) if (!(l.parentLineId && ids.has(l.parentLineId))) push(l);
  for (const l of sorted) push(l); // boucles parent ↔ enfant : rien ne se perd
  return out;
}


/**
 * Changer le numéro d'une facture encore en brouillon (pas envoyée) : la numérotation reprend ensuite après ce numéro.
 * Refusé si le numéro est déjà pris par une autre facture, un acompte ou un avoir (numérotation sans doublon).
 */
export async function renumberDocument(docId: string, wanted: string): Promise<{ doc: Doc; resumed: boolean }> {
  const doc = await db.docs.get(docId);
  if (!doc) throw new Error('Document introuvable.');
  if (!INVOICE_TYPES.includes(doc.type)) throw new Error('Seules les factures, acomptes et avoirs se renumérotent.');
  if (doc.status !== 'brouillon' || peppolLocked(doc)) throw new Error('Facture déjà envoyée : son numéro ne change plus (crée un avoir puis une nouvelle facture).');
  const number = wanted.trim();
  if (!number) throw new Error('Numéro vide.');
  if (number.length > 30 || !/^[\w./-]+$/.test(number)) throw new Error('Numéro : lettres, chiffres et - / . _ seulement (30 caractères au plus).');
  if (number === doc.number) return { doc, resumed: false };
  const clash = await db.docs.filter((d) => d.id !== doc.id && INVOICE_TYPES.includes(d.type) && d.number === number).toArray().then((l) => l[0]);
  if (clash) throw new Error(`Le numéro ${number} est déjà pris (${DOC_LABELS[clash.type].toLowerCase()} du ${new Date(clash.createdAt).toLocaleDateString('fr-BE')}).`);
  const pay = doc.snapshot.payment;
  const payment = pay && (pay.structured ? { ...pay, communication: structuredCommunication(number) } : pay.communication === doc.number ? { ...pay, communication: number } : pay);
  const saved = await save(db.docs, { ...doc, number, snapshot: { ...doc.snapshot, payment } });
  return { doc: saved, resumed: await resumeNumberingAt(number) };
}
