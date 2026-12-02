import { currentWorkspace } from './db';
import { serverScript } from './mailer';
import type { RentmanFile } from './rentmanImport';
import { collectionsFor, type RmGroup } from './rentmanSelect';
import { mapRentman, type MappedFile } from '../tools/rentman-import/map.mjs';

/*
 * Import Rentman depuis l'application : la clé API est enregistrée sur le serveur FabEvent (jamais renvoyée
 * ni synchronisée) ; le serveur lit Rentman pour nous (api/rentman.php), page par page, en lecture seule.
 */

async function call(action: string, opts: { body?: Record<string, unknown>; params?: Record<string, string | number> } = {}): Promise<Record<string, unknown>> {
  const url = serverScript('rentman.php');
  if (!url) throw new Error('Pas de serveur FabEvent : l\'import par clé API passe par ton serveur (Paramètres › Synchronisation).');
  const q = new URLSearchParams({ action, ws: currentWorkspace(), ...Object.fromEntries(Object.entries(opts.params || {}).map(([k, v]) => [k, String(v)])) });
  let r: Response;
  try {
    r = await fetch(`${url}?${q}`, { method: opts.body ? 'POST' : 'GET', credentials: 'include', cache: 'no-store', headers: opts.body ? { 'Content-Type': 'application/json' } : undefined, body: opts.body ? JSON.stringify({ ws: currentWorkspace(), ...opts.body }) : undefined });
  } catch { throw new Error('Serveur FabEvent injoignable.'); }
  const j = await r.json().catch(() => ({} as Record<string, unknown>));
  if (r.ok && j.ok) return j;
  if (r.status === 401) throw new Error('Reconnecte-toi au serveur FabEvent.');
  if (j.error === 'role') throw new Error('Réservé aux administrateurs de la base.');
  if (r.status === 404) throw new Error('Le serveur n\'a pas encore le fichier api/rentman.php : dépose-le avec les autres fichiers du serveur.');
  throw new Error(String(j.detail || j.error || `Erreur du serveur (${r.status})`));
}

export const rentmanStatus = async () => { const j = await call('status'); return { configured: !!j.configured, savedAt: (j.savedAt as string) || null }; };
/** la clé part au serveur (qui la vérifie auprès de Rentman) ; elle n'est gardée nulle part dans l'application */
export const saveRentmanKey = (key: string) => call('key', { body: { key } });
export const forgetRentmanKey = () => call('forget', { body: {} });

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const PAGE = 300;

/** une collection entière (toutes ses pages) ; null si elle n'existe pas ou n'est pas accessible avec la clé */
async function readAll(path: string, onPage: (n: number) => void): Promise<{ rows: unknown[]; refused?: number }> {
  const rows: unknown[] = [];
  for (let offset = 0; offset < 1_000_000; offset += PAGE) {
    let j: Record<string, unknown> | null = null;
    for (let attempt = 0; attempt < 6; attempt++) {
      j = await call('get', { params: { path, offset } });
      if (j.status !== 429 && !(Number(j.status) >= 500)) break;
      await sleep(1500 * (attempt + 1)); // trop d'appels : on patiente
    }
    const st = Number(j!.status);
    if (st === 401) throw new Error('Rentman refuse la clé enregistrée : enregistre une nouvelle clé.');
    if (st === 403 || st === 404) return { rows, refused: st };
    if (st !== 200) throw new Error(`Rentman ${path} : erreur ${st}`);
    const page = (j!.data as unknown[]) || [];
    rows.push(...page);
    onPage(rows.length);
    if (page.length < PAGE) break;
    await sleep(120);
  }
  return { rows };
}

export interface RentmanRead { file: RentmanFile; pendingFiles: (MappedFile & { id: string })[]; skipped: string[] }

/** lit dans Rentman les groupes choisis, puis les convertit en fiches FabEvent (rien n'est encore importé) */
export async function readRentman(groups: RmGroup[], progress: (text: string) => void): Promise<RentmanRead> {
  const rm: Record<string, unknown[]> = {};
  const skipped: string[] = [];
  for (const p of collectionsFor(groups)) {
    const tries = [p].flat();
    let res: { rows: unknown[]; refused?: number } = { rows: [] };
    for (const path of tries) {
      res = await readAll(path, (n) => progress(`Lecture de Rentman : ${path} (${n})`));
      if (!res.refused) break;
    }
    // nom de collection attendu par la conversion (crew / crewmembers, crewavailability / crewavailabilities)
    const name = tries[0] === 'crew' ? 'crewmembers' : tries[0] === 'crewavailability' ? 'crewavailability' : tries[0];
    rm[name] = res.rows;
    if (res.refused === 403) skipped.push(`${tries.join(' / ')} (accès refusé à cette clé)`);
  }
  progress('Conversion…');
  const { data, files, report } = mapRentman(rm);
  const exportedAt = new Date().toISOString();
  const pendingFiles = files.map((f) => ({ ...f, id: `rm-file-${f.fileId}` }));
  const file: RentmanFile = { app: 'fabevent', kind: 'import', source: 'rentman', exportedAt, report: { ...report, skipped }, data: { ...data, files: pendingFiles.map(({ url: _u, fileId: _f, ...m }) => ({ ...m, base64: '' })) } as RentmanFile['data'] };
  return { file, pendingFiles, skipped };
}

/** un fichier Rentman (document, photo), lu par le serveur ; en base64 pour l'import */
export async function fetchRentmanFile(url: string): Promise<{ base64: string; type: string; size: number } | null> {
  const base = serverScript('rentman.php');
  const r = await fetch(`${base}?${new URLSearchParams({ action: 'file', ws: currentWorkspace(), url })}`, { credentials: 'include', cache: 'no-store' }).catch(() => null);
  if (!r || !r.ok) return null;
  const blob = await r.blob();
  const base64 = await new Promise<string>((res) => { const fr = new FileReader(); fr.onload = () => res(String(fr.result).split(',')[1] || ''); fr.readAsDataURL(blob); });
  return { base64, type: blob.type || 'application/octet-stream', size: blob.size };
}
