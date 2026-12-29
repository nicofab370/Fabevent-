/**
 * Infos de facturation d'un client professionnel : ce qu'une facture à une entreprise doit porter
 * (dénomination, adresse complète, n° de TVA du client — art. 5 de l'AR n° 1 TVA), vérifié à la création d'une facture.
 */
import type { Contact } from './types';
import { bceNumber } from './lookup';
import { countryCode } from './ubl';

/** formes juridiques courantes (Belgique, France, Pays-Bas, Luxembourg, Allemagne, Royaume-Uni…) */
const LEGAL_FORM = /(^|[\s(,.])(srl|sprl|sprlu|sa|nv|bv|bvba|asbl|vzw|aisbl|ivzw|scrl|sc|cv|cvba|snc|scs|sca|scomm|comm\.?v|sas|sasu|sarl|eurl|sàrl|gmbh|ag|ug|ltd|llc|inc|plc|spa|sl)\.?($|[\s),.])/i;

/** Client professionnel : choix de la fiche, sinon n° de TVA, n° d'entreprise, identifiant Peppol ou forme juridique dans le nom. */
export function isProClient(c: Pick<Contact, 'clientKind' | 'vatNumber' | 'siret' | 'peppolId' | 'company' | 'vatRegime'>): boolean {
  if (c.clientKind) return c.clientKind === 'pro';
  return !!(c.vatNumber?.trim() || c.siret?.trim() || c.peppolId?.trim()) || c.vatRegime === 'autoliquidation' || LEGAL_FORM.test(c.company || '');
}

export type BillingField = 'company' | 'address' | 'postalCode' | 'city' | 'vatNumber';
export interface BillingGap { field: BillingField; text: string }

/** Ce qui manque (ou est faux) sur la fiche d'un client professionnel pour le facturer ; [] = complet, ou particulier. */
export function billingGaps(c: Contact): BillingGap[] {
  if (!isProClient(c)) return [];
  const out: BillingGap[] = [];
  const empty = (v?: string) => !v || !v.trim();
  if (empty(c.company)) out.push({ field: 'company', text: 'Dénomination (nom de la société)' });
  if (empty(c.address)) out.push({ field: 'address', text: 'Adresse (rue et numéro)' });
  if (empty(c.postalCode)) out.push({ field: 'postalCode', text: 'Code postal' });
  if (empty(c.city)) out.push({ field: 'city', text: 'Ville' });
  const be = countryCode(c.country) === 'BE';
  if (empty(c.vatNumber)) {
    // client hors UE : pas toujours de n° de TVA
    if (c.vatRegime !== 'hors_ue') out.push({ field: 'vatNumber', text: 'N° de TVA du client' });
  } else if (be && /^(BE)?[\s.\d-]+$/i.test(c.vatNumber!.trim()) && !bceNumber(c.vatNumber)) {
    out.push({ field: 'vatNumber', text: `N° de TVA « ${c.vatNumber!.trim()} » invalide (BE + 10 chiffres, ex. BE0417.497.106)` });
  }
  return out;
}
