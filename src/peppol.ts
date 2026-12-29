import { withEvent } from './components/DocExtras';
import { currentWorkspace, db } from './db';
import { serverScript, syncFirst } from './mailer';
import { notify } from './notify';
import { PEPPOL_LABELS, peppolSent, type PeppolSend } from './peppolState';
import type { Doc } from './types';
import { DOC_LABELS } from './types';
import { save } from './utils';

/*
 * Envoi des factures sur Peppol par le compte Recommand de la société : la clé API est enregistrée sur le serveur
 * FabEvent (jamais renvoyée ni synchronisée), c'est lui qui parle à Recommand (api/peppol.php). Administrateurs seulement.
 */

export interface PeppolStatus {
  configured: boolean;
  savedAt?: string | null;
  /** 4 derniers caractères de la clé */
  keyHint?: string;
  /** clé d'une équipe de test (Playground) : tout est simulé, rien ne part chez les clients */
  test?: boolean;
  /** n° d'entreprise de Ma société, cherché chez Recommand */
  ownNumber?: string;
  /** la société trouvée chez Recommand ; null : pas (encore) créée là-bas */
  company?: { name: string; number: string; verified: boolean; receives: boolean } | null;
}

/** erreur du serveur ; send : l'envoi déjà connu de cette facture ; lost : pas de réponse, on ne sait pas ce qui s'est passé */
type PeppolError = Error & { send?: PeppolSend; lost?: boolean };

async function call(action: string, body?: Record<string, unknown>, params: Record<string, string> = {}): Promise<Record<string, unknown>> {
  const url = serverScript('peppol.php');
  if (!url) throw new Error('L\'envoi Peppol passe par ton serveur FabEvent (Paramètres › Synchro et sauvegardes).');
  let r: Response;
  try {
    r = await fetch(`${url}?${new URLSearchParams({ action, ws: currentWorkspace(), ...params })}`, {
      method: body ? 'POST' : 'GET', credentials: 'include', cache: 'no-store', headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify({ ws: currentWorkspace(), ...body }) : undefined,
    });
  } catch { throw Object.assign(new Error('Serveur FabEvent injoignable.'), { lost: true }); }
  const j = await r.json().catch(() => ({} as Record<string, unknown>));
  if (r.ok && j.ok) return j;
  if (r.status === 401) throw new Error('Reconnecte-toi au serveur FabEvent.');
  if (j.error === 'role') throw new Error('Réservé aux administrateurs de la base.');
  if (r.status === 404 && !j.error) throw new Error('Le serveur n\'a pas encore le fichier api/peppol.php : relance la mise en ligne.');
  throw Object.assign(new Error(String(j.detail || j.error || `Erreur du serveur (${r.status})`)), { send: j.send as PeppolSend | undefined, lost: !j.error });
}

export const peppolStatus = async () => (await call('status')) as unknown as PeppolStatus;
/** relit la société chez Recommand (identité vérifiée entre-temps…) */
export const checkPeppol = async () => (await call('check')) as unknown as PeppolStatus;
/** la clé part au serveur (qui la vérifie auprès de Recommand) ; elle n'est gardée nulle part dans l'application */
export const savePeppolKey = async (key: string, secret: string) => (await call('key', { key, secret })) as unknown as PeppolStatus;
export const forgetPeppolKey = async () => (await call('forget', {})) as unknown as PeppolStatus;

/** Peut-on envoyer ? Sinon, ce qu'il reste à faire. */
export function peppolBlocker(s: PeppolStatus): string | null {
  if (!s.configured) return 'Enregistre d\'abord ta clé Recommand.';
  if (!s.ownNumber) return 'Indique ton n° de TVA dans Paramètres › Ma société, puis clique sur « Vérifier à nouveau ».';
  if (!s.company) return `Ta société (n° ${s.ownNumber}) n'existe pas dans ce compte Recommand : crée-la là-bas (Companies), en envoi seul, puis clique sur « Vérifier à nouveau ».`;
  if (!s.test && !s.company.verified) return 'Recommand n\'a pas encore vérifié ton identité : termine la vérification là-bas (Companies), puis clique sur « Vérifier à nouveau ».';
  return null;
}

/* ---------- envoi d'une facture ---------- */

/** Ce client peut-il recevoir cette pièce par Peppol ? */
export const peppolReachable = async (recipient: string, credit: boolean) => !!(await call('recipient', undefined, { id: recipient, credit: credit ? '1' : '0' })).reachable;

/** Note sur la facture où en est son envoi ; une facture vraiment partie n'est plus un brouillon. */
async function note(docId: string, send: PeppolSend | null): Promise<void> {
  const d = await db.docs.get(docId);
  if (!d) return;
  // le serveur ne connaît pas d'envoi : on n'efface que ce qui était en suspens (demande jamais arrivée au serveur)
  if (!send) { if (d.peppol && ['envoi', 'inconnue'].includes(d.peppol.state)) await save(db.docs, { ...d, peppol: undefined }); return; }
  if (JSON.stringify(d.peppol) === JSON.stringify(send)) return;
  const next: Doc = { ...d, peppol: send };
  if (peppolSent(next) && next.status === 'brouillon') next.status = 'envoye';
  await save(db.docs, d.peppol?.state === send.state && d.peppol?.at === send.at ? next : withEvent(next, `Peppol${send.test ? ' (test)' : ''} : ${PEPPOL_LABELS[send.state].toLowerCase()}`));
}

/** Envoie la facture. Le résultat (livrée, refusée, incertaine…) est noté dessus et renvoyé. */
export async function sendPeppol(doc: Doc, recipient: string, xml: string, test: boolean): Promise<PeppolSend> {
  await syncFirst();   // le serveur vérifie que le fichier est bien celui de cette facture
  const at = new Date().toISOString();
  let send: PeppolSend;
  try {
    send = (await call('send', { doc: doc.id, recipient, xml })).send as PeppolSend;
  } catch (e) {
    const err = e as PeppolError;
    if (err.send) { await note(doc.id, err.send); throw err; }
    if (!err.lost) throw err;
    // réponse perdue entre le serveur et cet appareil : la facture est peut-être partie, le serveur le dira
    send = { state: 'inconnue', test, at, number: doc.number, recipient, error: 'La réponse du serveur s\'est perdue en route.' };
  }
  await note(doc.id, send);
  return send;
}

/** Relit sur le serveur où en est l'envoi de cette facture. */
export async function refreshPeppol(docId: string): Promise<PeppolSend | null> {
  const send = (await call('doc', undefined, { doc: docId })).send as PeppolSend | null;
  await note(docId, send);
  return send;
}

/** Issue incertaine tranchée à la main, après vérification chez Recommand ou auprès du client. */
export async function resolvePeppol(docId: string, sent: boolean): Promise<void> {
  await note(docId, (await call('resolve', { doc: docId, sent })).send as PeppolSend);
}

/** Relit les envois encore en attente : un échec arrivé après coup est signalé dans la cloche. */
export async function checkPeppolSends(): Promise<void> {
  const waiting = await db.docs.filter((d) => !!d.peppol && !d.peppol.test && ['envoi', 'attente'].includes(d.peppol.state)).toArray();
  for (const d of waiting.slice(0, 20)) {
    const s = await refreshPeppol(d.id);
    if (s?.state === 'echec' || s?.state === 'inconnue') await notify('peppol_echec', `peppol:${d.id}:${s.at}`, `${DOC_LABELS[d.type]} ${d.number} : ${PEPPOL_LABELS[s.state].toLowerCase()}. ${s.error || ''}`.trim(), '/documents/' + d.id);
  }
}
