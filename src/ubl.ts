/**
 * Export Peppol BIS Billing 3.0 (UBL 2.1) d'une facture, facture d'acompte ou avoir.
 * Le fichier XML produit est à déposer chez ton point d'accès Peppol.
 */
import type { CompanyInfo, Contact, Doc } from './types';
import { escHtml as esc, fmtHours, orderedSubprojects, round2 } from './utils';

const amt = (n: number) => round2(n).toFixed(2);
const day = (iso?: string) => (iso || new Date().toISOString()).slice(0, 10);

const COUNTRIES: Record<string, string> = { belgique: 'BE', belgium: 'BE', france: 'FR', luxembourg: 'LU', 'pays-bas': 'NL', netherlands: 'NL', allemagne: 'DE', suisse: 'CH' };
function countryCode(v?: string, fallback = 'BE'): string {
  if (!v) return fallback;
  const t = v.trim();
  if (/^[A-Za-z]{2}$/.test(t)) return t.toUpperCase();
  return COUNTRIES[t.toLowerCase()] || fallback;
}

/**
 * Identifiant Peppol utilisable, quelle que soit la façon dont il a été tapé :
 *  - « 0208:0123456789 » tel quel ;
 *  - « BE0123456789 », « BE 0123.456.789 », « 0123456789 » ou « 123456789 » → 0208 (numéro d'entreprise belge) ;
 *  - 14 chiffres → 0009 (SIRET, France) ;
 *  - rien de tapé : déduit du numéro de TVA belge (en Belgique, l'identifiant Peppol est 0208 + le numéro d'entreprise).
 */
export function normalizePeppolId(peppolId?: string, vatNumber?: string): string | undefined {
  const raw = (peppolId || '').trim();
  const m = raw.match(/^(\d{4})\s*:\s*(.+)$/);
  if (m) return `${m[1]}:${m[2].replace(/[\s.]/g, '')}`;
  const be = (v: string) => {
    const t = v.replace(/[\s.\-/]/g, '').toUpperCase();
    const d = t.match(/^(?:BE)?(\d{9,10})$/);
    return d ? '0208:' + d[1].padStart(10, '0') : undefined;
  };
  if (raw) {
    const t = raw.replace(/[\s.\-]/g, '');
    if (/^\d{14}$/.test(t)) return '0009:' + t;
    return be(raw);
  }
  return vatNumber ? be(vatNumber) : undefined;
}

function endpoint(peppolId?: string, vatNumber?: string): { scheme: string; id: string } | null {
  const v = normalizePeppolId(peppolId, vatNumber);
  const m = v?.match(/^(\d{4}):(.+)$/);
  return m ? { scheme: m[1], id: m[2] } : null;
}

export type PeppolIssue = { text: string; where: 'company' | 'client' | 'project' };

/** Informations manquantes pour Peppol, avec l'endroit où les remplir (lien dans la fenêtre d'avertissement) */
export function peppolIssues(doc: Doc): PeppolIssue[] {
  const s = doc.snapshot;
  const out: PeppolIssue[] = [];
  if (!endpoint(s.company.peppolId, s.company.vatNumber)) out.push({ where: 'company', text: s.company.peppolId
    ? `Ton identifiant Peppol « ${s.company.peppolId} » n'est pas reconnu (Paramètres → Ma société), ex. 0208:0123456789`
    : "Ton identifiant Peppol (Paramètres → Ma société), ex. 0208:0123456789, ou ton numéro de TVA belge" });
  if (!s.company.vatNumber) out.push({ where: 'company', text: 'Ton numéro de TVA (Paramètres)' });
  if (!s.client) out.push({ where: 'project', text: 'Un client sur le projet' });
  else if (!endpoint(s.client.peppolId, s.client.vatNumber)) out.push({ where: 'client', text: s.client.peppolId
    ? `L'identifiant Peppol « ${s.client.peppolId} » du client « ${s.client.company} » n'est pas reconnu (Contacts → fiche du client), ex. 0208:0123456789`
    : `L'identifiant Peppol ou le numéro de TVA du CLIENT « ${s.client.company} » (Contacts → fiche du client ; ce n'est pas ton identifiant des Paramètres). Un particulier sans numéro de TVA ne reçoit pas de facture Peppol.` });
  if (s.vatRegime === 'autoliquidation' && !s.client?.vatNumber) out.push({ where: s.client ? 'client' : 'project', text: 'Le numéro de TVA du client (obligatoire en autoliquidation)' });
  return out;
}

export function peppolProblems(doc: Doc): string[] {
  return peppolIssues(doc).map((i) => i.text);
}

function party(p: { name: string; peppolId?: string; vatNumber?: string; street?: string; city?: string; postalCode?: string; country: string }) {
  const ep = endpoint(p.peppolId, p.vatNumber);
  return `<cac:Party>
      ${ep ? `<cbc:EndpointID schemeID="${esc(ep.scheme)}">${esc(ep.id)}</cbc:EndpointID>` : ''}
      <cac:PostalAddress>
        ${p.street ? `<cbc:StreetName>${esc(p.street)}</cbc:StreetName>` : ''}
        ${p.city ? `<cbc:CityName>${esc(p.city)}</cbc:CityName>` : ''}
        ${p.postalCode ? `<cbc:PostalZone>${esc(p.postalCode)}</cbc:PostalZone>` : ''}
        <cac:Country><cbc:IdentificationCode>${p.country}</cbc:IdentificationCode></cac:Country>
      </cac:PostalAddress>
      ${p.vatNumber ? `<cac:PartyTaxScheme><cbc:CompanyID>${esc(p.vatNumber.replace(/[\s.]/g, ''))}</cbc:CompanyID><cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme></cac:PartyTaxScheme>` : ''}
      <cac:PartyLegalEntity><cbc:RegistrationName>${esc(p.name)}</cbc:RegistrationName></cac:PartyLegalEntity>
    </cac:Party>`;
}

function supplier(c: CompanyInfo) {
  return party({ name: c.name, peppolId: c.peppolId, vatNumber: c.vatNumber, street: c.street, city: c.city, postalCode: c.postalCode, country: countryCode(c.country) });
}
function customer(c: Contact | undefined, supplierCountry: string) {
  // adresse de facturation du client si elle est différente de l'adresse principale
  const a = c?.billingAddress?.address ? c.billingAddress : c;
  return party({
    name: c?.company || 'Client', peppolId: c?.peppolId, vatNumber: c?.vatNumber, street: a?.address, city: a?.city,
    postalCode: a?.postalCode, country: countryCode(a?.country || c?.country, supplierCountry),
  });
}

interface Line { name: string; qty: number; total: number; /** taux de TVA de la ligne quand il diffère du taux du document */ rate?: number }

/** Lignes facturables avec montants nets (positifs pour un avoir). */
function collectLines(doc: Doc, sign: number): Line[] {
  const s = doc.snapshot;
  if (s.simpleLines?.length) return s.simpleLines.map((l) => ({ name: l.label, qty: 1, total: sign * l.ht }));
  const out: Line[] = [];
  for (const sp of orderedSubprojects(doc)) {
    for (const l of sp.equipment) if (!l.optional && (!l.kid || l.total)) out.push({ name: `${l.name}${l.unit === 'pièce' ? '' : ` (${l.days} j)`} — ${sp.name}`, qty: l.qty, total: l.total, rate: l.vatRate });
    for (const c of sp.crew) if (c.billable) out.push({ name: `${c.function} (${c.unit === 'heure' ? fmtHours(c.hours || 0) : `${c.days} j`}) — ${sp.name}`, qty: c.unit === 'heure' ? (c.hours || 0) : c.days, total: c.total });
    for (const v of sp.vehicles) if (v.billable) out.push({ name: `Transport ${v.name} — ${sp.name}`, qty: 1, total: v.price });
  }
  for (const x of s.extras || []) out.push({ name: x.label, qty: x.qty, total: x.total, rate: x.vatRate });
  return out.filter((l) => l.total !== 0 || l.qty !== 0);
}

export function buildUbl(doc: Doc): string {
  const s = doc.snapshot;
  const isCredit = doc.type === 'avoir';
  const sign = isCredit ? -1 : 1;
  const root = isCredit ? 'CreditNote' : 'Invoice';
  const lineTag = isCredit ? 'CreditNoteLine' : 'InvoiceLine';
  const qtyTag = isCredit ? 'CreditedQuantity' : 'InvoicedQuantity';
  // catégorie de TVA EN 16931 : S normal, AE autoliquidation, E exonéré, G export hors UE, Z taux zéro
  const regime = s.vatRegime || 'normal';
  const cat = regime === 'autoliquidation' ? 'AE' : regime === 'exonere' ? 'E' : regime === 'hors_ue' ? 'G' : s.vatRate > 0 ? 'S' : 'Z';
  const exCode = cat === 'AE' ? 'VATEX-EU-AE' : cat === 'G' ? 'VATEX-EU-G' : '';
  const exemption = ['AE', 'E', 'G'].includes(cat)
    ? `${exCode ? `<cbc:TaxExemptionReasonCode>${exCode}</cbc:TaxExemptionReasonCode>` : ''}<cbc:TaxExemptionReason>${esc(s.vatMention || 'Exonération de TVA')}</cbc:TaxExemptionReason>` : '';
  // une ligne à 0 % dans une facture au régime normal (ex. frais refacturés) : catégorie Z, pas S (BR-S-05)
  const catFor = (rate: number) => (cat === 'S' && !rate ? 'Z' : cat);
  const taxCatFor = (rate: number) => `<cac:TaxCategory><cbc:ID>${catFor(rate)}</cbc:ID><cbc:Percent>${rate}</cbc:Percent>${exemption}<cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme></cac:TaxCategory>`;
  const taxCat = taxCatFor(s.vatRate);
  const lines = collectLines(doc, sign);
  const lineSum = round2(lines.reduce((a, l) => a + l.total, 0));
  const allowance = round2(sign * s.discountAmount);
  const totalHT = round2(sign * s.totalHT);
  const vat = round2(sign * s.vat);
  const ttc = round2(sign * s.totalTTC);
  const prepaid = round2((s.deposits || []).reduce((a, d) => a + d.ttc, 0));
  // remise du document par taux de TVA (EN 16931 : la base de chaque taux = ses lignes moins ses remises)
  const allowances = s.vatBreakdown?.length
    ? s.vatBreakdown.map((b) => ({ rate: b.rate, amount: round2(lines.filter((l) => (l.rate ?? s.vatRate) === b.rate).reduce((a, l) => a + l.total, 0) - sign * b.ht) })).filter((a) => Math.abs(a.amount) > 0.004)
    : allowance ? [{ rate: s.vatRate, amount: allowance }] : [];
  const allowanceTotal = round2(allowances.reduce((a, x) => a + x.amount, 0));
  const typeCode = isCredit ? '381' : doc.type === 'acompte' ? '386' : '380';

  const xmlLines = lines.map((l, i) => {
    // quantité réelle si le prix unitaire tombe juste, sinon 1 × montant (validation EN 16931)
    const unit = l.qty ? round2(l.total / l.qty) : 0;
    const exact = l.qty > 0 && round2(unit * l.qty) === round2(l.total);
    const qty = exact ? l.qty : 1;
    const price = exact ? unit : l.total;
    return `  <cac:${lineTag}>
    <cbc:ID>${i + 1}</cbc:ID>
    <cbc:${qtyTag} unitCode="C62">${qty}</cbc:${qtyTag}>
    <cbc:LineExtensionAmount currencyID="EUR">${amt(l.total)}</cbc:LineExtensionAmount>
    <cac:Item>
      <cbc:Name>${esc((exact ? '' : `${l.qty} × `) + l.name).slice(0, 200)}</cbc:Name>
      <cac:ClassifiedTaxCategory><cbc:ID>${catFor(l.rate ?? s.vatRate)}</cbc:ID><cbc:Percent>${l.rate ?? s.vatRate}</cbc:Percent><cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme></cac:ClassifiedTaxCategory>
    </cac:Item>
    <cac:Price><cbc:PriceAmount currencyID="EUR">${amt(Math.abs(price))}</cbc:PriceAmount></cac:Price>
  </cac:${lineTag}>`;
  }).join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<${root} xmlns="urn:oasis:names:specification:ubl:schema:xsd:${root}-2"
  xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2"
  xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">
  <cbc:CustomizationID>urn:cen.eu:en16931:2017#compliant#urn:fdc:peppol.eu:2017:poacc:billing:3.0</cbc:CustomizationID>
  <cbc:ProfileID>urn:fdc:peppol.eu:2017:poacc:billing:01:1.0</cbc:ProfileID>
  <cbc:ID>${esc(doc.number)}</cbc:ID>
  <cbc:IssueDate>${day(s.issuedAt)}</cbc:IssueDate>
  ${!isCredit && s.dueDate ? `<cbc:DueDate>${day(s.dueDate)}</cbc:DueDate>` : ''}
  <cbc:${isCredit ? 'CreditNoteTypeCode' : 'InvoiceTypeCode'}>${typeCode}</cbc:${isCredit ? 'CreditNoteTypeCode' : 'InvoiceTypeCode'}>
  <cbc:DocumentCurrencyCode>EUR</cbc:DocumentCurrencyCode>
  <cbc:BuyerReference>${esc(s.project.number)}</cbc:BuyerReference>
  ${s.refNumber && isCredit ? `<cac:BillingReference><cac:InvoiceDocumentReference><cbc:ID>${esc(s.refNumber)}</cbc:ID></cac:InvoiceDocumentReference></cac:BillingReference>` : ''}
  <cac:AccountingSupplierParty>
    ${supplier(s.company)}
  </cac:AccountingSupplierParty>
  <cac:AccountingCustomerParty>
    ${customer(s.client, countryCode(s.company.country))}
  </cac:AccountingCustomerParty>
  ${!isCredit && s.company.iban ? `<cac:PaymentMeans>
    <cbc:PaymentMeansCode>58</cbc:PaymentMeansCode>
    <cbc:PaymentID>${esc(s.payment?.structured ? s.payment.communication.replace(/\D/g, '') : s.payment?.communication || doc.number)}</cbc:PaymentID>
    <cac:PayeeFinancialAccount><cbc:ID>${esc(s.company.iban.replace(/\s/g, ''))}</cbc:ID></cac:PayeeFinancialAccount>
  </cac:PaymentMeans>` : ''}
${allowances.map((a) => `  <cac:AllowanceCharge>
    <cbc:ChargeIndicator>false</cbc:ChargeIndicator>
    <cbc:AllowanceChargeReason>Remise</cbc:AllowanceChargeReason>
    <cbc:Amount currencyID="EUR">${amt(a.amount)}</cbc:Amount>
    ${taxCatFor(a.rate)}
  </cac:AllowanceCharge>`).join('\n')}
  <cac:TaxTotal>
    <cbc:TaxAmount currencyID="EUR">${amt(vat)}</cbc:TaxAmount>
    ${(s.vatBreakdown?.length
      ? s.vatBreakdown.map((b) => `    <cac:TaxSubtotal>
      <cbc:TaxableAmount currencyID="EUR">${amt(sign * b.ht)}</cbc:TaxableAmount>
      <cbc:TaxAmount currencyID="EUR">${amt(sign * b.vat)}</cbc:TaxAmount>
      ${taxCatFor(b.rate)}
    </cac:TaxSubtotal>`).join('\n')
      : `    <cac:TaxSubtotal>
      <cbc:TaxableAmount currencyID="EUR">${amt(totalHT)}</cbc:TaxableAmount>
      <cbc:TaxAmount currencyID="EUR">${amt(vat)}</cbc:TaxAmount>
      ${taxCat}
    </cac:TaxSubtotal>`)}
  </cac:TaxTotal>
  <cac:LegalMonetaryTotal>
    <cbc:LineExtensionAmount currencyID="EUR">${amt(lineSum)}</cbc:LineExtensionAmount>
    <cbc:TaxExclusiveAmount currencyID="EUR">${amt(totalHT)}</cbc:TaxExclusiveAmount>
    <cbc:TaxInclusiveAmount currencyID="EUR">${amt(ttc)}</cbc:TaxInclusiveAmount>
    ${allowanceTotal ? `<cbc:AllowanceTotalAmount currencyID="EUR">${amt(allowanceTotal)}</cbc:AllowanceTotalAmount>` : ''}
    ${prepaid ? `<cbc:PrepaidAmount currencyID="EUR">${amt(prepaid)}</cbc:PrepaidAmount>` : ''}
    <cbc:PayableAmount currencyID="EUR">${amt(ttc - prepaid)}</cbc:PayableAmount>
  </cac:LegalMonetaryTotal>
${xmlLines}
</${root}>
`.replace(/\n\s*\n/g, '\n');
}

/**
 * Identifiants à jour pour l'export : un identifiant Peppol ou un numéro de TVA ajouté après la création de la
 * facture (fiche du client, Paramètres) est repris ; les montants et le reste du document restent figés.
 */
export function withLiveIds(doc: Doc, company: Pick<CompanyInfo, 'peppolId' | 'vatNumber'>, client?: Pick<Contact, 'peppolId' | 'vatNumber'>): Doc {
  const s = doc.snapshot;
  const pick = (live?: string, frozen?: string, liveVat?: string, frozenVat?: string) =>
    endpoint(frozen, frozenVat) ? frozen : endpoint(live, liveVat) ? live : frozen;
  return {
    ...doc,
    snapshot: {
      ...s,
      company: { ...s.company, vatNumber: s.company.vatNumber || company.vatNumber, peppolId: pick(company.peppolId, s.company.peppolId, company.vatNumber, s.company.vatNumber) },
      client: s.client && client ? { ...s.client, vatNumber: s.client.vatNumber || client.vatNumber, peppolId: pick(client.peppolId, s.client.peppolId, client.vatNumber, s.client.vatNumber) } : s.client,
    },
  };
}
