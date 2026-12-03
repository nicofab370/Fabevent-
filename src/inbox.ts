/**
 * Mails reçus sur la boîte des projets (ex. projets@fabri.live, réglée dans mail-config.php du serveur).
 * Mets-la en Cc, transfère-lui un mail ou écris-lui : le serveur (inbox.php) range le mail dans le projet
 * (numéro dans le sujet, sinon projet en cours du client) ; il arrive ici par la synchronisation.
 * L'application demande une relève à l'ouverture puis toutes les 2 minutes.
 */
import { useEffect, useState } from 'react';
import { currentWorkspace, db } from './db';
import { serverScript } from './mailer';
import { syncEnabled, syncNow } from './sync';
import type { MailLog } from './types';

let status: Promise<{ configured: boolean; address: string }> | null = null;

/** Adresse de la boîte des projets ('' si le serveur n'en a pas). */
export function inboxStatus(): Promise<{ configured: boolean; address: string }> {
  const url = serverScript('inbox.php');
  if (!url || !syncEnabled()) return Promise.resolve({ configured: false, address: '' });
  status ??= fetch(url + '?action=status&ws=' + encodeURIComponent(currentWorkspace()), { credentials: 'include', cache: 'no-store' })
    .then(async (r) => {
      const j = r.ok && !(r.headers.get('content-type') || '').includes('text/html') ? await r.json().catch(() => ({})) : {};
      if (!r.ok) status = null;
      return { configured: !!j.configured, address: String(j.address || '') };
    })
    .catch(() => { status = null; return { configured: false, address: '' }; });
  return status;
}

export function useInboxAddress(): string {
  const [a, setA] = useState('');
  useEffect(() => { let on = true; void inboxStatus().then((s) => on && setA(s.configured ? s.address : '')); return () => { on = false; }; }, []);
  return a;
}

/** Demande au serveur de relever la boîte ; synchronise tout de suite si des mails ont été rangés. */
export async function pollInbox(): Promise<number> {
  if (!(await inboxStatus()).configured) return 0;
  try {
    const r = await fetch(serverScript('inbox.php') + '?action=run&ws=' + encodeURIComponent(currentWorkspace()), {
      method: 'POST', credentials: 'include', cache: 'no-store', headers: { 'Content-Type': 'application/json' }, body: '{}',
    });
    const j = r.ok ? await r.json().catch(() => ({})) : {};
    const n = Number(j.stored || 0);
    if (n > 0) void syncNow();
    return n;
  } catch {
    return 0;
  }
}

/** Range (ou déplace) un mail reçu dans un projet, avec ses pièces jointes. */
export async function fileMail(m: MailLog, projectId: string | undefined) {
  const now = new Date().toISOString();
  await db.mails.put({ ...m, projectId, matchedBy: projectId ? 'manuel' : undefined, updatedAt: now });
  for (const id of m.fileIds || []) {
    const f = await db.files.get(id);
    if (f && projectId) await db.files.put({ ...f, projectId, updatedAt: now } as typeof f);
  }
}

/** Expéditeur lisible */
export const mailFrom = (m: MailLog) => (m.fromName ? `${m.fromName} <${m.from}>` : m.from || '');
