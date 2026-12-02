import type { Project, ProjectStatus } from './types';

/*
 * Vues rapides de la liste des projets : n'afficher que ceux qui comptent maintenant.
 * Fonctions pures (testées) ; les indicateurs (postes à pourvoir, manques, à facturer) sont calculés par la page.
 */

export type ProjectView = 'actifs' | 'a_traiter' | 'a_facturer' | 'passes' | 'tous';
export const PROJECT_VIEWS: [ProjectView, string, string][] = [
  ['actifs', 'En cours et à venir', 'Projets pas encore finis, sans les annulés ni les terminés'],
  ['a_traiter', 'À traiter', 'À confirmer, postes à pourvoir, matériel qui manque, ou à facturer'],
  ['a_facturer', 'À facturer', 'Un moment de facturation est arrivé (ou en retard)'],
  ['passes', 'Passés', 'Projets finis, du plus récent au plus ancien'],
  ['tous', 'Tous', 'Tous les projets'],
];

/** groupes de statuts proposés dans le filtre, en plus de chaque statut */
export const STATUS_GROUPS: Record<string, { label: string; statuses: ProjectStatus[] }> = {
  _attente: { label: 'Pas encore confirmés (demande, brouillon, en attente)', statuses: ['demande', 'brouillon', 'option'] },
  _confirmes: { label: 'Confirmés (confirmé, en cours, exécution terminée)', statuses: ['confirme', 'en_cours', 'execute'] },
  _ouverts: { label: 'Sans les annulés ni les terminés', statuses: ['demande', 'brouillon', 'option', 'confirme', 'en_cours', 'execute'] },
};
export const statusMatches = (filter: string, s: ProjectStatus) => !filter || (STATUS_GROUPS[filter] ? STATUS_GROUPS[filter].statuses.includes(s) : s === filter);

/** ce qui demande une action sur un projet */
export interface ProjectFlags { openPosts: number; shortage: number; toInvoice: boolean }
export const NO_FLAGS: ProjectFlags = { openPosts: 0, shortage: 0, toInvoice: false };

const CLOSED: ProjectStatus[] = ['annule', 'termine'];
const PENDING: ProjectStatus[] = ['demande', 'brouillon', 'option'];
/** pas fini et pas fermé (annulé, terminé) */
export const isActive = (p: Pick<Project, 'status' | 'end'>, now: string) => !CLOSED.includes(p.status) && (p.end || '') >= now;

/** raisons pour lesquelles le projet est « à traiter » (vide = rien à faire) */
export function todo(p: Pick<Project, 'status' | 'end'>, f: ProjectFlags, now: string): string[] {
  const out: string[] = [];
  if (isActive(p, now)) {
    if (PENDING.includes(p.status)) out.push('à confirmer');
    if (f.openPosts) out.push(`${f.openPosts} poste(s) à pourvoir`);
    if (f.shortage) out.push(`${f.shortage} article(s) en manque`);
  }
  if (f.toInvoice && p.status !== 'annule') out.push('à facturer');
  return out;
}

export function inView(view: string, p: Pick<Project, 'status' | 'end'>, f: ProjectFlags, now: string): boolean {
  switch (view) {
    case 'actifs': return isActive(p, now);
    case 'a_traiter': return todo(p, f, now).length > 0;
    case 'a_facturer': return f.toInvoice && p.status !== 'annule';
    case 'passes': return (p.end || '') < now;
    default: return true;
  }
}

/** ordre de la vue : le plus proche d'abord pour ce qui vient, le plus récent d'abord pour le passé */
export function sortForView<T extends Pick<Project, 'start'>>(view: string, list: T[]): T[] {
  const asc = view === 'actifs' || view === 'a_traiter';
  return [...list].sort((a, b) => (asc ? a.start.localeCompare(b.start) : b.start.localeCompare(a.start)));
}

/**
 * Nouveau projet : la fin suit le début, le même jour au soir (23:00, ou l'heure de fin déjà choisie ce jour-là).
 * Une fin choisie sur un autre jour (projet de plusieurs jours) n'est pas touchée, sauf si elle tombe avant le début.
 */
export function endAfterStart(p: { id?: string; start: string; end: string }, start: string): string {
  if (p.id || !/^\d{4}-\d\d-\d\dT\d\d:\d\d/.test(start)) return p.end;
  const sameDay = p.end.slice(0, 10) === p.start.slice(0, 10);
  if (!sameDay && p.end > start) return p.end;
  const time = sameDay && p.end.slice(11, 16) > start.slice(11, 16) ? p.end.slice(11, 16) : '23:00';
  const end = `${start.slice(0, 10)}T${time}`;
  return end > start ? end : `${start.slice(0, 10)}T23:59`;
}
