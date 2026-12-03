import { useLiveQuery } from 'dexie-react-hooks';
import { useAvailability } from './data';
import { db } from './db';
import { useOverdue } from './pages/Overdue';
import { upcomingShortages, useConsumablesToBuy } from './pages/Shortages';
import { RESERVING } from './types';
import { allTasks } from './tasks';
import { inspectionsDue, toLocalInput } from './utils';

export interface Alerts { penuries: number; manques: number; aRacheter: number; enRetard: number; controles: number; postes: number; taches: number; bons: number; aClasser: number }

/**
 * Compteurs d'alertes pour les badges du menu :
 * manques réels à venir, factures en retard, contrôles périodiques à faire (30 j),
 * postes prévus sans technicien sur les projets actifs.
 */
export function useAlerts(): Alerts {
  const av = useAvailability();
  const projects = useLiveQuery(() => db.projects.toArray(), []) || [];
  const crew = useLiveQuery(() => db.crew.toArray(), []) || [];
  const inspections = useLiveQuery(() => db.inspections.toArray(), []) || [];
  const now = toLocalInput(new Date());
  const in30 = toLocalInput(new Date(Date.now() + 30 * 86400000)).slice(0, 10);
  const toBuy = useConsumablesToBuy().length;
  const manques = upcomingShortages(av.conflicts(), now).filter((c) => c.level === 'ferme' && !projects.find((p) => p.id === c.projectId)?.isTemplate).length;
  const penuries = toBuy + manques;
  const enRetard = useOverdue().length;
  const subOk = new Set(av.subs.filter((s) => RESERVING.includes(s.status)).map((s) => s.id));
  // mêmes postes que la page Attribution : à venir (pas fini), hors modèles de projet
  const templates = new Set(projects.filter((p) => p.isTemplate).map((p) => p.id));
  const postes = crew.filter((c) => !c.personId && subOk.has(c.subprojectId) && c.end >= now && !templates.has(c.projectId)).length;
  const controles = inspectionsDue(av.equipment, av.units, inspections).filter((d) => d.due <= in30).length;
  const freeTasks = useLiveQuery(() => db.tasks.toArray(), []) || [];
  const today = now.slice(0, 10);
  const taches = allTasks(projects, freeTasks).filter((r) => !r.task.done && r.due && r.due < today).length;
  const bons = useLiveQuery(() => db.purchaseOrders.where('status').equals('a_approuver').count(), []) || 0;
  const aClasser = useLiveQuery(() => db.mails.filter((m) => !!m.incoming && !m.projectId).count(), []) || 0;
  return { aClasser, penuries, manques, aRacheter: toBuy, enRetard, controles, postes, taches, bons };
}

const plural = (n: number, one: string, many: string) => `${n} ${n > 1 ? many : one}`;

/** Bulle d'un menu : le nombre, ce qu'il compte (phrase courte) et le détail affiché en haut de la page */
export interface Badge { n: number; text: string; detail: string }

export function alertBadges(a: Alerts): Record<string, Badge> {
  return {
    '/penuries': { n: a.penuries,
      text: [a.manques && plural(a.manques, 'manque de matériel à venir', 'manques de matériel à venir'), a.aRacheter && plural(a.aRacheter, 'consommable à racheter', 'consommables à racheter')].filter(Boolean).join(' + '),
      detail: 'Manques : sur un projet confirmé à venir, il faut plus de pièces que tu n\'en as (stock, sous-location comprise). Consommables : stock sous le seuil de réapprovisionnement.' },
    '/comptabilite': { n: a.enRetard, text: plural(a.enRetard, 'facture en retard de paiement', 'factures en retard de paiement'),
      detail: 'Factures dont l\'échéance est dépassée et qui ne sont pas entièrement payées. Elles disparaissent du compteur dès que le paiement est enregistré.' },
    '/maintenance': { n: a.controles, text: plural(a.controles, 'contrôle périodique à faire', 'contrôles périodiques à faire'),
      detail: 'Contrôles en retard ou à faire dans les 30 prochains jours (selon la périodicité réglée sur chaque article). Ils sortent du compteur une fois le contrôle enregistré.' },
    '/attribution': { n: a.postes, text: plural(a.postes, 'poste à venir sans technicien', 'postes à venir sans technicien'),
      detail: 'Postes prévus sur des projets réservés (option ou confirmés), pas encore terminés, auxquels aucun technicien n\'est attribué.' },
    '/taches': { n: a.taches, text: plural(a.taches, 'tâche en retard', 'tâches en retard'),
      detail: 'Tâches non cochées dont l\'échéance est passée (tâches des projets et tâches libres).' },
    '/emails': { n: a.aClasser, text: plural(a.aClasser, 'mail reçu à classer', 'mails reçus à classer'),
      detail: 'Mails arrivés sur la boîte des projets sans projet trouvé (pas de numéro de projet dans le sujet, pas de projet pour ce client). Choisis le projet sous chaque mail.' },
    '/bons-de-commande': { n: a.bons, text: plural(a.bons, 'bon de commande à approuver', 'bons de commande à approuver'),
      detail: 'Bons de commande en attente d\'approbation.' },
  };
}
