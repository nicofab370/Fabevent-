/**
 * Gabarits HTML des documents : variables {{groupe.nom}} et blocs {{bloc.xxx}}.
 * Les variables sont échappées ; les blocs sont du HTML généré par l'application.
 */
import type { Doc, DocHtml } from './types';
import { INVOICE_TYPES, VAT_REGIME_LABELS } from './types';
import { DOC_TITLES, docLang, tr } from './i18n';
import { epcPayload, qrSvg } from './payment';
import { escHtml as esc, fmtDate, money } from './utils';

export const DEFAULT_HTML: DocHtml = {
  header: `<div class="head">
  <div class="d-co">
    {{societe.logo}}
    <div class="d-co-name">{{societe.nom}}</div>
    <div class="pre muted">{{societe.adresse}}</div>
    <div class="muted">{{societe.telephone}}</div>
    <div class="muted">{{societe.email}}</div>
    <div class="muted d-small">{{societe.identifiants}}</div>
  </div>
  <div class="d-title">
    <h1>{{document.titre}}</h1>
    <div class="d-no">{{libelle.numero}} {{document.numero}} {{document.version}}</div>
  </div>
</div>
<div class="d-cards">
  <div class="d-card"><div class="d-lbl">{{libelle.client}}</div>{{client.bloc}}</div>
  <div class="d-card"><div class="d-lbl">{{libelle.projet}}</div>
    <strong>{{projet.nom}}</strong>
    <div class="muted">{{projet.numero}}</div>
    {{projet.reference_bloc}}
    <div>{{projet.debut}} → {{projet.fin}}</div>
    <div class="muted">{{projet.lieu}}</div>
  </div>
  <div class="d-card"><div class="d-lbl">{{libelle.document}}</div>
    <div>{{libelle.date}} : <strong>{{document.date}}</strong></div>
    {{document.infos}}
  </div>
</div>`,
  layout: `{{bloc.entete}}
{{bloc.introduction}}
{{bloc.notes}}
{{bloc.salles}}
{{bloc.frais}}
{{bloc.lignes_simples}}
{{bloc.options}}
{{bloc.totaux}}
{{bloc.caution}}
{{bloc.conclusion}}
{{bloc.signature}}
{{bloc.paiement}}
{{bloc.conditions}}
{{bloc.pied}}`,
  footer: `<div class="foot">{{societe.pied}}</div>`,
  css: '',
};

/** En-tête par défaut des versions précédentes : remplacé par le nouveau s'il n'a pas été modifié. */
const LEGACY_HEADER = `<div class="head">
  <div>
    {{societe.logo}}
    <div><strong>{{societe.nom}}</strong></div>
    <div class="pre">{{societe.adresse}}</div>
    <div>{{societe.telephone}}</div>
    <div>{{societe.email}}</div>
    <div class="muted">{{societe.identifiants}}</div>
  </div>
  <div class="box">
    <h1>{{document.titre}}</h1>
    <div>{{libelle.numero}} <strong>{{document.numero}}</strong> {{document.version}}</div>
    <div>{{libelle.date}} : {{document.date}}</div>
    {{document.infos}}
    <div style="margin-top:8px">{{client.bloc}}</div>
  </div>
</div>
<div>
  <strong>{{libelle.projet}} {{projet.numero}} — {{projet.nom}}</strong>
  {{projet.reference_bloc}}
  <div class="muted">{{projet.debut}} → {{projet.fin}} · {{projet.lieu}}</div>
</div>`;

/** Gabarit complet : valeurs par défaut, ancien en-tête standard remplacé par le nouveau. */
export function withDefaults(h?: Partial<DocHtml>): DocHtml {
  const out = { ...DEFAULT_HTML, ...h };
  const norm = (v: string) => v.replace(/\s+/g, ' ').trim();
  if (norm(out.header) === norm(LEGACY_HEADER)) out.header = DEFAULT_HTML.header;
  return out;
}

/** Catalogue affiché dans l'éditeur (liste cliquable). */
export const VARIABLE_GROUPS: { label: string; items: [string, string][] }[] = [
  { label: 'Société', items: [
    ['societe.nom', 'Nom'], ['societe.logo', 'Logo (image)'], ['societe.adresse', 'Adresse'], ['societe.telephone', 'Téléphone'],
    ['societe.email', 'Email'], ['societe.tva', 'N° TVA'], ['societe.numero_entreprise', "N° d'entreprise"], ['societe.identifiants', 'N° entreprise + TVA'],
    ['societe.iban', 'IBAN'], ['societe.bic', 'BIC'], ['societe.pied', 'Pied de page (Paramètres)'],
  ] },
  { label: 'Client', items: [
    ['client.nom', 'Nom / société'], ['client.contact', 'Personne de contact'], ['client.adresse', 'Adresse'], ['client.cp', 'Code postal'],
    ['client.ville', 'Ville'], ['client.service', 'Service du client'], ['client.tva', 'N° TVA'], ['client.email', 'Email'], ['client.telephone', 'Téléphone'], ['client.bloc', 'Bloc adresse complet'],
  ] },
  { label: 'Document', items: [
    ['document.titre', 'Titre'], ['document.type', 'Type'], ['document.numero', 'Numéro'], ['document.version', 'Version (v2…)'], ['document.date', "Date d'émission"],
    ['document.validite', 'Valable jusqu\'au'], ['document.echeance', 'Échéance'], ['document.reference', 'Référence (devis / facture liée)'], ['document.infos', 'Lignes validité / échéance / réf.'],
  ] },
  { label: 'Projet', items: [
    ['projet.nom', 'Nom'], ['projet.numero', 'Numéro'], ['projet.lieu', 'Lieu'], ['projet.debut', 'Début'], ['projet.fin', 'Fin'],
    ['projet.reference_client', 'Référence du client'], ['projet.reference_bloc', 'Ligne « Votre référence »'], ['projet.notes', 'Notes'],
  ] },
  { label: 'Libellés traduits', items: [['libelle.numero', 'N° / Nr. / No.'], ['libelle.date', 'Date / Datum'], ['libelle.projet', 'Projet / Project'], ['libelle.client', 'Client / Klant'], ['libelle.document', 'Document']] },
  { label: 'Paiement & TVA', items: [
    ['paiement.communication', 'Communication (structurée)'], ['paiement.qr', 'QR code de virement'], ['tva.regime', 'Régime de TVA'], ['tva.mention', 'Mention légale de TVA'],
  ] },
  { label: 'Totaux', items: [
    ['total.ht', 'Total HT'], ['total.tva', 'TVA'], ['total.taux_tva', 'Taux de TVA'], ['total.ttc', 'Total TTC'], ['total.remise', 'Remise'], ['total.reste', 'Reste à payer'],
  ] },
  { label: 'Blocs générés', items: [
    ['bloc.entete', 'En-tête (gabarit ci-dessus)'], ['bloc.introduction', "Texte d'introduction"], ['bloc.salles', 'Sous-projets : horaires, matériel, personnel, transport'],
    ['bloc.frais', 'Frais supplémentaires'], ['bloc.lignes_simples', 'Lignes acompte / avoir'], ['bloc.options', 'Total des options'], ['bloc.totaux', 'Tableau des totaux'],
    ['bloc.conclusion', 'Texte de fin'], ['bloc.signature', 'Cadre de signature'], ['bloc.paiement', 'Paiement : IBAN, communication, QR'],
    ['bloc.mention_tva', 'Mention de TVA (sinon sous les totaux)'], ['bloc.notes', 'Notes du projet et infos du lieu prévues pour ce document'],
    ['bloc.caution', 'Caution à verser'], ['bloc.conditions', 'Conditions générales'], ['bloc.pied', 'Pied de page (gabarit)'],
  ] },
];


/** Valeurs des variables simples d'un document (non échappées). */
function docValues(doc: Doc): Record<string, string> {
  const s = doc.snapshot;
  const c = s.client;
  const co = s.company;
  const isInvoice = INVOICE_TYPES.includes(doc.type);
  const deposits = (s.deposits || []).reduce((a, d) => a + d.ttc, 0);
  // un service avec sa propre adresse remplace celle de la société
  const addr = clientAddress(doc);
  return {
    'societe.nom': co.name, 'societe.adresse': co.address || '', 'societe.telephone': co.phone || '', 'societe.email': co.email || '',
    'societe.tva': co.vatNumber || '', 'societe.numero_entreprise': co.siret || '', 'societe.iban': co.iban || '', 'societe.bic': co.bic || '',
    'societe.identifiants': [co.siret && `${tr(doc, 'companyNo')} ${co.siret}`, co.vatNumber && `${tr(doc, 'vat')} ${co.vatNumber}`, co.rpm].filter(Boolean).join(' · '),
    'libelle.numero': tr(doc, 'no'), 'libelle.date': tr(doc, 'date'), 'libelle.projet': tr(doc, 'project'), 'libelle.client': tr(doc, 'client'), 'libelle.document': tr(doc, 'document'),
    'societe.pied': s.footer || '',
    'client.nom': c?.company || '', 'client.contact': doc.contactPerson || [c?.firstName, c?.lastName].filter(Boolean).join(' '),
    'client.adresse': addr.address || '', 'client.cp': addr.postalCode || '', 'client.ville': addr.city || '', 'client.tva': c?.vatNumber || '',
    'client.email': s.contactEmail || s.department?.email || c?.email || '', 'client.telephone': s.department?.phone || c?.phone || '',
    'client.service': s.department?.name || '',
    'document.titre': (docLang(doc) === 'fr' && s.template?.title?.trim()) || DOC_TITLES[docLang(doc)][doc.type], 'document.type': DOC_TITLES[docLang(doc)][doc.type], 'document.numero': doc.number,
    'document.version': isInvoice ? '' : `— v${doc.version}`, 'document.date': fmtDate(s.issuedAt, false),
    'document.validite': s.validUntil ? fmtDate(s.validUntil, false) : '', 'document.echeance': s.dueDate && doc.type !== 'avoir' ? fmtDate(s.dueDate, false) : '',
    'document.reference': s.refNumber || '',
    'projet.nom': s.project.name, 'projet.numero': s.project.number, 'projet.lieu': s.project.venue || '', 'projet.debut': fmtDate(s.project.start),
    'projet.fin': fmtDate(s.project.end), 'projet.reference_client': s.project.externalRef || '', 'projet.notes': s.project.notes || '',
    'total.ht': money(s.totalHT), 'total.tva': money(s.vat), 'total.taux_tva': `${s.vatRate} %`, 'total.ttc': money(s.totalTTC),
    'total.remise': s.discountAmount ? money(s.discountAmount) : '', 'total.reste': money(s.totalTTC - deposits),
    ...Object.fromEntries((s.customFields || []).map((f) => [`champ.${f.key}`, f.value])),
    'paiement.communication': s.payment?.communication || '', 'tva.regime': s.vatRegime ? VAT_REGIME_LABELS[s.vatRegime] : '', 'tva.mention': s.vatMention || '',
  };
}

const INVOICE_DOC = ['facture', 'acompte', 'avoir', 'rappel'];

/** Variables composées (HTML) utiles dans l'en-tête. */
function composite(doc: Doc, v: Record<string, string>): Record<string, string> {
  const s = doc.snapshot;
  const c = s.client;
  const isRoadmap = doc.type === 'feuille_route';
  const lines = (arr: (string | false | undefined)[]) => arr.filter(Boolean).map((x) => `<div>${x}</div>`).join('');
  return {
    'societe.logo': s.company.logo ? `<img src="${esc(s.company.logo)}" alt="">` : '',
    'client.bloc': c && !isRoadmap ? `<strong>${esc(c.company)}</strong>` + lines([
      s.department && esc((s.billingPerson || INVOICE_DOC.includes(doc.type) ? `${tr(doc, 'service')} ` : '') + s.department.name),
      !s.department && !doc.contactPerson && (c.firstName || c.lastName) && esc([c.firstName, c.lastName].filter(Boolean).join(' ')),
      clientAddress(doc).address && esc(clientAddress(doc).address!),
      (clientAddress(doc).postalCode || clientAddress(doc).city) && esc([clientAddress(doc).postalCode, clientAddress(doc).city].filter(Boolean).join(' ')), c.vatNumber && `<span class="muted">${tr(doc, 'vat')} ${esc(c.vatNumber)}</span>`,
      doc.contactPerson && `${tr(doc, 'attention')} ${esc(doc.contactPerson)}`,
    ]) : '',
    'document.infos': lines([
      v['document.validite'] && `${tr(doc, 'validUntil')} : ${esc(v['document.validite'])}`, v['document.echeance'] && `${tr(doc, 'due')} : ${esc(v['document.echeance'])}`,
      s.refNumber && `${tr(doc, 'ref')} : ${doc.type === 'avoir' || doc.type === 'rappel' ? tr(doc, 'refInvoice') : tr(doc, 'refQuote')} ${esc(s.refNumber)}`,
    ]),
    'projet.reference_bloc': s.project.externalRef && !isRoadmap ? `<div>${tr(doc, 'yourRef')} : ${esc(s.project.externalRef)}</div>` : '',
    'paiement.qr': (() => {
      const amount = s.totalTTC - (s.deposits || []).reduce((a, d) => a + d.ttc, 0);
      if (!s.company.iban || amount <= 0 || !s.payment) return '';
      try { return qrSvg(epcPayload({ name: s.company.name, iban: s.company.iban, bic: s.company.bic, amount, communication: s.payment.communication })); } catch { return ''; }
    })(),
  };
}

/** Remplace les variables d'un texte : {{groupe.nom}} (et l'ancien format {client}). */
export function fillTemplate(tpl: string, doc: Doc, blocks: Record<string, string> = {}): string {
  const v = docValues(doc);
  const comp = composite(doc, v);
  const legacy: Record<string, string> = {
    client: v['client.nom'], contact: v['client.contact'], projet: v['projet.nom'], numero_projet: v['projet.numero'], numero: v['document.numero'],
    date: v['document.date'], lieu: v['projet.lieu'], debut: v['projet.debut'], fin: v['projet.fin'], total: v['total.ttc'],
    echeance: v['document.echeance'], validite: v['document.validite'], societe: v['societe.nom'],
  };
  return tpl
    .replace(/\{\{\s*([\w.]+)\s*\}\}/g, (m, k: string) => (k in blocks ? blocks[k] : k in comp ? comp[k] : k in v ? esc(v[k]) : m))
    .replace(/\{(\w+)\}/g, (m, k: string) => (k in legacy ? esc(legacy[k]) : m));
}

const BAD_TAGS = 'script,iframe,frame,frameset,object,embed,applet,base,meta,link,form,input,button,textarea,select,noscript,template,portal,math,mglyph,malignmark,xmp,plaintext,noembed,noframes,animate,animatemotion,animatetransform,set,handler,listener,foreignobject';
const URL_ATTRS = /^(href|src|xlink:href|action|formaction|data|background|poster|lowsrc|dynsrc|srcset|ping|codebase|cite|longdesc|usemap|manifest)$/i;
const BAD_URL = /^(javascript|vbscript|livescript|data:(?!image\/(png|jpe?g|gif|webp|avif|bmp|svg\+xml)[;,]))/i;

/**
 * Nettoie un gabarit HTML (écrit par un utilisateur, reçu par la synchro ou importé) : aucun script ne s'exécute.
 * Retire les balises actives (script, iframe, object, formulaires, animations SVG…), les gestionnaires
 * d'événements (onload…), srcdoc et les liens javascript: / data: (sauf images). Le HTML est analysé par le
 * navigateur dans un <template> inerte (rien n'est chargé ni exécuté pendant l'analyse).
 */
export function stripScripts(html: string): string {
  if (typeof document === 'undefined') {
    // hors navigateur (tests, génération côté serveur) : filtre textuel prudent
    return html.replace(/<script\b[\s\S]*?<\/script\s*>/gi, '')
      .replace(/<\/?(script|iframe|frame|object|embed|applet|base|meta|link|form|template|noscript)\b[^>]*>/gi, '')
      .replace(/\s+on\w+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '').replace(/([/"'])on\w+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '$1')
      .replace(/(href|src|action|formaction|srcdoc)\s*=\s*("\s*(javascript|vbscript|data):[^"]*"|'\s*(javascript|vbscript|data):[^']*'|(javascript|vbscript|data):[^\s>]*)/gi, '');
  }
  // nettoyé jusqu'à stabilité : un HTML qui change de forme une fois réanalysé (« mutation ») est nettoyé à nouveau
  let out = html;
  for (let i = 0; i < 4; i++) { const next = sanitizeOnce(out); if (next === out) return next; out = next; }
  return '';
}

function sanitizeOnce(html: string): string {
  const t = document.createElement('template');
  t.innerHTML = html;
  // <style> dans un SVG : son contenu serait relu comme du HTML ailleurs
  t.content.querySelectorAll('svg style').forEach((el) => el.remove());
  t.content.querySelectorAll(BAD_TAGS).forEach((el) => el.remove());
  const walk = document.createTreeWalker(t.content, NodeFilter.SHOW_ELEMENT);
  for (let n = walk.nextNode() as Element | null; n; n = walk.nextNode() as Element | null) {
    for (const at of [...n.attributes]) {
      const name = at.name.toLowerCase();
      // caractères invisibles et espaces retirés avant de lire le protocole (« java&#9;script: »)
      const v = at.value.replace(/[\u0000-\u0020\u007f-\u00a0\u200b-\u200f\u2028\u2029\ufeff]/g, '');
      if (name.startsWith('on') || name === 'srcdoc' || name === 'is' || (URL_ATTRS.test(name) && BAD_URL.test(v))
        || (name === 'style' && /expression\s*\(|javascript:|behavior\s*:|-moz-binding/i.test(at.value))) n.removeAttribute(at.name);
    }
  }
  return t.innerHTML;
}

/** Adresse de facturation : celle du service s'il en a une, sinon celle de la société. */
function clientAddress(doc: Doc): { address?: string; postalCode?: string; city?: string } {
  const d = doc.snapshot.department;
  if (d && (d.address || d.city)) return d;
  const c = doc.snapshot.client;
  // factures, acomptes, avoirs, rappels : adresse de facturation du client si elle est différente
  if (c?.billingAddress?.address && (INVOICE_DOC.includes(doc.type) || doc.type === 'rappel')) return c.billingAddress;
  return c || {};
}
