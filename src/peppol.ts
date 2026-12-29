import { currentWorkspace } from './db';
import { serverScript } from './mailer';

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

async function call(action: string, body?: Record<string, unknown>): Promise<Record<string, unknown>> {
  const url = serverScript('peppol.php');
  if (!url) throw new Error('L\'envoi Peppol passe par ton serveur FabEvent (Paramètres › Synchro et sauvegardes).');
  let r: Response;
  try {
    r = await fetch(`${url}?${new URLSearchParams({ action, ws: currentWorkspace() })}`, {
      method: body ? 'POST' : 'GET', credentials: 'include', cache: 'no-store', headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify({ ws: currentWorkspace(), ...body }) : undefined,
    });
  } catch { throw new Error('Serveur FabEvent injoignable.'); }
  const j = await r.json().catch(() => ({} as Record<string, unknown>));
  if (r.ok && j.ok) return j;
  if (r.status === 401) throw new Error('Reconnecte-toi au serveur FabEvent.');
  if (j.error === 'role') throw new Error('Réservé aux administrateurs de la base.');
  if (r.status === 404) throw new Error('Le serveur n\'a pas encore le fichier api/peppol.php : relance la mise en ligne.');
  throw new Error(String(j.detail || j.error || `Erreur du serveur (${r.status})`));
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
