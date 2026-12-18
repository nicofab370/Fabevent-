/**
 * Centre de notifications (la cloche) : devis expirés, factures échues, devis acceptés / refusés / consultés en ligne,
 * demandes de modification, changements de statut, notes, stock critique, contrats et documents du personnel qui expirent,
 * tâches en retard, bons de commande à approuver.
 *
 * Chaque notification a une clé unique : une même alerte n'est jamais créée deux fois.
 * Les vérifications tournent au démarrage puis toutes les heures (checkNotifications).
 * Si une adresse est réglée (Paramètres → Notifications), elles partent aussi par email (serveur FabEvent).
 *
 * Mes prestations (checkPrestas, toutes les 5 minutes tant que FabEvent est ouvert) : l'agenda est relu, une presta
 * « planifiee » dont la fin est passée devient « a_completer » et donne une notification (cloche + notification système
 * de l'appareil si elle est autorisée) ; un événement « à trier » terminé depuis moins de 3 jours aussi.
 * Anti-doublon avec le serveur : quand la tâche planifiée du serveur tourne (api/prestations-cron.php, vue dans la
 * dans les 90 dernières minutes), c'est ELLE qui envoie le mail et le push des prestas ; l'application n'envoie alors pas de
 * mail pour les notifications « presta ». La notification système locale porte le même « tag » que le push du
 * serveur : sur un même appareil, l'une remplace l'autre.
 */
import { localOnly } from './sync';
import { isDoubtful, looksPersonal } from './agendaSync';
import { db, getSettings } from './db';
import { sendMail, serverScript } from './mailer';
import { prestaEnd, statusAfterEnd } from './prestations';
import { serverRemindersActive, showLocalNotification } from './push';
import { sessionUserId } from './auth';
import { projectedStock, type StockUse } from './stock';
import { RESERVING } from './types';
import type { Doc, NotifKind, Notification } from './types';
import { DOC_LABELS, NOTIF_LABELS } from './types';
import { dueOf } from './tasks';
import { fmtDate, uid } from './utils';

export async function notify(kind: NotifKind, key: string, text: string, link?: string, title = NOTIF_LABELS[kind]): Promise<Notification | null> {
  const s = await getSettings();
  if (s.notifOff?.includes(kind)) return null;
  if (await db.notifications.where('key').equals(key).count()) return null;
  const now = new Date().toISOString();
  const n: Notification = { id: uid(), createdAt: now, updatedAt: now, kind, key, title, text, link };
  await db.notifications.add(n);
  const to = (s.notifEmail || '').trim();
  // prestas : le serveur envoie déjà le mail (tâche planifiée active) → pas de second mail depuis l'application
  if (to && serverScript('mail.php') && !(kind === 'presta' && await serverRemindersActive())) {
    try {
      await sendMail({ to, subject: `[FabEvent] ${title}`, body: `${text}${link ? `\n\n${location.origin}${location.pathname}#${link}` : ''}` }, [], { kind: 'notification' });
      await db.notifications.update(n.id, { emailedAt: new Date().toISOString() });
    } catch { /* l'email n'est pas parti : la notification reste dans l'application */ }
  }
  return n;
}

const day = (d = new Date()) => d.toISOString().slice(0, 10);
const docName = (d: Doc) => `${DOC_LABELS[d.type]} ${d.number}${d.snapshot.project?.name ? ` (${d.snapshot.project.name})` : ''}`;

/** Événements notés sur un document par la page publique (client) : une notification par événement. */
async function docEvents(d: Doc) {
  for (const h of d.history || []) {
    if (h.by !== 'client') continue;
    const link = '/documents/' + d.id;
    if (h.event === 'accepte') await notify('devis_signe', `doc:${d.id}:accepte:${h.at}`, `${docName(d)} accepté en ligne${d.signature ? ` et signé par ${d.signature.name}${d.signature.role ? `, ${d.signature.role}` : ''}` : ''}${d.snapshot.client?.company ? ` (${d.snapshot.client.company})` : ''}.`, link);
    else if (h.event === 'refuse') await notify('devis_refuse', `doc:${d.id}:refuse:${h.at}`, `${docName(d)} refusé en ligne.`, link);
    else if (h.event === 'remarque') await notify('devis_remarque', `doc:${d.id}:remarque:${h.at}`, `Demande de modification sur ${docName(d)} : « ${(d.clientRemarks || []).find((r) => r.at === h.at)?.text?.slice(0, 160) || ''} »`, link);
    else if (h.event === 'ouvert') await notify('devis_vu', `doc:${d.id}:ouvert`, `${docName(d)} consulté par le client pour la première fois.`, link);
  }
}

/** Quantités de consommables prévues dans les projets à venir et pas encore sorties du stock, par article. */
export async function consumableUses(): Promise<Map<string, StockUse[]>> {
  const eq = new Map((await db.equipment.toArray()).map((e) => [e.id, e]));
  const subs = new Map((await db.subprojects.toArray()).map((s) => [s.id, s]));
  const out = new Map<string, StockUse[]>();
  for (const l of await db.lines.toArray()) {
    const e = l.equipmentId ? eq.get(l.equipmentId) : undefined;
    const sp = subs.get(l.subprojectId);
    if (!e || e.kind !== 'vente' || l.consumed || l.optional || !sp || !RESERVING.includes(sp.status)) continue;
    const arr = out.get(e.id) || [];
    arr.push({ date: sp.prepStart || sp.start, qty: l.qty });
    out.set(e.id, arr);
  }
  return out;
}

/** Heure locale « AAAA-MM-JJTHH:MM » (ou date seule = fin de journée) → horodatage. */
const localTs = (s: string) => new Date(s.length <= 10 ? `${s}T23:59` : s).getTime();
const PRESTA_WINDOW = 3 * 86400_000;

let prestaRunning = false;
/**
 * Mes prestations : relit l'agenda (si une adresse est réglée), passe les prestas terminées en « à compléter » et
 * prévient (cloche, notification de l'appareil). Réservé à l'administrateur (le magasinier ne modifie pas les prestas).
 */
export async function checkPrestas(now = new Date()) {
  if (prestaRunning) return;
  prestaRunning = true;
  try {
    const me = sessionUserId();
    const user = me ? await db.users.get(me) : undefined;
    if (user && user.role !== 'admin') return;
    const s = await getSettings();
    if (s.presta?.agendaUrl || s.presta?.companyAgendas?.length) {
      try { const m = await import('./agendaSync'); await m.syncAgenda(); } catch { /* agenda injoignable : on réessaie au prochain passage */ }
    }
    const contacts = new Map((await db.contacts.toArray()).map((c) => [c.id, c]));
    const t = now.getTime();
    for (const p of await db.prestations.where('status').anyOf('planifiee', 'a_completer', 'a_trier').toArray()) {
      if (p.removed) continue;
      const endT = localTs(prestaEnd(p) || p.end || '');
      if (!Number.isFinite(endT) || endT >= t) continue;
      const date = fmtDate(p.start, false);
      const link = '/prestations/' + p.id;
      let n: Notification | null = null;
      if (p.status === 'a_trier') {
        if (t - endT > PRESTA_WINDOW) continue;
        n = await notify('presta', 'presta-tri:' + p.id, `${p.title || 'Événement'} – ${date} : était-ce une presta ? Trie-la ou remplis-la.`, link, 'Était-ce une presta ?');
      } else {
        const next = statusAfterEnd(p, now);
        // automatique : la date de modification ne change pas (voir useAutoStatus)
        if (next !== p.status) await localOnly(['prestations'], () => db.prestations.update(p.id, { status: next }));
        else if (t - endT > PRESTA_WINDOW) continue; // déjà « à compléter » depuis longtemps : rappelé à l'époque
        // job automatique de l'agenda : pas de rappel pour un rendez-vous perso probable (dentiste, anniversaire…) ;
        // sans client reconnu, on demande si c'était un job
        if (isDoubtful(p)) {
          if (looksPersonal(p.title || '')) continue;
          n = await notify('presta', 'presta:' + p.id, `${p.title || 'Événement'} – ${date} : était-ce un job ? Remplis-le ou supprime-le.`, link, 'Était-ce un job ?');
          if (n) await showLocalNotification(n.title, n.text, link, n.key);
          continue;
        }
        const who = (p.contactId && contacts.get(p.contactId)?.company) || p.title || 'Presta';
        n = await notify('presta', 'presta:' + p.id, `${who} – ${date} : remplis ta presta`, link);
      }
      if (n) await showLocalNotification(n.title, n.text, link, n.key);
    }
  } finally { prestaRunning = false; }
}

let prestaTimer: ReturnType<typeof setInterval> | undefined;
let running = false;
/** Vérifications périodiques (au démarrage, puis toutes les heures ; les prestas toutes les 5 minutes). */
export async function checkNotifications(now = new Date()) {
  // prestas : contrôle plus fréquent (5 min), lancé une seule fois, sans répéter les autres vérifications
  if (!prestaTimer && typeof window !== 'undefined') prestaTimer = setInterval(() => { void checkPrestas().catch(() => undefined); }, 300_000);
  if (running) return;
  running = true;
  try {
    await checkPrestas(now).catch(() => undefined);
    const today = day(now);
    const { applyPlannedStock } = await import('./components/ConsumableStock');
    await applyPlannedStock(today);
    const docs = await db.docs.toArray();
    for (const d of docs) {
      await docEvents(d);
      // devis envoyé dont la date de validité est passée sans réponse
      if (d.type === 'devis' && d.status === 'envoye' && d.snapshot.validUntil && d.snapshot.validUntil.slice(0, 10) < today)
        await notify('devis_expire', `devis_expire:${d.id}`, `${docName(d)} a expiré le ${fmtDate(d.snapshot.validUntil, false)} sans réponse du client.`, '/documents/' + d.id);
      // facture ou acompte non payé à l'échéance
      if ((d.type === 'facture' || d.type === 'acompte') && d.status !== 'paye' && d.status !== 'brouillon' && d.snapshot.dueDate && d.snapshot.dueDate.slice(0, 10) < today)
        await notify('facture_echue', `facture_echue:${d.id}`, `${docName(d)} n'est pas payée (échéance ${fmtDate(d.snapshot.dueDate, false)}).`, '/documents/' + d.id);
    }
    // consommables sous leur seuil (maintenant ou d'après les mouvements programmés)
    const uses = await consumableUses();
    for (const e of await db.equipment.toArray()) {
      if (e.archived || !e.criticalStock) continue;
      const p = projectedStock(e, today, uses.get(e.id));
      if (p.reachDate) await notify('stock_critique', `stock:${e.id}:${p.reachDate}`, `${e.name} : stock sous le seuil de ${e.criticalStock} ${p.reachDate <= today ? 'dès maintenant' : 'le ' + fmtDate(p.reachDate, false)} (${p.min} restant).`, '/materiel/' + e.id);
    }
    // contrats du personnel qui se terminent dans 30 jours, documents expirés
    const in30 = day(new Date(now.getTime() + 30 * 86400000));
    for (const p of await db.people.toArray()) {
      const end = p.contract?.end?.slice(0, 10);
      if (end && end >= today && end <= in30) await notify('contrat_fin', `contrat:${p.id}:${end}`, `Le contrat de ${p.name} se termine le ${fmtDate(end, false)}.`, '/equipe?p=' + p.id);
    }
    for (const f of await db.files.where('personId').above('').toArray()) {
      if (f.expires && f.expires.slice(0, 10) < today) {
        const person = f.personId ? await db.people.get(f.personId) : undefined;
        await notify('document_expire', `docperso:${f.id}:${f.expires}`, `${f.name}${person ? ` (${person.name})` : ''} a expiré le ${fmtDate(f.expires, false)}.`, '/equipe' + (person ? '?p=' + person.id : ''));
      }
    }
    // tâches en retard (projets et page Tâches)
    for (const p of await db.projects.toArray()) {
      if (p.isTemplate || p.status === 'annule') continue;
      for (const t of p.tasks || []) if (!t.done && (dueOf(t, p) || '9') < today)
        await notify('tache', `tache:${p.id}:${t.id}`, `Tâche en retard (${p.name}) : ${t.text}`, '/projets/' + p.id);
    }
    for (const t of await db.tasks.toArray()) if (!t.done && t.due && t.due.slice(0, 10) < today)
      await notify('tache', `tache:${t.id}`, `Tâche en retard : ${t.text}`, '/taches');
    for (const po of await db.purchaseOrders.where('status').equals('a_approuver').toArray())
      await notify('bon_commande', `po:${po.id}:${po.updatedAt}`, `Le bon de commande ${po.number}${po.supplierName ? ` (${po.supplierName})` : ''} attend une approbation.`, '/bons-de-commande');
  } finally { running = false; }
}

export const markAllRead = () => db.notifications.filter((n) => !n.read).modify({ read: true });
