import { db, getSettings } from './db';
import type { Contact, Doc, InvoiceMoment, Project, Settings } from './types';
import { CONFIRMED } from './types';
import { round2 } from './utils';

/** Moments proposés par défaut (modifiables dans Paramètres). */
export const DEFAULT_MOMENTS: InvoiceMoment[] = [
  { id: 'm_unique', name: 'Facture après la prestation', percent: 100, trigger: 'fin' },
  { id: 'm_acompte', name: 'Acompte à la commande', percent: 30, trigger: 'accord' },
  { id: 'm_solde', name: 'Solde après la prestation', percent: 70, trigger: 'fin' },
];

export function settingsMoments(s: Pick<Settings, 'invoiceMoments'>): InvoiceMoment[] {
  return s.invoiceMoments?.length ? s.invoiceMoments : DEFAULT_MOMENTS;
}

/** Moments du projet : ceux du projet, sinon du client, sinon du type de projet, sinon une facture unique. */
export function projectMoments(p: Pick<Project, 'moments' | 'typeName'>, client: Pick<Contact, 'moments'> | undefined, s: Pick<Settings, 'invoiceMoments' | 'projectTypes'>): InvoiceMoment[] {
  const all = settingsMoments(s);
  const ids = p.moments?.length ? p.moments : client?.moments?.length ? client.moments : s.projectTypes?.find((t) => t.name === p.typeName)?.moments;
  const picked = (ids || []).map((id) => all.find((m) => m.id === id)).filter((m): m is InvoiceMoment => !!m);
  return picked.length ? picked : [{ id: 'm_unique', name: 'Facture après la prestation', percent: 100, trigger: 'fin' }];
}

type MomentState = 'facture' | 'en_retard' | 'a_facturer' | 'a_venir';
export const MOMENT_STATE_LABELS: Record<MomentState, string> = {
  facture: 'Facturé', en_retard: 'En retard', a_facturer: 'À facturer', a_venir: 'À venir',
};

export interface ScheduleRow {
  moment: InvoiceMoment;
  /** date (aaaa-mm-jj) à laquelle facturer ; vide tant que le projet n'est pas confirmé */
  due: string;
  amountHT: number;
  /** part cumulée du total à avoir facturée après ce moment */
  cumulativeHT: number;
  state: MomentState;
  /** dernier moment : facture finale (déduit les acomptes) */
  final: boolean;
}

const addDays = (iso: string, n: number) => {
  const d = new Date(iso.slice(0, 10) + 'T12:00');
  d.setDate(d.getDate() + n);
  return d.toISOString().slice(0, 10);
};

/**
 * Échéancier : chaque moment est facturé quand le total déjà facturé atteint sa part cumulée.
 * Il passe « à facturer » quelques jours avant son échéance, « en retard » une fois la date dépassée.
 */
export function invoiceSchedule(
  p: Pick<Project, 'start' | 'end' | 'status' | 'confirmedAt'> & { createdAt?: string; externalInvoiced?: boolean }, moments: InvoiceMoment[], totalHT: number, invoicedHT: number,
  today = new Date().toISOString().slice(0, 10), horizonDays = 14,
): ScheduleRow[] {
  const confirmed = CONFIRMED.includes(p.status);
  const sumPct = moments.reduce((a, m) => a + m.percent, 0) || 100;
  let cum = 0;
  return moments.map((m, i) => {
    const share = m.percent / sumPct;
    const amountHT = round2(totalHT * share);
    cum += share;
    const cumulativeHT = round2(totalHT * cum);
    const due = m.trigger === 'accord'
      ? (confirmed ? (p.confirmedAt || p.createdAt || p.start).slice(0, 10) : '')
      : m.trigger === 'avant' ? addDays(p.start, -(m.days || 0)) : addDays(p.end, m.days || 0);
    let state: MomentState;
    // facturé en dehors de FabEvent (ex. dans Rentman) : tout est considéré comme facturé
    if (p.externalInvoiced || (invoicedHT >= cumulativeHT - 0.01 && totalHT > 0)) state = 'facture';
    else if (!confirmed || !due) state = 'a_venir';
    else if (due < today) state = 'en_retard';
    else if (due <= addDays(today, horizonDays)) state = 'a_facturer';
    else state = 'a_venir';
    return { moment: m, due, amountHT, cumulativeHT, state, final: i === moments.length - 1 };
  });
}

type DocLike = Pick<Doc, 'type' | 'number' | 'snapshot'>;

/** TTC remboursé par les avoirs émis sur cette pièce (montant positif). */
export function creditedTTC(number: string, docs: DocLike[]): number {
  return round2(-docs.filter((d) => d.type === 'avoir' && d.snapshot.refNumber === number).reduce((a, d) => a + d.snapshot.totalTTC, 0));
}

/**
 * Reste à payer d'une facture ou d'un acompte : total TTC, moins les acomptes déduits, moins les avoirs émis sur
 * cette pièce, moins les paiements reçus. Seul calcul utilisé partout (fiche, tableau de bord, comptabilité, retards, rappels).
 */
export function balanceDue(doc: DocLike & Pick<Doc, 'payments'>, docs: DocLike[] = []): number {
  const deposits = (doc.snapshot.deposits || []).reduce((a, x) => a + x.ttc, 0);
  const paid = (doc.payments || []).reduce((a, p) => a + p.amount, 0);
  return round2(doc.snapshot.totalTTC - deposits - creditedTTC(doc.number, docs) - paid);
}

/** Acomptes à déduire de la facture finale : TTC de chaque acompte moins ce qu'un avoir en a déjà remboursé. */
export function depositsToDeduct(docs: DocLike[]): { number: string; ttc: number }[] {
  return docs.filter((d) => d.type === 'acompte')
    .map((d) => ({ number: d.number, ttc: round2(d.snapshot.totalTTC - creditedTTC(d.number, docs)) }))
    .filter((x) => x.ttc > 0.005);
}

/** HT déjà facturé (factures + acomptes non repris + avoirs). */
export function invoicedTotal(docs: Pick<Doc, 'type' | 'number' | 'snapshot'>[]): number {
  const deducted = new Set(docs.flatMap((d) => (d.snapshot.deposits || []).map((x) => x.number)));
  return round2(docs
    // un acompte déduit de la facture finale est compté dans celle-ci (ainsi que l'avoir qui l'a réduit)
    .filter((d) => (d.type === 'facture' || (d.type === 'avoir' && !deducted.has(d.snapshot.refNumber || '')) || (d.type === 'acompte' && !deducted.has(d.number))))
    .reduce((a, d) => a + d.snapshot.totalHT, 0));
}

interface BillingRow {
  project: Project;
  client?: Contact;
  total: number;
  invoiced: number;
  reste: number;
  /** évènement terminé (date de fin passée) et pas annulé */
  past: boolean;
  free: boolean;
  /** facturé en dehors de FabEvent (ex. dans Rentman) : plus rien à facturer */
  external: boolean;
}

/**
 * Réca­p de facturation par projet : total HT, déjà facturé HT, reste à facturer,
 * et drapeau « évènement passé » (fin < aujourd'hui) quand il reste quelque chose à facturer.
 */
export function billingRecap(projects: Project[], docs: Doc[], totals: Map<string, number>, contacts: Contact[] = [], today = new Date().toISOString().slice(0, 10)): BillingRow[] {
  const cMap = new Map(contacts.map((c) => [c.id, c]));
  return projects
    .filter((p) => !p.isTemplate)
    .map((p) => {
      const pDocs = docs.filter((d) => d.projectId === p.id);
      const total = totals.get(p.id) || 0;
      const invoiced = invoicedTotal(pDocs);
      const external = !!p.externalInvoiced;
      const reste = external ? 0 : round2(total - invoiced);
      const past = !!p.end && p.end.slice(0, 10) < today && p.status !== 'annule';
      return { project: p, client: p.clientId ? cMap.get(p.clientId) : undefined, total, invoiced, reste, past, free: !!p.free, external };
    })
    .filter((r) => r.free || r.total > 0.005 || r.invoiced > 0.005 || r.reste > 0.005)
    .sort((a, b) => {
      const rank = (r: BillingRow) => (r.past && r.reste > 0.005 && !r.free ? 0 : r.reste > 0.005 && !r.free ? 1 : 2);
      return rank(a) - rank(b) || (a.project.end || '').localeCompare(b.project.end || '');
    });
}

/** Projet venu de Rentman : import complet (identifiants « rm-… ») ou import CSV (montants Rentman dans les notes). */
export const isRentmanProject = (p: Pick<Project, 'id' | 'notes'>) =>
  p.id.startsWith('rm-') || /Prix Rentman \(HT\)|Déjà facturé dans Rentman/.test(p.notes || '');

/**
 * Projets importés de Rentman affichés « à facturer » alors qu'ils ont été facturés dans Rentman :
 * le total recalculé dans FabEvent diffère des factures reprises, ou la facture n'a pas été reprise.
 * `suggested` : évènement terminé (à cocher d'office).
 */
export function rentmanBillingFixes(rows: BillingRow[]) {
  return rows
    .filter((r) => isRentmanProject(r.project) && !r.free && !r.external && r.reste > 0.005 && r.project.status !== 'annule')
    .map((r) => ({ ...r, suggested: r.past }));
}

/** Projets confirmés avec un moment de facturation en attente (pour « À facturer »). */
export async function loadInvoicingQueue(totals: Map<string, number>) {
  const s = await getSettings();
  const [projects, contacts, docs] = await Promise.all([db.projects.toArray(), db.contacts.toArray(), db.docs.toArray()]);
  const cMap = new Map(contacts.map((c) => [c.id, c]));
  const today = new Date().toISOString().slice(0, 10);
  return projects
    .filter((p) => !p.isTemplate && CONFIRMED.includes(p.status))
    .map((p) => {
      const total = totals.get(p.id) || 0;
      const pDocs = docs.filter((d) => d.projectId === p.id);
      const invoiced = invoicedTotal(pDocs);
      const rows = invoiceSchedule(p, projectMoments(p, p.clientId ? cMap.get(p.clientId) : undefined, s), total, invoiced, today);
      return { project: p, client: p.clientId ? cMap.get(p.clientId) : undefined, total, invoiced, rows, next: rows.find((r) => r.state !== 'facture') };
    });
}
