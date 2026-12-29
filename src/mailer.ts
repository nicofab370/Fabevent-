import type { Attachment, MailDraft } from './email';
import type { Doc, MailKind, MailTemplate, Settings } from './types';
import { currentWorkspace, db, getSettings } from './db';
import { syncEnabled, syncNow, syncUrl } from './sync';
import { uid } from './utils';

/*
 * Envoi des emails directement depuis FabEvent : par le serveur (mail.php à côté de sync.php sur l'hébergement),
 * avec les pièces jointes. Sans serveur (GitHub Pages, ordinateur sans hébergement), FabEvent garde les autres
 * façons d'envoyer (partage, brouillon .eml, messagerie).
 * Les liens publics (réponse de disponibilité, inscription des techniciens) sont servis par public.php.
 */

/** Adresse d'un script serveur à côté de sync.php (vide sans serveur). */
export function serverScript(name: 'mail.php' | 'inbox.php' | 'public.php' | 'oauth.php' | 'auth.php' | 'lookup.php' | 'rentman.php' | 'mcp.php' | 'agenda.php' | 'push.php' | 'peppol.php'): string {
  const s = syncUrl();
  if (!s) return '';
  try { const u = new URL(s, location.href); u.pathname = u.pathname.replace(/[^/]*$/, name); u.search = ''; return u.href; } catch { return ''; }
}

export interface MailServer { ok: boolean; mode?: string; from?: string; error?: string; /** il faut se reconnecter au serveur FabEvent */ login?: boolean }
let cached: { at: number; v: MailServer } | null = null;

/** Le serveur peut-il envoyer les mails ? (réponse gardée 5 minutes) */
export async function mailServer(force = false): Promise<MailServer> {
  const url = serverScript('mail.php');
  if (!url) return { ok: false, error: 'Pas de serveur FabEvent configuré (Paramètres → Synchronisation).' };
  if (!force && cached && Date.now() - cached.at < 300000) return cached.v;
  let v: MailServer;
  try {
    const r = await fetch(url + '?action=status&ws=' + encodeURIComponent(currentWorkspace()), { credentials: 'include', cache: 'no-store' });
    if ((r.headers.get('content-type') || '').includes('text/html')) {
      v = { ok: false, error: 'API mail non atteinte (la page de l’application est renvoyée) : déposer le dossier api/ à côté de l’application (ex. /fabevent/api/mail.php) — voir docs/deploiement-fabri.md' };
    } else {
      const j = await r.json().catch(() => ({}));
      v = r.ok && j.ok ? { ok: true, mode: j.mode, from: j.from }
        : r.status === 401 ? { ok: false, login: true, error: 'connexion au serveur FabEvent expirée sur cet appareil.' }
        : { ok: false, error: j.detail || 'Envoi indisponible sur le serveur.' };
    }
  } catch {
    v = { ok: false, error: 'Serveur injoignable (hors ligne ?).' };
  }
  // seul un « ok » est gardé : après une connexion, l'envoi direct revient tout de suite
  cached = v.ok ? { at: Date.now(), v } : null;
  return v;
}

async function b64(b: Blob): Promise<string> {
  const bytes = new Uint8Array(await b.arrayBuffer());
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

/** Adresse « Répondre à » des mails envoyés par FabEvent (l'expéditeur est l'adresse noreply du serveur). */
export const replyAddress = (s: Pick<Settings, 'company'>) => (s.company.replyTo || s.company.email || '').trim();

export const splitAddrs = (s: string) => s.split(/[,;\n]+/).map((x) => x.trim()).filter(Boolean);

/**
 * Synchronise AVANT d'envoyer : les liens du mail (disponibilité, fiche, devis…) n'existent sur le serveur
 * qu'une fois la donnée synchronisée ; sinon le destinataire qui clique vite voit « lien expiré ».
 */
export async function syncFirst() {
  if (!syncEnabled()) return;
  let st = await syncNow();
  for (let i = 0; i < 40 && st.status === 'busy'; i++) {
    await new Promise((res) => setTimeout(res, 250)); // une synchro était déjà en cours : on attend la suivante
    st = await syncNow();
  }
  // le mail ne part pas si ses liens ne marcheraient pas encore chez le destinataire
  if (st.status === 'auth') throw new Error('Connexion au serveur FabEvent expirée : reconnecte-toi, puis renvoie (rien n’est perdu).');
  if (st.status === 'error' || st.status === 'offline') throw new Error('Synchronisation impossible pour l’instant (' + (st.message || 'hors ligne') + ') : réessaie dans un moment.');
}

/** Rattachement d'un mail au registre de communication (projet, document, contact, technicien). */
export interface MailMeta { kind?: MailKind | string; projectId?: string; docId?: string; contactId?: string; personId?: string }

const INVOICE_KINDS = ['facture', 'acompte', 'avoir', 'rappel'];
const CREW_KINDS = ['planning', 'dispo', 'confirmation', 'annulation'];
/** Copies cachées automatiques (Paramètres → Mails) selon le type d'envoi. */
export function autoBcc(s: Pick<Settings, 'mailBcc'>, kind?: string): string[] {
  const b = s.mailBcc || {};
  return splitAddrs([b.all, kind && INVOICE_KINDS.includes(kind) ? b.invoices : '', kind === 'devis' ? b.quotes : '', kind && CREW_KINDS.includes(kind) ? b.crew : ''].filter(Boolean).join(','));
}

/** Envoie le mail par le serveur. Lève une erreur lisible si l'envoi échoue. Chaque envoi est noté dans le registre des mails. */
export async function sendMail(m: MailDraft & { cc?: string; bcc?: string; replyTo?: string }, attachments: Attachment[], meta: MailMeta = {}): Promise<{ to: string[] }> {
  const url = serverScript('mail.php');
  if (!url) throw new Error('Pas de serveur FabEvent configuré.');
  const s = await getSettings();
  const bcc = Array.from(new Set([...splitAddrs(m.bcc || ''), ...autoBcc(s, meta.kind)]));
  const log = (ok: boolean, error?: string) => db.mails.add({
    id: uid(), createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), to: splitAddrs(m.to), cc: splitAddrs(m.cc || ''), bcc,
    subject: m.subject, ok, error, attachments: attachments.map((a) => a.name), ...meta, kind: meta.kind,
  }).catch(() => undefined);
  try {
    await syncFirst();
    const r = await fetch(url + '?action=send&ws=' + encodeURIComponent(currentWorkspace()), {
      method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        to: splitAddrs(m.to), cc: splitAddrs(m.cc || ''), bcc, replyTo: m.replyTo || '', subject: m.subject, text: m.body,
        attachments: await Promise.all(attachments.map(async (a) => ({ name: a.name, type: a.type, data: await b64(a.blob) }))),
      }),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.ok) throw new Error(j.detail || (r.status === 401 ? 'Connexion au serveur FabEvent expirée : reconnecte-toi pour envoyer.' : `Envoi refusé (${r.status}).`));
    await log(true);
    return { to: j.to || [] };
  } catch (e) {
    await log(false, (e as Error).message);
    throw e;
  }
}

/** Signature commune (Paramètres → Mails) ajoutée à la fin d'un message, si elle n'y est pas déjà. */
export function withSignature(body: string, s: Pick<Settings, 'mailSignature' | 'company'>): string {
  const sig = (s.mailSignature || '').replace(/\{societe\}/g, s.company.name || '').trim();
  return sig && !body.includes(sig) ? body.replace(/\s+$/, '') + '\n\n' + sig : body;
}

/** Jeton secret d'un lien public (impossible à deviner). */
export function newToken(len = 32): string {
  const a = new Uint8Array(len);
  crypto.getRandomValues(a);
  const abc = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
  return Array.from(a, (x) => abc[x % abc.length]).join('');
}
/**
 * Adresse des liens publics envoyés aux gens (agenda, ma fiche, devis en ligne…) : toujours en https://
 * sur un vrai hébergement, même si FabEvent a été ouvert en http:// (lien « non sécurisé » sinon).
 */
export function publicScript(): string {
  const u = serverScript('public.php');
  if (!u) return '';
  try {
    const x = new URL(u);
    if (x.protocol === 'http:' && !/^(localhost|127\.|10\.|192\.168\.|\[)/.test(x.hostname) && !/^\d+\.\d+\.\d+\.\d+$/.test(x.hostname)) { x.protocol = 'https:'; if (x.port === '80') x.port = ''; }
    return x.href;
  } catch { return u; }
}
export const requestLink = (token: string) => { const u = publicScript(); return u ? `${u}?r=${token}` : ''; };
export const signupLink = (key: string) => { const u = publicScript(); return u ? `${u}?s=${key}` : ''; };
/** lien « ma fiche » d'un technicien : il met à jour ses coordonnées (public.php?m=…) */
/** page d'abonnement à l'agenda d'un technicien (public.php?agenda=… ; le flux iCal est ?cal=…) */
export const agendaLink = (token: string) => { const u = publicScript(); return u ? `${u}?agenda=${token}` : ''; };
export const mySheetLink = (token: string) => { const u = publicScript(); return u ? `${u}?m=${token}` : ''; };
/** lien public d'acceptation / refus d'un devis (public.php?d=…) */
/**
 * Mot de passe du devis en ligne : les 3 premières lettres du client (sans accents, en minuscules)
 * suivies du n° de projet (ex. « hot » + « P-2026-002 » = hotP-2026-002) ; lettres au hasard si pas de client.
 */
export function quotePasswordFor(d: Pick<Doc, 'snapshot'>): string {
  const c = d.snapshot.client;
  const letters = (c?.company || '').normalize('NFD').replace(/[^A-Za-z]/g, '').slice(0, 3).toLowerCase();
  const num = (d.snapshot.project?.number || '').replace(/\s+/g, '');
  return letters && num ? letters + num : (letters || newToken(3).toLowerCase()) + (num || newToken(5).toLowerCase());
}
export const quoteLink = (token: string) => { const u = publicScript(); return u ? `${u}?d=${token}` : ''; };

/* ---------- modèles de mail ---------- */

export const MAIL_KINDS: Record<MailKind, string> = {
  contrat: 'Contrat de location', devis: 'Devis', facture: 'Facture', acompte: 'Facture d\'acompte', avoir: 'Avoir', rappel: 'Rappel de paiement', bon_sortie: 'Bon de sortie',
  feuille_route: 'Feuille de route', planning: 'Planning technicien', dispo: 'Demande de disponibilité', confirmation: 'Confirmation de poste',
  annulation: 'Annulation de poste', sous_location: 'Commande de sous-location', autre: 'Autre',
};

/** Variables utilisables dans les modèles : {prenom} {client} {projet} {numero} {lieu} {dates} {montant} {echeance} {societe} {lien} {postes} {adresse} {contact} {plans} */
export const MAIL_VARS: Record<string, string> = {
  prenom: 'prénom du destinataire', client: 'client', projet: 'nom du projet', numero: 'n° du document', lieu: 'lieu', adresse: 'adresse du lieu', dates: 'dates du projet',
  montant: 'montant TTC', echeance: 'échéance', societe: 'ta société', lien: 'lien de réponse', postes: 'liste des postes', contact: 'contact sur place', plans: 'liens Google Maps du lieu et des champs « Lieu » (parking, entrée artistes…)',
  acces_devis: 'lien du devis en ligne et son mot de passe (devis)', lien_devis: 'lien du devis en ligne', mot_de_passe: 'mot de passe du devis en ligne', formule: 'formule d\'appel (Madame, Monsieur…)',
  salutation: 'salutation polie : « Bonjour Madame Dupont », ou « Madame, Monsieur » sans formule d\'appel',
};

const SIGN = '\n\nCordialement,\n{societe}';
/** documents envoyés aux clients : vouvoiement et formule de politesse complète */
const SIGN_CLIENT = '\n\nNous vous prions d\'agréer nos salutations distinguées.\n{societe}';
export const DEFAULT_TEMPLATES: Record<MailKind, Omit<MailTemplate, 'id' | 'kind'>> = {
  contrat: { name: 'Contrat (standard)', subject: 'Contrat {numero} — {projet}', body: '{salutation},\n\nVeuillez trouver ci-joint le contrat de location {numero} pour « {projet} » ({dates}), à nous retourner signé.' + SIGN_CLIENT },
  devis: { name: 'Devis (standard)', subject: 'Devis {numero} — {projet}', body: '{salutation},\n\nVeuillez trouver ci-joint notre devis {numero} pour « {projet} » ({dates}).\n\n{acces_devis}\n\nNous restons à votre disposition pour toute question.' + SIGN_CLIENT },
  facture: { name: 'Facture (standard)', subject: 'Facture {numero} — {projet}', body: '{salutation},\n\nVeuillez trouver ci-joint notre facture {numero} pour « {projet} », d\'un montant de {montant}, payable au plus tard le {echeance}.\nNous vous remercions pour votre confiance.' + SIGN_CLIENT },
  acompte: { name: 'Acompte (standard)', subject: 'Facture d\'acompte {numero} — {projet}', body: '{salutation},\n\nVeuillez trouver ci-joint la facture d\'acompte {numero} pour « {projet} » ({montant}).' + SIGN_CLIENT },
  avoir: { name: 'Avoir (standard)', subject: 'Avoir {numero} — {projet}', body: '{salutation},\n\nVeuillez trouver ci-joint notre avoir {numero} pour « {projet} ».' + SIGN_CLIENT },
  rappel: { name: 'Rappel (courtois)', subject: 'Rappel — facture {numero}', body: '{salutation},\n\nSauf erreur de notre part, la facture {numero} ({montant}), échue le {echeance}, reste impayée. Vous la trouverez en pièce jointe.\nSi le paiement est en cours, merci de ne pas tenir compte de ce rappel.' + SIGN_CLIENT },
  bon_sortie: { name: 'Bon de sortie', subject: 'Bon de sortie — {projet}', body: 'Bonjour {prenom},\n\nVeuillez trouver ci-joint le bon de sortie du matériel pour « {projet} ».' + SIGN },
  feuille_route: { name: 'Feuille de route', subject: 'Feuille de route — {projet}', body: 'Bonjour {prenom},\n\nVoici la feuille de route pour « {projet} » ({dates}, {lieu}).' + SIGN },
  planning: { name: 'Planning technicien', subject: 'Planning — {projet}', body: 'Bonjour {prenom},\n\nVoici ton planning pour « {projet} » ({lieu}) :\n\n{postes}\n\nLe fichier agenda joint (.ics) ajoute ces horaires à ton calendrier.' + SIGN },
  dispo: { name: 'Demande de disponibilité', subject: 'Disponible pour « {projet} » ?', body: 'Bonjour {prenom},\n\nEs-tu disponible pour « {projet} » ({lieu}) ?\n\n{postes}\n\nRéponds en un clic : {lien}' + SIGN },
  confirmation: { name: 'Confirmation de poste', subject: 'Confirmé : {projet}', body: 'Bonjour {prenom},\n\nC\'est confirmé, merci ! Voici les détails :\n\nProjet : {projet}\nLieu : {lieu}\nAdresse : {adresse}\n\nTes postes :\n{postes}\n\nContact sur place : {contact}\n\nL\'agenda (.ics) est joint.' + SIGN },
  annulation: { name: 'Annulation de poste', subject: 'Annulation — {projet}', body: 'Bonjour {prenom},\n\nLe poste prévu pour « {projet} » ne te concerne finalement plus :\n\n{postes}\n\nMerci et à bientôt sur un prochain projet.' + SIGN },
  sous_location: { name: 'Commande de sous-location', subject: 'Commande — {projet}', body: 'Bonjour {prenom},\n\nVoici notre commande pour « {projet} » ({dates}).' + SIGN },
  autre: { name: 'Message libre', subject: '{projet}', body: 'Bonjour {prenom},\n\n' + SIGN },
};

/** Modèles d'un type : ceux enregistrés, sinon celui par défaut. */
export function templatesFor(s: Pick<Settings, 'mailTemplates'>, kind: MailKind): MailTemplate[] {
  const own = (s.mailTemplates || []).filter((t) => t.kind === kind);
  return own.length ? own : [{ id: 'default-' + kind, kind, ...DEFAULT_TEMPLATES[kind] }];
}

/**
 * Ajoute un bloc (ex. lien du devis en ligne) s'il manque dans le message : avant la formule de politesse
 * (« Nous vous prions… », « Cordialement… »), sinon à la fin.
 */
export function ensureBlock(body: string, block?: string): string {
  if (!block || body.includes(block.split('\n').find((l) => /https?:\/\//.test(l)) || block)) return body;
  const m = body.match(/\n\n(Nous vous prions|Cordialement|Bien à vous|Meilleures salutations)/);
  return m?.index !== undefined ? `${body.slice(0, m.index)}\n\n${block}${body.slice(m.index)}` : `${body.replace(/\s+$/, '')}\n\n${block}`;
}

export function fillVars(text: string, vars: Record<string, string | undefined>): string {
  return text.replace(/\{([a-z_]+)\}/g, (m, k) => (k in vars ? vars[k] || '' : m)).replace(/ \(\)/g, '').replace(/\n{3,}/g, '\n\n');
}

/** Transforme un texte rempli en modèle : les valeurs connues redeviennent des {variables}. */
export function toTemplate(text: string, vars: Record<string, string | undefined>): string {
  let out = text;
  const entries = Object.entries(vars).filter(([, v]) => v && v.length >= 3).sort((a, b) => b[1]!.length - a[1]!.length);
  for (const [k, v] of entries) out = out.split(v!).join(`{${k}}`);
  return out;
}

export const newTemplate = (kind: MailKind, name: string, subject: string, body: string): MailTemplate => ({ id: uid(), kind, name, subject, body });
