import { appBaseUrl, db, getSettings } from './db';
import { newToken, publicScript as httpsPublic } from './mailer';
import { syncEnabled } from './sync';
import type { Settings } from './types';

/*
 * Fiche publique d'un article (public.php?f=<clé de la base>&c=<code>) : ouverte par le QR de l'étiquette,
 * sans connexion — désignation, photo, colisage (contenu, poids, dimensions…), informations d'utilisation
 * et documents de l'article. Jamais de prix, de client, de projet ni d'emplacement.
 */

/** adresse de public.php quand la base est synchronisée avec un serveur (sinon : pas de fiche publique) */
const publicScript = () => (syncEnabled() ? httpsPublic() : '');

export function publicCardUrl(s: Pick<Settings, 'publicCardKey'>, code: string): string {
  const u = publicScript();
  return u && s.publicCardKey ? `${u}?f=${s.publicCardKey}&c=${encodeURIComponent(code)}` : '';
}

/** contenu du QR des étiquettes : la fiche publique si possible, sinon la fiche dans FabEvent (connexion demandée) */
export function qrLinkFor(s: Settings): ((code: string) => string) | undefined {
  if (!s.qrLink) return undefined;
  return (code) => publicCardUrl(s, code) || `${appBaseUrl(s)}#/q/${encodeURIComponent(code)}`;
}

/** crée la clé des fiches publiques si la base n'en a pas encore */
export async function ensurePublicCardKey(): Promise<void> {
  const s = await getSettings();
  if (!s.publicCardKey) await db.settings.put({ ...s, publicCardKey: newToken(24) });
}
