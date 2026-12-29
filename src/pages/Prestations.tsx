import { Fragment, useEffect, useState } from 'react';
import { confirmBillingInfo } from '../components/BillingCheck';
import { useLiveQuery } from 'dexie-react-hooks';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import AgendaInbox from '../components/AgendaInbox';
import { syncAgenda } from '../agendaSync';
import { Empty, Field, Modal, PageHead, useSettings } from '../components/ui';
import { ChoiceChips, OptNum } from '../components/PrestaRulesEditor';
import { Icon } from '../components/Icon';
import { PrestaCalendar } from '../components/PrestaCalendar';
import { VersionHistory } from '../components/VersionHistory';
import { deletedRecords, localOnly, syncEnabled } from '../sync';
import { ContactForm } from './Contacts';
import { db, getSettings } from '../db';
import { drivingRoute, drivingRouteTo, googleMapsUrl, locate, parsePlace, placeText, searchPlaces, type PlaceHit, type PlaceInfo } from '../geo';
import { DAY_STEPS, stepsOf, toggleStep, effectiveRules, prestaDayHours, prestaDayTitle, roundLabel, prestaPerKm, prestasToInvoice, prestaTotals, statusAfterEnd, travelDestination, PRESTA_VAT, knownPlaceAddress, pastKm, findPlace, freezeRules, type PrestaLine } from '../prestations';
import { createPrestaInvoice, EXTRA_VAT_RATES, prestaInvoiceLines, undoPrestaInvoice, type ExtraInvoiceLine } from '../prestaInvoice';
import type { ClientPrestaRules, Contact, Doc, PrestaDay, PrestaExpense, PrestaExpenseType, Prestation, PrestaStatus, Settings } from '../types';
import { PRESTA_EXPENSE_LABELS, PRESTA_RATE_LABELS, PRESTA_STATUS_LABELS, PRESTA_TRAVEL_LABELS } from '../types';
import { money, round2, save, uid } from '../utils';
import { withEvent } from '../components/DocExtras';
import '../prestations.css';

/*
 * Mes prestations : le propriétaire de FabEvent, technicien freelance pour d'autres sociétés.
 *  - /prestations : à compléter, planifiées, complétées (à facturer), facturées, ignorées ; ajout rapide ; à facturer.
 *  - /prestations/:id : formulaire de fin de presta, pensé pour le téléphone (heures, trajet, frais, récapitulatif).
 * Calculs : src/prestations.ts ; facture : src/prestaInvoice.ts.
 */

type Filter = 'a_completer' | 'planifiee' | 'completee' | 'a_envoyer' | 'facturee' | 'ignoree';
const FILTERS: [Filter, string][] = [
  ['a_completer', 'À compléter'], ['planifiee', 'Planifiées'], ['completee', 'Complétées (à facturer)'], ['a_envoyer', 'À envoyer'], ['facturee', 'Facturées'], ['ignoree', 'Ignorées'],
];

/** Factures des prestas facturées (par id) : tant que la facture est en brouillon, la presta est « à envoyer ». */
function useInvoiceDocs(prestas: Prestation[] | undefined) {
  const ids = Array.from(new Set((prestas || []).filter((p) => p.status === 'facturee' && p.docId).map((p) => p.docId!))).sort();
  const docs = useLiveQuery(() => db.docs.bulkGet(ids), [ids.join(',')]);
  return new Map((docs || []).filter((d): d is Doc => !!d).map((d) => [d.id, d]));
}
/** facturée, mais la facture n'est pas encore marquée « envoyée » */
const isToSend = (p: Prestation, docs: Map<string, Doc>) => p.status === 'facturee' && !!p.docId && docs.get(p.docId)?.status === 'brouillon';

const pad = (n: number) => String(n).padStart(2, '0');
const isoDay = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
function addDays(date: string, n: number) { const d = new Date(`${date}T12:00`); d.setDate(d.getDate() + n); return isoDay(d); }
function datesBetween(a: string, b: string): string[] {
  const out: string[] = [];
  for (let d = a; d <= b && out.length < 62; d = addDays(d, 1)) out.push(d);
  return out.length ? out : [a];
}
const dayShort = (date: string) => new Date(`${date}T12:00`).toLocaleDateString('fr-BE', { weekday: 'short', day: 'numeric', month: 'short' });
const fmtN = (n: number) => String(Math.round(n * 100) / 100).replace('.', ',');
const time = (s: string) => (/T\d{2}:\d{2}/.test(s) ? s.slice(11, 16) : undefined);

/** Totaux d'une presta d'après les règles de son client. */
const totalsOf = (p: Prestation, contact: Contact | undefined, settings: Settings) => prestaTotals(p, effectiveRules(contact, p, settings), settings);

/** Une presta « planifiée » dont la fin est passée devient « à compléter » (enregistré). */
function useAutoStatus(prestas: Prestation[] | undefined) {
  // prestas validées avant que les tarifs soient figés : figées une fois, avec les tarifs actuels
  useEffect(() => {
    const old = (prestas || []).filter((p) => (p.status === 'completee' || p.status === 'facturee') && !p.frozen);
    if (!old.length) return;
    void (async () => {
      const [contacts, settings] = await Promise.all([db.contacts.toArray(), getSettings()]);
      const byId = new Map(contacts.map((c) => [c.id, c]));
      const at = new Date().toISOString();
      // automatique : la date de modification ne change pas (une copie en retard ne doit jamais l'emporter)
      // sur cet appareil seulement (pas envoyé au serveur)
      await localOnly(['prestations'], async () => { for (const p of old) await db.prestations.update(p.id, { frozen: freezeRules(p.contactId ? byId.get(p.contactId) : undefined, settings, at) }); });
    })();
  }, [prestas]);
  useEffect(() => {
    if (!prestas) return;
    const now = new Date();
    const due = prestas.map((p) => [p, statusAfterEnd(p, now)] as const).filter(([p, s]) => s !== p.status);
    // automatique (fin passée) : sur cet appareil seulement, jamais envoyé au serveur — une copie en retard ne peut
    // donc jamais écraser la presta remplie entre-temps (chaque appareil refait ce calcul de son côté)
    if (due.length) void localOnly(['prestations'], async () => { for (const [p, s] of due) await db.prestations.update(p.id, { status: s }); });
  }, [prestas]);
}

/** Jours de la presta : ceux saisis, sinon déduits du début et de la fin (événement d'agenda, ajout rapide). */
function withDays(p: Prestation): Prestation {
  if (p.days?.length) return p;
  const a = p.start.slice(0, 10), b = (p.end || p.start).slice(0, 10);
  const dates = datesBetween(a, b < a ? a : b);
  return { ...p, days: dates.map((date) => ({ id: uid(), date, start: time(p.start), end: time(p.end) })) };
}

const clientsOf = (contacts: Contact[]) => contacts.filter((c) => c.type !== 'lieu').sort((a, b) => (a.company || '').localeCompare(b.company || '', 'fr'));

/** Résumé d'une version de presta (historique, corbeille) : statut, date, horaires, frais. */
function describePresta(v: Prestation): string {
  const days = [...(v.days || [])].sort((a, b) => a.date.localeCompare(b.date));
  const hours = days.map((d) => (d.hours ? `${d.hours} h` : d.start ? `${d.start}${d.end ? `–${d.end}` : ''}` : '')).filter(Boolean);
  return [PRESTA_STATUS_LABELS[v.status] || v.status, v.title, days.length ? dayShort(days[0].date) + (days.length > 1 ? ` (+${days.length - 1} j)` : '') : '',
    hours.length ? hours.join(', ') : '', v.expenses?.length ? `${v.expenses.length} frais` : ''].filter(Boolean).join(' · ');
}

/** Prestas supprimées (gardées par le serveur) : récupérables. */
function DeletedPrestas() {
  const [list, setList] = useState<{ id: string; deletedAt: string; data: Prestation }[] | null>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  if (!syncEnabled()) return null;
  const load = async () => {
    setBusy(true); setErr('');
    try {
      // effacées (gardées par le serveur) + masquées ici (supprimées alors qu'elles venaient de l'agenda, ou retirées par lui)
      const hidden = (await db.prestations.toArray()).filter((x) => x.removed).map((x) => ({ id: x.id, deletedAt: x.updatedAt, data: x }));
      const gone = await deletedRecords<Prestation>('prestations');
      setList([...gone, ...hidden].sort((a, b) => b.deletedAt.localeCompare(a.deletedAt)));
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <div className="versions">
      {list === null ? <button type="button" className="ghost small" disabled={busy} onClick={() => void load()}><Icon name="trash" />{busy ? 'Chargement…' : 'Prestas supprimées (récupérer)'}</button>
        : !list.length ? <p className="muted" style={{ fontSize: 13 }}>Aucune presta supprimée.</p> : (
          <>
            <h3 style={{ margin: '0 0 6px' }}>Prestas supprimées</h3>
            <ul className="versions-list">
              {list.map((x) => (
                <li key={x.id}>
                  <div className="versions-main"><strong>{x.data.title || 'Prestation'}</strong><span className="muted">{describePresta(x.data)} · supprimée le {new Date(x.deletedAt).toLocaleDateString('fr-BE')}</span></div>
                  <button type="button" className="secondary small" onClick={async () => {
                    const back: Prestation = { ...x.data, id: x.id, removed: undefined, agendaGone: undefined };
                    // supprimée depuis l'agenda : elle avait été rangée dans « ignorées » ; elle revient comme presta
                    if (back.status === 'ignoree') back.status = statusAfterEnd({ ...back, status: 'planifiee' });
                    await save(db.prestations, back);
                    setList(list.filter((y) => y.id !== x.id));
                  }}>Récupérer</button>
                </li>
              ))}
            </ul>
          </>
        )}
      {err && <p className="error">{err}</p>}
    </div>
  );
}

/* ---------------------------------------------------------------- liste */

/**
 * Supprime une presta après confirmation. Une presta venue de l'agenda n'est pas effacée mais marquée supprimée
 * (status ignorée + removed) : sinon la prochaine lecture de l'agenda la recréerait. Renvoie false si annulé.
 */
export async function deletePresta(p: Prestation): Promise<boolean> {
  const name = `« ${p.title || 'Prestation'} » du ${new Date(p.start.slice(0, 10) + 'T12:00').toLocaleDateString('fr-BE')}`;
  const warn = p.status === 'facturee' ? '\n\nElle est déjà facturée : la facture, elle, n\'est pas supprimée.' : '';
  if (!confirm(`Supprimer la presta ${name} ?${warn}`)) return false;
  await removePresta(p);
  return true;
}

/**
 * Défaire une ou plusieurs factures de prestas (après confirmation) : les prestas reviennent « à facturer ».
 * Brouillon : la facture est supprimée. Envoyée ou payée : un avoir total l'annule (ouvert ensuite, à envoyer au client).
 * Renvoie l'id du dernier avoir créé (ou undefined), null si annulé.
 */
async function undoInvoices(docIds: string[]): Promise<string | undefined | null> {
  const docs = (await db.docs.bulkGet(docIds)).filter((d): d is Doc => !!d);
  const sent = docs.filter((d) => d.status !== 'brouillon');
  const names = docs.map((d) => d.number).join(', ') || 'la facture';
  const msg = sent.length
    ? `Défaire ${names} ?\n\n${sent.map((d) => d.number).join(', ')} ${sent.length > 1 ? 'ont déjà été envoyées' : 'a déjà été envoyée'} : une facture envoyée ne s'efface pas, un AVOIR total est créé pour l'annuler (à envoyer au client).${sent.length < docs.length ? ' Les brouillons sont simplement supprimés.' : ''}\n\nLes prestas reviennent dans « Complétées (à facturer) ».`
    : `Défaire ${names} ?\n\nLa facture (brouillon, pas encore envoyée) est supprimée et les prestas reviennent dans « Complétées (à facturer) ».`;
  if (!confirm(msg)) return null;
  let credit: string | undefined;
  for (const d of docs) { const r = await undoPrestaInvoice(d.id); if (r.credit) credit = r.credit.id; }
  return credit;
}

/**
 * Supprime une presta (sans demander). Venue d'un agenda (le mien ou celui d'une société) : gardée masquée, sinon la
 * prochaine lecture de l'agenda la recréerait. Récupérable dans « Prestas supprimées ».
 */
async function removePresta(p: Prestation) {
  if (p.agendaUid || p.agendaLinks?.length) await save(db.prestations, { ...p, status: 'ignoree', removed: true, agendaAuto: undefined });
  else await db.prestations.delete(p.id);
}

function PrestaRow({ p, contact, settings, toSend, selected, onSelect }: { p: Prestation; contact?: Contact; settings: Settings; toSend?: boolean; selected?: boolean; onSelect?: () => void }) {
  const nav = useNavigate();
  const selecting = !!onSelect;
  const date = p.days?.length ? [...p.days].sort((a, b) => a.date.localeCompare(b.date))[0].date : p.start.slice(0, 10);
  const nDays = p.days?.length || 1;
  const billed = p.status === 'completee' || p.status === 'facturee';
  const d = new Date(`${date}T12:00`);
  return (
    <div className={'presta-row-wrap' + (selected ? ' selected' : '')}>
    <button type="button" className={'presta-item' + (p.status === 'a_completer' ? ' todo' : '')} onClick={() => (selecting ? onSelect!() : nav('/prestations/' + p.id))}
      aria-label={selecting ? `${selected ? 'Désélectionner' : 'Sélectionner'} ${p.title || 'la prestation'}` : `Modifier ${p.title || 'la prestation'}`} aria-pressed={selecting ? !!selected : undefined}>
      {selecting && <span className={'presta-selbox' + (selected ? ' on' : '')} aria-hidden="true">{selected && <Icon name="check" />}</span>}
      <span className="presta-date"><b>{d.getDate()}</b><small>{d.toLocaleDateString('fr-BE', { month: 'short' })}</small></span>
      <span className="presta-main">
        <strong>{p.title || 'Prestation'}</strong>
        <span className="muted" style={{ display: 'block' }}>
          {contact?.company || 'Client à choisir'}{p.location ? ` · ${p.location}` : ''}{nDays > 1 ? ` · ${nDays} jours` : ''}
        </span>
      </span>
      <span className="presta-amount">
        {billed && contact ? money(totalsOf(p, contact, settings).totalTTC) : p.status === 'a_completer' ? <span className="avail ko">Compléter</span> : ''}
        {p.status === 'facturee' && (toSend ? <span className="badge presta-tosend">À envoyer</span> : <span className="badge">Facturée</span>)}
      </span>
      {!selecting && <Icon name="edit" />}
    </button>
    {!selecting && <button type="button" className="ghost presta-row-del" onClick={() => void deletePresta(p)} aria-label={`Supprimer ${p.title || 'la prestation'}`} title="Supprimer"><Icon name="trash" /></button>}
    </div>
  );
}

/** Prestas complétées (pas encore facturées) d'un client, de la plus ancienne à la plus récente. */
const readyOf = (prestas: Prestation[], contactId: string) => prestas.filter((p) => p.status === 'completee' && p.contactId === contactId).sort((a, b) => a.start.localeCompare(b.start));

/**
 * Préparer la facture d'un client : toutes ses prestas complétées sont cochées (décocher pour les facturer à part),
 * lignes ajoutées à la main (libellé, quantité, prix HT, TVA), totaux en direct, puis « Créer la facture ».
 */
function InvoiceDraft({ contact, prestas, settings, onClose }: { contact: Contact; prestas: Prestation[]; settings: Settings; onClose: () => void }) {
  const nav = useNavigate();
  const ready = readyOf(prestas, contact.id);
  const pending = prestas.filter((p) => p.contactId === contact.id && (p.status === 'a_completer' || (p.status === 'planifiee' && statusAfterEnd(p) === 'a_completer')));
  const [off, setOff] = useState<Set<string>>(new Set());
  const [extras, setExtras] = useState<(ExtraInvoiceLine & { id: string })[]>([]);
  const [busy, setBusy] = useState(false);
  const chosen = ready.filter((p) => !off.has(p.id));
  const t = prestaInvoiceLines(chosen, contact, settings, extras);
  const toggle = (id: string) => setOff((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const setX = (id: string, patch: Partial<ExtraInvoiceLine>) => setExtras((xs) => xs.map((x) => (x.id === id ? { ...x, ...patch } : x)));
  const create = async () => {
    if (!chosen.length) { alert('Coche au moins une presta.'); return; }
    if (!(await confirmBillingInfo(chosen[0].contactId))) return;
    setBusy(true);
    try {
      const doc = await createPrestaInvoice(chosen.map((p) => p.id), { extras });
      nav('/documents/' + doc.id, { replace: true });
    } catch (e) {
      alert((e as Error).message);
      setBusy(false);
    }
  };
  return (
    <Modal title={`Facture · ${contact.company || 'Client'}`} onClose={onClose}>
      {pending.length > 0 && (
        <p className="info" style={{ marginTop: 0 }}>
          <Icon name="warning" /><span>{pending.length} presta{pending.length > 1 ? 's' : ''} de ce client {pending.length > 1 ? 'ne sont' : 'n\'est'} pas encore complétée{pending.length > 1 ? 's' : ''} :{' '}
          {pending.map((p, i) => <span key={p.id}>{i ? ', ' : ''}<Link to={'/prestations/' + p.id} onClick={onClose}>{p.title || 'Prestation'} ({dayShort(p.start.slice(0, 10))})</Link></span>)}
          . Complète-{pending.length > 1 ? 'les' : 'la'} pour {pending.length > 1 ? 'les' : 'l\''}inclure.</span>
        </p>
      )}
      <h3 style={{ margin: '4px 0 8px' }}>Prestations à facturer</h3>
      {!ready.length ? <p className="muted">Aucune presta complétée pour ce client.</p> : (
        <div className="presta-pick">
          {ready.map((p) => {
            const tt = totalsOf(p, contact, settings);
            return (
              <label key={p.id} className="presta-pick-row">
                <input type="checkbox" checked={!off.has(p.id)} onChange={() => toggle(p.id)} />
                <span className="presta-main"><strong>{p.title || 'Prestation'}</strong><span className="muted" style={{ display: 'block' }}>{dayShort(p.start.slice(0, 10))}{(p.days?.length || 1) > 1 ? ` · ${p.days!.length} jours` : ''}{p.location ? ` · ${p.location}` : ''}</span></span>
                <span className="presta-amount">{money(tt.totalHT)} <small className="muted">HT</small></span>
              </label>
            );
          })}
          {ready.length > 1 && <p className="muted" style={{ margin: '4px 0 0' }}>Décoche une presta pour la facturer à part : elle restera dans « À facturer ».</p>}
        </div>
      )}
      <h3 style={{ margin: '16px 0 8px' }}>Lignes en plus</h3>
      {extras.map((x) => (
        <div key={x.id} className="presta-extra">
          <input aria-label="Libellé" placeholder="Libellé (ex. location de matériel)" value={x.label} onChange={(e) => setX(x.id, { label: e.target.value })} />
          <input aria-label="Quantité" type="number" inputMode="decimal" min={0} step="any" value={x.qty} onChange={(e) => setX(x.id, { qty: parseFloat(e.target.value) || 0 })} />
          <input aria-label="Prix unitaire HT" type="number" inputMode="decimal" step="any" placeholder="Prix HT" value={x.price || ''} onChange={(e) => setX(x.id, { price: parseFloat(e.target.value) || 0 })} />
          <select aria-label="TVA" value={x.vat} onChange={(e) => setX(x.id, { vat: Number(e.target.value) })}>
            {EXTRA_VAT_RATES.map((r) => <option key={r} value={r}>{r} %</option>)}
          </select>
          <button type="button" className="ghost" aria-label="Retirer la ligne" onClick={() => setExtras((xs) => xs.filter((y) => y.id !== x.id))}><Icon name="trash" /></button>
        </div>
      ))}
      <button type="button" className="secondary" onClick={() => setExtras((xs) => [...xs, { id: uid(), label: '', qty: 1, price: 0, vat: PRESTA_VAT }])}><Icon name="plus" />Ajouter une ligne</button>
      <div className="presta-total" style={{ marginTop: 16 }}>
        <div><span>Total HT</span><b>{money(t.totalHT)}</b></div>
        <div><span>TVA</span><b>{money(t.tva)}</b></div>
        <div><span>Total TTC</span><b>{money(t.totalTTC)}</b></div>
      </div>
      <div className="presta-actions presta-actions-static">
        <button type="button" className="presta-big" disabled={busy || !chosen.length} onClick={() => void create()}>
          <Icon name="receipt" />{busy ? 'Création…' : `Créer la facture (${chosen.length} presta${chosen.length > 1 ? 's' : ''})`}
        </button>
      </div>
    </Modal>
  );
}

/** À facturer : une ligne par client avec toutes ses prestas complétées ; « Préparer la facture » ouvre InvoiceDraft. */
function ToInvoice({ prestas, contacts, settings }: { prestas: Prestation[]; contacts: Contact[]; settings: Settings }) {
  const [params, setParams] = useSearchParams();
  const cMap = new Map(contacts.map((c) => [c.id, c]));
  const ids = Array.from(new Set(prestas.filter((p) => p.status === 'completee' && p.contactId).map((p) => p.contactId!)));
  const rows = ids.map((id) => ({ contact: cMap.get(id), ready: readyOf(prestas, id) })).filter((r): r is { contact: Contact; ready: Prestation[] } => !!r.contact)
    .sort((a, b) => (a.contact.company || '').localeCompare(b.contact.company || '', 'fr'));
  const openId = params.get('facturer');
  const open = openId ? cMap.get(openId) : undefined;
  const close = () => { const n = new URLSearchParams(params); n.delete('facturer'); setParams(n, { replace: true }); };
  const show = (id: string) => { const n = new URLSearchParams(params); n.set('facturer', id); setParams(n); };
  const all = rows.reduce((a, r) => a + prestaInvoiceLines(r.ready, r.contact, settings).totalTTC, 0);
  return (
    <>
      {rows.length > 0 && (
        <div className="card">
          <h2><Icon name="receipt" />À facturer <span className="muted" style={{ fontWeight: 500, marginLeft: 'auto' }}>{money(all)} TTC</span></h2>
          <div className="presta-groups">
            {rows.map((r) => {
              const t = prestaInvoiceLines(r.ready, r.contact, settings);
              const first = r.ready[0].start.slice(0, 10), last = r.ready[r.ready.length - 1].start.slice(0, 10);
              return (
                <div key={r.contact.id} className="presta-group">
                  <div>
                    <strong>{r.contact.company || 'Client'}</strong>
                    <div className="muted">{r.ready.length} presta{r.ready.length > 1 ? 's' : ''} · {first === last ? dayShort(first) : `${dayShort(first)} → ${dayShort(last)}`}</div>
                    <div><strong>{money(t.totalTTC)}</strong> <span className="muted">TTC ({money(t.totalHT)} HT)</span></div>
                  </div>
                  <button type="button" onClick={() => show(r.contact.id)}>Préparer la facture</button>
                </div>
              );
            })}
          </div>
        </div>
      )}
      {open && <InvoiceDraft key={open.id} contact={open} prestas={prestas} settings={settings} onClose={close} />}
    </>
  );
}

/** À envoyer : factures de prestas encore en brouillon ; elles y restent tant que je ne les marque pas « envoyées ». */
function ToSend({ prestas, docs, contacts }: { prestas: Prestation[]; docs: Map<string, Doc>; contacts: Contact[] }) {
  const nav = useNavigate();
  const cMap = new Map(contacts.map((c) => [c.id, c]));
  const byDoc = new Map<string, Prestation[]>();
  for (const p of prestas) if (isToSend(p, docs)) byDoc.set(p.docId!, [...(byDoc.get(p.docId!) || []), p]);
  if (!byDoc.size) return null;
  const rows = [...byDoc.entries()].map(([id, ps]) => ({ doc: docs.get(id)!, ps })).sort((a, b) => a.doc.createdAt.localeCompare(b.doc.createdAt));
  const sent = async (d: Doc) => {
    const fresh = await db.docs.get(d.id);
    if (fresh && fresh.status === 'brouillon') await save(db.docs, withEvent({ ...fresh, status: 'envoye' }, 'statut : Envoyé'));
  };
  return (
    <div className="card" style={{ marginTop: 16 }}>
      <h2><Icon name="send" />À envoyer <span className="muted" style={{ fontWeight: 500, marginLeft: 'auto' }}>{money(rows.reduce((a, r) => a + r.doc.snapshot.totalTTC, 0))} TTC</span></h2>
      <p className="muted" style={{ margin: '0 0 10px', fontSize: 13 }}>Factures créées, pas encore marquées « envoyées » : elles restent ici jusque-là.</p>
      <div className="presta-groups">
        {rows.map(({ doc, ps }) => {
          const c = ps[0].contactId ? cMap.get(ps[0].contactId) : undefined;
          return (
            <div key={doc.id} className="presta-group">
              <div>
                <strong>{c?.company || 'Client'}</strong> <span className="muted">· {doc.number}</span>
                <div className="muted">{ps.length} presta{ps.length > 1 ? 's' : ''} · créée le {new Date(doc.createdAt).toLocaleDateString('fr-BE')}</div>
                <div><strong>{money(doc.snapshot.totalTTC)}</strong> <span className="muted">TTC</span></div>
              </div>
              <div className="presta-group-actions">
                <button type="button" className="secondary" onClick={() => nav('/documents/' + doc.id)}>Ouvrir la facture</button>
                <button type="button" onClick={() => void sent(doc)}><Icon name="check" />Marquer envoyée</button>
                <button type="button" className="ghost" onClick={() => void undoInvoices([doc.id])}><Icon name="reset" />Défaire</button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/**
 * Lieu de la fenêtre « Nouvelle presta » : champ + loupe (recherche par nom, plus proche du domicile d'abord).
 * Un lieu choisi remplit l'adresse complète et, s'il a un nom, s'ajoute à mes lieux.
 */
function QuickPlace({ value, onChange, contacts }: { value: string; onChange: (v: string) => void; contacts: Contact[] }) {
  const settings = useSettings();
  const [hits, setHits] = useState<PlaceHit[] | undefined>(undefined);
  const [msg, setMsg] = useState('');
  const find = async () => {
    const q = value.trim();
    if (q.length < 3) { setMsg('Tape au moins 3 lettres du nom ou de l\'adresse.'); return; }
    setMsg('Recherche…'); setHits(undefined);
    try {
      const home = settings.presta?.homeAddress?.trim();
      const list = await searchPlaces(q, home ? await locate(home) : undefined);
      setHits(list); setMsg(list.length ? '' : 'Aucun lieu trouvé.');
    } catch (e) { setMsg('Recherche impossible : ' + (e as Error).message); }
  };
  const pick = async (h: PlaceHit) => {
    setHits(undefined);
    onChange(placeText(h));
    if (h.name && !findPlace(h.name, contacts)) {
      await save(db.contacts, { type: 'lieu', company: h.name, address: h.address, postalCode: h.postalCode, city: h.city });
      setMsg(`« ${h.name} » ajouté à tes lieux.`);
    } else setMsg('');
  };
  return (
    <>
      <div className="presta-km">
        <input value={value} list="presta-lieux-q" onChange={(e) => onChange(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void find(); } }} placeholder="Adresse ou nom du lieu" aria-label="Lieu" />
        <button type="button" className="secondary" onClick={() => void find()} aria-label="Chercher le lieu" title="Chercher le lieu"><Icon name="search" /></button>
      </div>
      <datalist id="presta-lieux-q">{contacts.filter((c) => c.type === 'lieu' && c.company).map((c) => <option key={c.id} value={c.company} />)}</datalist>
      {msg && <span className="muted" style={{ fontWeight: 400 }}>{msg}</span>}
      {hits && (
        <div className="presta-hits" role="listbox" aria-label="Lieux trouvés">
          {hits.map((h, i) => (
            <button key={i} type="button" role="option" aria-selected={false} className="presta-hit" onClick={() => void pick(h)}>
              <Icon name="pin" />
              <span><strong>{h.name || h.address || h.label}</strong><small>{[h.name ? h.address : '', [h.postalCode, h.city].filter(Boolean).join(' ')].filter(Boolean).join(', ')}</small></span>
            </button>
          ))}
          <a className="presta-hit muted" href={googleMapsUrl(value)} target="_blank" rel="noreferrer"><Icon name="external" /><span>Pas dans la liste ? Chercher dans Google Maps, puis copie l'adresse ici</span></a>
        </div>
      )}
    </>
  );
}

function QuickAdd({ contacts, onClose }: { contacts: Contact[]; onClose: () => void }) {
  const nav = useNavigate();
  const today = isoDay(new Date());
  const [f, setF] = useState({ contactId: '', title: '', from: today, to: today, start: '08:00', end: '17:00', location: '' });
  const [newClient, setNewClient] = useState<false | 'new' | 'edit'>(false);
  const set = (k: keyof typeof f, v: string) => setF({ ...f, [k]: v, ...(k === 'from' && f.to < v ? { to: v } : {}) });
  const clients = clientsOf(contacts);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const c = clients.find((x) => x.id === f.contactId);
    const dates = datesBetween(f.from, f.to < f.from ? f.from : f.to);
    const draft: Omit<Prestation, 'id' | 'createdAt' | 'updatedAt'> = {
      contactId: f.contactId || undefined, title: f.title.trim() || c?.company || 'Prestation', location: f.location.trim() || undefined,
      start: `${dates[0]}T${f.start || '00:00'}`, end: `${dates[dates.length - 1]}T${f.end || '23:59'}`,
      days: dates.map((date) => ({ id: uid(), date, start: f.start || undefined, end: f.end || undefined })), status: 'planifiee', source: 'manuel',
    };
    const status = statusAfterEnd(draft);
    const saved = await save(db.prestations, { ...draft, status });
    onClose();
    // presta déjà passée : directement au formulaire de fin
    if (status === 'a_completer') nav('/prestations/' + saved.id);
  };
  const editing = newClient === 'edit' ? clients.find((c) => c.id === f.contactId) : undefined;
  if (newClient) {
    return (
      <Modal title={editing ? 'Modifier le client' : 'Nouveau client'} onClose={() => setNewClient(false)} wide>
        <ContactForm initial={editing || { type: 'client', company: '' }} onDone={(c) => { setNewClient(false); if (c) setF({ ...f, contactId: c.id }); }} />
      </Modal>
    );
  }
  return (
    <Modal title="Nouvelle presta" onClose={onClose}>
      <form className="presta-stack presta-form" style={{ padding: 0 }} onSubmit={submit}>
        <Field label="Client">
          <div className="presta-km">
            <select value={f.contactId} onChange={(e) => set('contactId', e.target.value)} autoFocus>
              <option value="">— Choisir —</option>
              {clients.map((c) => <option key={c.id} value={c.id}>{c.company}</option>)}
            </select>
            {f.contactId && <button type="button" className="secondary" onClick={() => setNewClient('edit')} aria-label="Modifier le client" title="Modifier le client"><Icon name="edit" /></button>}
            <button type="button" className="secondary" onClick={() => setNewClient('new')} aria-label="Nouveau client" title="Nouveau client"><Icon name="plus" /></button>
          </div>
        </Field>
        <Field label="Titre (facultatif)"><input value={f.title} onChange={(e) => set('title', e.target.value)} placeholder="Montage salon, régie concert…" /></Field>
        <div className="presta-row2">
          <Field label="Du"><input type="date" required value={f.from} onChange={(e) => set('from', e.target.value)} /></Field>
          <Field label="Au"><input type="date" required value={f.to} min={f.from} onChange={(e) => set('to', e.target.value)} /></Field>
        </div>
        <div className="presta-row2">
          <Field label="Début"><QuarterTime label="Début" required value={f.start} onChange={(v) => set('start', v || '')} /></Field>
          <Field label="Fin"><QuarterTime label="Fin" required value={f.end} onChange={(v) => set('end', v || '')} /></Field>
        </div>
        <Field label="Lieu"><QuickPlace value={f.location} onChange={(v) => set('location', v)} contacts={contacts} /></Field>
        <button type="submit" className="presta-big">Ajouter la presta</button>
      </form>
    </Modal>
  );
}

function PrestaList() {
  const [params, setParams] = useSearchParams();
  const prestas = useLiveQuery(() => db.prestations.toArray(), []);
  const contacts = useLiveQuery(() => db.contacts.toArray(), []) || [];
  const settings = useSettings();
  const [adding, setAdding] = useState(false);
  const nav = useNavigate();
  useAutoStatus(prestas);
  // lien d'un rappel pour un événement d'agenda pas encore importé (#/prestations?agenda=<uid>) :
  // on lit l'agenda si besoin, puis on ouvre directement le formulaire de ce job
  const agendaUid = params.get('agenda');
  const [agendaMsg, setAgendaMsg] = useState('');
  useEffect(() => {
    if (!agendaUid) return;
    let alive = true;
    void (async () => {
      const find = () => db.prestations.where('agendaUid').equals(agendaUid).first();
      let found = await find();
      if (!found) {
        setAgendaMsg('Lecture de ton agenda…');
        try { await syncAgenda(); } catch { /* agenda injoignable : message ci-dessous */ }
        found = await find();
      }
      if (!alive) return;
      if (found) nav('/prestations/' + found.id, { replace: true });
      else setAgendaMsg('Ce job n\'est plus dans ton agenda (supprimé ou déplacé ?).');
    })();
    return () => { alive = false; };
  }, [agendaUid]); // eslint-disable-line react-hooks/exhaustive-deps
  const all = (prestas || []).filter((p) => !p.removed);
  const cMap = new Map(contacts.map((c) => [c.id, c]));
  const docs = useInvoiceDocs(prestas);
  /** sélection de plusieurs prestas (suppression en une fois) */
  const [picked, setPicked] = useState<Set<string> | null>(null);
  useEffect(() => { setPicked(null); }, [params.get('filtre')]); // eslint-disable-line react-hooks/exhaustive-deps
  const toggle = (id: string) => setPicked((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const removeMany = async (ids: string[]) => {
    const ps = all.filter((p) => ids.includes(p.id));
    if (!ps.length) return;
    const billed = ps.filter((p) => p.status === 'facturee').length;
    if (!confirm(`Supprimer ${ps.length} presta${ps.length > 1 ? 's' : ''} ?${billed ? `\n\n${billed} déjà facturée${billed > 1 ? 's' : ''} : les factures, elles, ne sont pas supprimées.` : ''}\n\nRécupérables ensuite dans « Prestas supprimées ».`)) return;
    for (const p of ps) await removePresta(p);
    setPicked(null);
  };
  const inFilter = (p: Prestation, f: Filter) => (f === 'a_envoyer' ? isToSend(p, docs) : f === 'facturee' ? p.status === 'facturee' && !isToSend(p, docs) : p.status === f);
  const count = (f: Filter) => all.filter((p) => inFilter(p, f)).length;
  const asked = params.get('filtre') as Filter | 'calendrier' | null;
  const calendar = asked === 'calendrier';
  const filter: Filter = asked && FILTERS.some(([k]) => k === asked) ? asked as Filter : count('a_completer') ? 'a_completer' : 'planifiee';
  const month = /^\d{4}-\d{2}$/.test(params.get('mois') || '') ? params.get('mois')! : isoDay(new Date()).slice(0, 7);
  // planifiées : la prochaine d'abord ; tout le reste (à compléter, complétées…) : la plus récente d'abord
  const list = all.filter((p) => inFilter(p, filter)).sort((a, b) => (filter === 'planifiee' ? a.start.localeCompare(b.start) : b.start.localeCompare(a.start)));
  const todo = count('a_completer');
  return (
    <>
      <PageHead title="Mes prestations" subtitle="Mes jobs de technicien pour d'autres sociétés">
        <button type="button" onClick={() => setAdding(true)}><Icon name="plus" />Presta</button>
      </PageHead>
      {agendaUid && agendaMsg && <p className="info">{agendaMsg}</p>}
      {todo > 0 && (calendar || filter !== 'a_completer') && (
        <button type="button" className="info presta-item todo" style={{ marginBottom: 12 }} onClick={() => setParams({ filtre: 'a_completer' })}>
          <Icon name="warning" /><span className="presta-main"><strong>{todo} presta{todo > 1 ? 's' : ''} à compléter</strong><span className="muted" style={{ display: 'block' }}>Heures, trajet et frais : 1 minute chacune.</span></span><Icon name="chevron-right" />
        </button>
      )}
      <nav className="presta-filters" aria-label="Filtrer les prestations">
        <button type="button" aria-pressed={calendar} className={calendar ? 'on' : ''} onClick={() => setParams({ filtre: 'calendrier' })}>
          <Icon name="calendar" />Calendrier
        </button>
        {FILTERS.map(([k, label]) => {
          const n = count(k);
          return (
            <button key={k} type="button" aria-pressed={!calendar && filter === k} className={(!calendar && filter === k ? 'on' : '') + (k === 'a_completer' && n ? ' hot' : '')} onClick={() => setParams(k === 'a_completer' ? {} : { filtre: k })}>
              {label} {n > 0 && <span className="n">{n}</span>}
            </button>
          );
        })}
      </nav>
      {prestas === undefined ? <p className="muted">Chargement…</p> : calendar ? (
        <PrestaCalendar prestas={all} month={month} onMonth={(m) => setParams({ filtre: 'calendrier', mois: m })}
          label={(p) => (p.contactId && cMap.get(p.contactId)?.company) || p.title || 'Presta'}
          amount={(p) => { const c = p.contactId ? cMap.get(p.contactId) : undefined; return c ? totalsOf(p, c, settings).totalTTC : 0; }}
          renderRow={(p) => <PrestaRow p={p} contact={p.contactId ? cMap.get(p.contactId) : undefined} settings={settings} toSend={isToSend(p, docs)} />} />
      ) : !list.length ? (
        <Empty>{filter === 'a_completer' ? 'Rien à compléter : tout est à jour.' : filter === 'planifiee' ? 'Aucune presta prévue. Ajoute-en une avec « + Presta ».' : 'Aucune presta ici.'}</Empty>
      ) : (
        <>
          <div className="presta-select-bar">
            {picked === null ? (
              <button type="button" className="ghost small" onClick={() => setPicked(new Set())}><Icon name="checklist" />Sélectionner</button>
            ) : (
              <>
                <button type="button" className="ghost small" onClick={() => setPicked(picked.size === list.length ? new Set() : new Set(list.map((p) => p.id)))}>
                  {picked.size === list.length ? 'Tout désélectionner' : `Tout sélectionner (${list.length})`}
                </button>
                {(filter === 'facturee' || filter === 'a_envoyer') && !calendar && (() => {
                  const ids = [...new Set(all.filter((p) => picked.has(p.id) && p.docId).map((p) => p.docId!))];
                  return <button type="button" className="secondary small" disabled={!ids.length} onClick={async () => {
                    const credit = await undoInvoices(ids);
                    if (credit === null) return;
                    setPicked(null);
                    if (credit) nav('/documents/' + credit);
                  }}><Icon name="reset" />Défaire la facture{ids.length > 1 ? `s (${ids.length})` : ''}</button>;
                })()}
                <button type="button" className="danger small" disabled={!picked.size} onClick={() => void removeMany([...picked])}><Icon name="trash" />Supprimer{picked.size ? ` (${picked.size})` : ''}</button>
                <button type="button" className="secondary small" onClick={() => setPicked(null)}>Annuler</button>
              </>
            )}
          </div>
          <div className="presta-list">{list.map((p) => <PrestaRow key={p.id} p={p} contact={p.contactId ? cMap.get(p.contactId) : undefined} settings={settings} toSend={isToSend(p, docs)}
            selected={picked?.has(p.id)} onSelect={picked ? () => toggle(p.id) : undefined} />)}</div>
        </>
      )}
      {/* d'abord mes prestas récentes (ci-dessus), puis les jobs de l'agenda à trier, puis ce qui reste à facturer */}
      <div style={{ marginTop: 16 }}><AgendaInbox /></div>
      <div style={{ marginTop: 16 }}><ToInvoice prestas={all} contacts={contacts} settings={settings} /></div>
      <ToSend prestas={all} docs={docs} contacts={contacts} />
      <DeletedPrestas />
      {adding && <QuickAdd contacts={contacts} onClose={() => setAdding(false)} />}
    </>
  );
}

/* ---------------------------------------------------------------- formulaire de fin de presta */

function Stepper({ value, onChange, min = 0, max = 9, label }: { value: number; onChange: (n: number) => void; min?: number; max?: number; label: string }) {
  return (
    <span className="presta-step" role="group" aria-label={label}>
      <button type="button" aria-label={`${label} : moins`} disabled={value <= min} onClick={() => onChange(Math.max(min, value - 1))}>−</button>
      <span aria-live="polite">{value}</span>
      <button type="button" aria-label={`${label} : plus`} disabled={value >= max} onClick={() => onChange(Math.min(max, value + 1))}>+</button>
    </span>
  );
}

/** Heure au quart d'heure : deux listes (heure, minutes 00/15/30/45) au lieu de l'horloge du téléphone. */
function QuarterTime({ value, onChange, label, required }: { value?: string; onChange: (v: string | undefined) => void; label: string; required?: boolean }) {
  const [hh, mm] = (value || '').split(':');
  const mins = ['00', '15', '30', '45'];
  // une heure venue de l'agenda hors quart d'heure reste visible telle quelle
  if (mm && !mins.includes(mm)) mins.push(mm);
  return (
    <div className="presta-time">
      <select aria-label={label + ' (heure)'} value={hh || ''} required={required} onChange={(e) => onChange(e.target.value ? `${e.target.value}:${mm && mins.includes(mm) ? mm : '00'}` : undefined)}>
        {!required && <option value="">--</option>}
        {Array.from({ length: 24 }, (_, i) => String(i).padStart(2, '0')).map((x) => <option key={x} value={x}>{x} h</option>)}
      </select>
      <select aria-label={label + ' (minutes)'} value={mm || '00'} disabled={!hh} onChange={(e) => onChange(`${hh}:${e.target.value}`)}>
        {mins.sort().map((x) => <option key={x} value={x}>{x}</option>)}
      </select>
    </div>
  );
}

interface DayExpenses {
  /** frais datés de ce jour */
  list: PrestaExpense[];
  add: (type: PrestaExpenseType) => void;
  set: (id: string, patch: Partial<PrestaExpense>) => void;
  remove: (id: string) => void;
  focus: string;
}

function ExpenseRow({ e, x }: { e: PrestaExpense; x: Pick<DayExpenses, 'set' | 'remove' | 'focus'> }) {
  return (
    <div className="presta-exp">
      <span className="lbl">{e.type === 'autre' ? 'Autre' : PRESTA_EXPENSE_LABELS[e.type]}</span>
      <input value={e.label || ''} onChange={(ev) => x.set(e.id, { label: ev.target.value || undefined })} placeholder={e.type === 'autre' ? 'Quoi ?' : 'Détail (facultatif)'} aria-label="Détail du frais" />
      <OptNum value={e.amount || undefined} onChange={(n) => x.set(e.id, { amount: n || 0 })} placeholder="€ TTC" aria-label="Montant TTC"
        {...(x.focus === e.id ? { id: 'presta-exp-focus' } : {})} />
      <button type="button" className="ghost" onClick={() => x.remove(e.id)} aria-label="Retirer ce frais"><Icon name="trash" /></button>
    </div>
  );
}

function DayCard({ d, onChange, onRemove, travel, meal, index, round, lines, exp }: {
  d: PrestaDay; onChange: (d: PrestaDay) => void; onRemove?: () => void; travel: boolean; meal: number; index: number; round: number;
  /** lignes de la facture pour ce jour */
  lines: PrestaLine[]; exp: DayExpenses;
}) {
  const h = prestaDayHours(d, round);
  const set = <K extends keyof PrestaDay>(k: K, v: PrestaDay[K]) => { const n = { ...d, [k]: v }; if (v === undefined) delete n[k]; onChange(n); };
  const setLabel = (v: string) => {
    const n = { ...d };
    // saisie à la main : l'agenda ne la remplace plus ; vidée : l'agenda reprend la main
    if (v.trim()) { n.label = v; n.labelManual = true; } else { delete n.label; delete n.labelManual; }
    onChange(n);
  };
  const trajet = lines.find((l) => l.kind === 'trajet');
  const total = round2(lines.reduce((a, l) => a + l.totalHT, 0));
  return (
    <div className="presta-day">
      <div className="presta-day-head">
        <input type="date" value={d.date} onChange={(e) => e.target.value && set('date', e.target.value)} aria-label={`Date du jour ${index + 1}`} />
        {onRemove && <button type="button" className="ghost" onClick={onRemove} aria-label={`Retirer le jour ${index + 1}`}><Icon name="trash" /></button>}
      </div>
      <Field label="Étape (facultatif)">
        <input value={d.label || ''} onChange={(e) => setLabel(e.target.value)} placeholder="ex. Montage" aria-label={`Étape du jour ${index + 1}`} />
        <div className="chips presta-steps">
          {DAY_STEPS.map((k) => {
            const on = stepsOf(d.label).includes(k);
            return <button key={k} type="button" className={`chip${on ? ' on' : ''}`} aria-pressed={on} onClick={() => setLabel(toggleStep(d.label, k))}>{k}</button>;
          })}
        </div>
      </Field>
      <div className="presta-row3">
        <Field label="Début"><QuarterTime label="Début" value={d.start} onChange={(v) => set('start', v)} /></Field>
        <Field label="Fin"><QuarterTime label="Fin" value={d.end} onChange={(v) => set('end', v)} /></Field>
        <Field label="Pause (min)"><OptNum value={d.breakMinutes} onChange={(n) => set('breakMinutes', n)} placeholder="0" /></Field>
      </div>
      <Field label="Ou heures prestées"><OptNum value={d.hours} onChange={(n) => set('hours', n)} placeholder={h ? fmtN(h) : 'ex. 8'} aria-label={`Heures prestées du jour ${index + 1}`} /></Field>
      <div className="presta-day-sum">
        = <strong>{fmtN(h)} h</strong> prestées{d.hours != null ? ' (saisies)' : ''}{round ? <span className="muted"> · arrondi {roundLabel(round)}</span> : null}
      </div>
      {travel && (
        <div className="presta-day-part">
          <h3>Trajet</h3>
          <div className="presta-day-line">
            <span>Allers-retours</span>
            <Stepper label={`Allers-retours du jour ${index + 1}`} value={d.trips ?? 1} onChange={(n) => set('trips', n === 1 ? undefined : n)} />
          </div>
          <span className="muted">{trajet ? <>{trajet.libellé.replace(/^Déplacement[^:]*: /, '')} · <strong>{money(trajet.totalHT)}</strong></> : (d.trips ?? 1) === 0 ? 'Pas de trajet ce jour.' : 'Aucun km facturé ce jour.'}</span>
        </div>
      )}
      <div className="presta-day-part">
        <h3>Repas et frais du jour</h3>
        {meal > 0 && (
          <label className="check-row">
            <input type="checkbox" checked={d.meal !== false} onChange={(e) => set('meal', e.target.checked ? undefined : false)} /> Forfait repas du client ({money(meal)})
          </label>
        )}
        {exp.list.map((e) => <ExpenseRow key={e.id} e={e} x={exp} />)}
        <div className="presta-quick presta-quick-sm">
          {(['parking', 'repas', 'autre'] as PrestaExpenseType[]).map((t) => (
            <button key={t} type="button" className="secondary" onClick={() => exp.add(t)}><Icon name="plus" />{t === 'autre' ? 'Autre' : PRESTA_EXPENSE_LABELS[t]}</button>
          ))}
        </div>
      </div>
      <div className="presta-day-total"><span>Total du jour</span><strong>{money(total)}</strong></div>
    </div>
  );
}

function PrestaForm({ id }: { id: string }) {
  const nav = useNavigate();
  const settings = useSettings();
  const stored = useLiveQuery(async () => (await db.prestations.get(id)) ?? null, [id]);
  const contacts = useLiveQuery(() => db.contacts.toArray(), []) || [];
  const allPrestas = useLiveQuery(() => db.prestations.toArray(), []) || [];
  const [p, setP] = useState<Prestation | null>(null);
  const [kmMsg, setKmMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const [newClient, setNewClient] = useState<false | 'new' | 'edit'>(false);
  const [focusExp, setFocusExp] = useState('');
  /** lieu inconnu à ajouter à mes lieux (proposition à vérifier) */
  const [newPlace, setNewPlace] = useState<PlaceInfo | null>(null);
  const [placeMsg, setPlaceMsg] = useState('');
  const [placeAt, setPlaceAt] = useState<'lieu' | 'trajet'>('lieu');
  /** résultats de « Chercher » sous le champ Lieu (undefined = pas de recherche en cours) */
  const [hits, setHits] = useState<PlaceHit[] | undefined>(undefined);
  const [searching, setSearching] = useState('');
  useEffect(() => { if (stored && (!p || p.id !== stored.id)) setP(withDays(stored)); }, [stored]); // eslint-disable-line react-hooks/exhaustive-deps
  // ouverte depuis un mail ou une notification sur un autre appareil : la presta peut arriver par la synchro
  // quelques secondes après ; on attend avant d'afficher « introuvable »
  const [waited, setWaited] = useState(false);
  useEffect(() => { const h = setTimeout(() => setWaited(true), 8000); return () => clearTimeout(h); }, [id]);

  if (stored === undefined || (stored === null && !waited)) return <p className="muted">Chargement…</p>;
  if (stored === null) return <Empty>Presta introuvable. <Link to="/prestations">Retour à mes prestations</Link></Empty>;
  if (!p) return <p className="muted">Chargement…</p>;

  const clients = clientsOf(contacts);
  const contact = p.contactId ? contacts.find((c) => c.id === p.contactId) : undefined;
  const rules = effectiveRules(contact, p, settings);
  // règles sans les changements propres à cette presta (client + paramètres généraux) : valeurs proposées en gris
  const base = effectiveRules(contact, { rules: undefined, frozen: p.frozen }, settings);
  const hasRules = !!contact?.prestaRules || !!settings.presta?.defaultRules;
  const totals = prestaTotals(p, rules, settings);
  const dest = travelDestination(p, rules);
  const home = settings.presta?.homeAddress?.trim();
  const travelOn = rules.travel !== 'aucun';
  const days = p.days;

  const upd = (ch: Partial<Prestation>) => setP({ ...p, ...ch });
  /** surcharge d'une règle du client pour cette presta (supprimée si identique à celle du client ou vide) */
  const setRule = <K extends keyof ClientPrestaRules>(k: K, v: ClientPrestaRules[K]) => {
    const r: ClientPrestaRules = { ...p.rules, [k]: v };
    if (v === undefined || v === base[k]) delete r[k];
    upd({ rules: Object.keys(r).length ? r : undefined });
  };
  /**
   * Lieu pas encore dans mes lieux : ajouté tout seul quand le texte donne nom + adresse + code postal
   * (« Tour & Taxis - Sheds Rue Picard 3 1000 Bruxelles »), sinon proposé, complété par ce que la carte a trouvé.
   */
  const offerPlace = async (found?: PlaceInfo, ask = false) => {
    const loc = p.location?.trim();
    if (!loc || findPlace(loc, contacts)) return;
    const t = parsePlace(loc);
    const info: PlaceInfo = { name: t.name || (t.address ? undefined : loc), address: t.address || found?.address, postalCode: t.postalCode || found?.postalCode, city: t.city || found?.city };
    if (!ask && t.name && t.address && t.postalCode) return addPlace(info);
    setPlaceAt(ask ? 'lieu' : 'trajet');
    setNewPlace(info);
  };
  const addPlace = async (info: PlaceInfo) => {
    if (!info.name?.trim()) { setPlaceMsg('Donne un nom au lieu.'); return; }
    await save(db.contacts, { type: 'lieu', company: info.name.trim(), address: info.address?.trim() || undefined, postalCode: info.postalCode?.trim() || undefined, city: info.city?.trim() || undefined });
    setNewPlace(null);
    setPlaceMsg(`« ${info.name.trim()} » ajouté à tes lieux.`);
    if (placeAt === 'trajet') setKmMsg((m) => `${m} · « ${info.name!.trim()} » ajouté à tes lieux`);
  };
  /** « Chercher » : lieux correspondant au texte saisi, les plus proches du domicile d'abord. */
  const findPlaces = async () => {
    const q = p.location?.trim();
    if (!q || q.length < 3) { setSearching('Tape au moins 3 lettres du nom ou de l\'adresse.'); return; }
    setSearching('Recherche…'); setHits(undefined); setNewPlace(null);
    try {
      const near = home ? await locate(home) : undefined;
      const list = await searchPlaces(q, near);
      setHits(list);
      setSearching(list.length ? '' : 'Aucun lieu trouvé.');
    } catch (e) {
      setSearching('Recherche impossible : ' + (e as Error).message);
    }
  };
  /** Lieu choisi dans la liste : lieu complet dans la presta, km calculés, ajouté à mes lieux s'il a un nom. */
  const pickPlace = async (h: PlaceHit) => {
    setHits(undefined); setSearching('');
    const text = placeText(h);
    upd({ location: text, kmManual: undefined, oneWayKm: undefined });
    if (h.name && !findPlace(h.name, contacts)) await addPlace(h);
    if (!home || p.companyVehicle) return;
    setKmMsg('Calcul en cours…');
    try {
      const r = await drivingRouteTo(home, h);
      upd({ location: text, kmManual: undefined, oneWayKm: r.km });
      setKmMsg(`${r.km} km aller${r.estimated ? ' (estimation)' : ''} · ${r.minutes} min`);
    } catch (e) {
      setKmMsg('Calcul impossible : ' + (e as Error).message);
    }
  };
  /** Retirer une ligne calculée depuis le récapitulatif : déplacement d'un jour, forfait repas, frais. */
  const removeLine = (l: PrestaLine): (() => void) | undefined => {
    if (l.kind === 'trajet' && l.date) return () => upd({ days: days.map((d) => (d.date === l.date ? { ...d, trips: 0 } : d)) });
    if (l.kind === 'repas' && l.date) return () => upd({ days: days.map((d) => (d.date === l.date ? { ...d, meal: false } : d)) });
    if (l.kind === 'frais' && l.ref) return () => upd({ expenses: (p.expenses || []).filter((x) => x.id !== l.ref) });
    return undefined;
  };
  const setDay = (i: number, d: PrestaDay) => {
    const was = days[i]?.date;
    const next = days.map((x, j) => (j === i ? d : x));
    // jour déplacé à une autre date : ses frais le suivent (sauf si un autre jour garde cette date)
    const follow = was && was !== d.date && !next.some((x) => x.date === was);
    upd({ days: next, ...(follow && p.expenses?.some((e) => e.date === was) ? { expenses: p.expenses.map((e) => (e.date === was ? { ...e, date: d.date } : e)) } : {}) });
  };
  /** retirer un jour : ses frais restent, sans date (à rattacher à un autre jour) */
  const removeDay = (i: number) => {
    const gone = days[i].date;
    const next = days.filter((_, j) => j !== i);
    const orphan = !next.some((x) => x.date === gone) && p.expenses?.some((e) => e.date === gone);
    upd({ days: next, ...(orphan ? { expenses: p.expenses!.map((e) => { if (e.date !== gone) return e; const n = { ...e }; delete n.date; return n; }) } : {}) });
  };
  const addDay = () => {
    const last = [...days].sort((a, b) => a.date.localeCompare(b.date))[days.length - 1];
    upd({ days: [...days, { id: uid(), date: last ? addDays(last.date, 1) : isoDay(new Date()), start: last?.start, end: last?.end, breakMinutes: last?.breakMinutes }] });
  };
  const kmValue = p.companyVehicle ? rules.depotKm : p.oneWayKm;
  const setKm = (n: number | undefined) => (p.companyVehicle ? setRule('depotKm', n) : upd({ oneWayKm: n, kmManual: n != null ? true : undefined }));
  const computeKm = async () => {
    if (!home) return setKmMsg('Renseigne ton adresse de domicile dans Paramètres › Mes prestations.');
    if (!dest.address.trim()) return setKmMsg(p.companyVehicle ? 'Adresse du dépôt inconnue : renseigne-la dans la fiche du client.' : 'Renseigne d\'abord le lieu.');
    // simple nom de lieu (« La Sucrerie ») : l'adresse d'un lieu connu (Lieux), sinon la recherche par nom
    const known = p.companyVehicle ? undefined : knownPlaceAddress(dest.address, contacts);
    setKmMsg('Calcul en cours…');
    try {
      const r = await drivingRoute(home, known?.address || dest.address);
      if (known) r.approx = `${known.name} : ${known.address}`;
      else if (!p.companyVehicle) void offerPlace(r.to);
      if (p.companyVehicle) setRule('depotKm', r.km); else upd({ oneWayKm: r.km, kmManual: undefined });
      setKmMsg(`${r.km} km aller${r.estimated ? ' (estimation)' : ''} · ${r.minutes} min${r.approx ? ` · calculé vers « ${r.approx} » : vérifie les km` : ''}`);
    } catch (e) {
      setKmMsg('Calcul impossible : ' + (e as Error).message);
    }
  };
  const addExpense = (type: PrestaExpenseType, date: string) => {
    const e = { id: uid(), type, amount: 0, date };
    upd({ expenses: [...(p.expenses || []), e] });
    setFocusExp(e.id);
  };
  const setExpense = (id: string, patch: Partial<PrestaExpense>) => upd({ expenses: (p.expenses || []).map((x) => (x.id === id ? { ...x, ...patch } : x)) });
  const removeExpense = (id: string) => upd({ expenses: (p.expenses || []).filter((x) => x.id !== id) });
  /** frais sans date, ou datés d'un jour qui n'est plus dans la presta */
  const loose = (p.expenses || []).filter((e) => !e.date || !days.some((d) => d.date === e.date));

  /** dates de la presta recalculées d'après ses jours */
  const normalized = (): Prestation => {
    const sorted = [...days].sort((a, b) => a.date.localeCompare(b.date));
    const first = sorted[0], last = sorted[sorted.length - 1];
    const expenses = (p.expenses || []).filter((e) => e.amount > 0 || e.label);
    return {
      ...p, days: sorted, expenses: expenses.length ? expenses : undefined,
      ...(first ? { start: `${first.date}T${first.start || '00:00'}`, end: `${last.date}T${last.end || '23:59'}` } : {}),
    };
  };
  const persist = async (status: PrestaStatus) => {
    const n = normalized();
    // lieu complet (nom + adresse) pas encore connu : ajouté à mes lieux
    const t = parsePlace(n.location);
    if (t.name && t.address && t.postalCode && !findPlace(n.location, contacts)) await addPlace(t);
    const done = status === 'completee';
    // validée : les tarifs du moment sont figés (les changements faits ensuite dans les paramètres ou la fiche
    // du client ne changent plus son prix) ; déjà figée : on garde ceux de la première validation
    const frozen = (done || status === 'facturee') ? (n.frozen ?? freezeRules(contact, settings)) : n.frozen;
    // enregistré par moi : ce n'est plus un job automatique de l'agenda (il ne suit plus l'agenda, n'est plus « à vérifier »)
    return save(db.prestations, { ...n, status, frozen, agendaAuto: undefined, completedAt: done ? new Date().toISOString() : n.completedAt });
  };
  const check = () => {
    if (!p.contactId) { alert('Choisis le client.'); return false; }
    if (!days.length) { alert('Ajoute au moins un jour.'); return false; }
    if (rules.rateMode !== 'libre' && !totals.heures && !confirm('Aucune heure prestée : enregistrer quand même ?')) return false;
    return true;
  };
  const invoiced = p.status === 'facturee';
  const finish = async (invoice: boolean) => {
    if (!check()) return;
    setBusy(true);
    try {
      await persist(invoiced ? 'facturee' : 'completee');
      // facture : toutes les prestas complétées de ce client sont proposées (décocher pour séparer)
      if (invoice && !invoiced) return nav('/prestations?filtre=completee&facturer=' + encodeURIComponent(p.contactId!));
      nav('/prestations?filtre=' + (invoiced ? 'facturee' : 'completee'));
    } catch (e) {
      alert((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const later = async () => {
    await persist(p.status === 'a_trier' || p.status === 'ignoree' ? statusAfterEnd({ ...normalized(), status: 'planifiee' }) : p.status);
    nav('/prestations');
  };
  const ignore = async () => {
    if (!confirm('Ignorer cette presta ? (événement perso, annulé…) Elle reste dans « Ignorées ».')) return;
    await save(db.prestations, { ...p, status: 'ignoree' });
    nav('/prestations');
  };
  const remove = async () => {
    if (await deletePresta(p)) nav('/prestations');
  };

  if (newClient) {
    const editing = newClient === 'edit' ? clients.find((c) => c.id === p.contactId) : undefined;
    return (
      <div className="card">
        <h2>{editing ? 'Modifier le client' : 'Nouveau client'}</h2>
        <ContactForm initial={editing || { type: 'client', company: '' }} onDone={(c) => { setNewClient(false); if (c) upd({ contactId: c.id }); }} />
      </div>
    );
  }

  return (
    <div className="presta-form">
      <PageHead title={p.title || 'Prestation'} subtitle={`${PRESTA_STATUS_LABELS[p.status]}${p.source === 'agenda' ? ' · depuis Google Agenda' : ''}`} />
      {invoiced && p.docId && <div className="info">Presta facturée. <Link to={'/documents/' + p.docId}>Voir la facture</Link> — une modification ici ne change pas la facture déjà émise.</div>}

      <div className="card presta-stack">
        <Field label="Client">
          <div className="presta-km">
            <select value={p.contactId || ''} onChange={(e) => { const id = e.target.value || undefined; upd({ contactId: id, ...(p.frozen ? { frozen: freezeRules(contacts.find((c) => c.id === id), settings) } : {}) }); }} aria-label="Client">
              <option value="">— Choisir le client —</option>
              {clients.map((c) => <option key={c.id} value={c.id}>{c.company}</option>)}
            </select>
            {p.contactId && <button type="button" className="secondary" onClick={() => setNewClient('edit')} aria-label="Modifier le client" title="Modifier le client"><Icon name="edit" /></button>}
            <button type="button" className="secondary" onClick={() => setNewClient('new')} aria-label="Nouveau client" title="Nouveau client"><Icon name="plus" /></button>
          </div>
        </Field>
        <Field label="Lieu">
          <div className="presta-km">
          <input value={p.location || ''} list="presta-lieux" onChange={(e) => upd({ location: e.target.value || undefined, ...(p.kmManual ? {} : { oneWayKm: undefined }) })}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void findPlaces(); } }}
            onBlur={() => { if (p.oneWayKm == null) { const past = pastKm(p.location, allPrestas, p.id); if (past) { upd({ oneWayKm: past.km }); setKmMsg(`${past.km} km aller, repris de ta presta du ${new Date(past.start.slice(0, 10) + 'T12:00').toLocaleDateString('fr-BE')} au même lieu`); } } }}
            placeholder="Adresse ou nom du lieu (ex. La Sucrerie)" />
            <button type="button" className="secondary" onClick={() => void findPlaces()} aria-label="Chercher le lieu" title="Chercher le lieu"><Icon name="search" /></button>
          </div>
          {searching && <span className="muted" style={{ fontWeight: 400 }}>{searching}</span>}
          {hits && (
            <div className="presta-hits" role="listbox" aria-label="Lieux trouvés">
              {hits.map((h, i) => (
                <button key={i} type="button" role="option" aria-selected={false} className="presta-hit" onClick={() => void pickPlace(h)}>
                  <Icon name="pin" />
                  <span><strong>{h.name || h.address || h.label}</strong><small>{[h.name ? h.address : '', [h.postalCode, h.city].filter(Boolean).join(' ')].filter(Boolean).join(', ')}</small></span>
                </button>
              ))}
              <a className="presta-hit muted" href={googleMapsUrl(p.location || '')} target="_blank" rel="noreferrer"><Icon name="external" /><span>Pas dans la liste ? Chercher dans Google Maps, puis copie l'adresse ici</span></a>
              <button type="button" className="link-btn" style={{ alignSelf: 'flex-start' }} onClick={() => setHits(undefined)}>Fermer</button>
            </div>
          )}
          {p.location?.trim() && !findPlace(p.location, contacts) && !newPlace && !hits && (
            <button type="button" className="link-btn" style={{ alignSelf: 'flex-start', marginTop: 4 }} onClick={() => void offerPlace(undefined, true)}>Lieu inconnu : l'ajouter à mes lieux</button>
          )}
          {placeMsg && <span className="muted" style={{ fontWeight: 400 }}>{placeMsg}</span>}
          <datalist id="presta-lieux">
            {[...new Set([...contacts.filter((c) => c.type === 'lieu' && c.company).map((c) => c.company!), ...allPrestas.map((x) => x.location || '').filter(Boolean)])].slice(0, 200).map((v) => <option key={v} value={v} />)}
          </datalist>
        </Field>
        {newPlace && placeAt === 'lieu' && (
          <div className="presta-day presta-stack">
            <strong>Ajouter ce lieu à mes lieux ?</strong>
            <span className="muted">Vérifie ce que FabEvent a trouvé : la prochaine fois, le nom suffira.</span>
            <Field label="Nom du lieu"><input value={newPlace.name || ''} onChange={(e) => setNewPlace({ ...newPlace, name: e.target.value })} placeholder="ex. La Sucrerie" /></Field>
            <Field label="Rue et numéro"><input value={newPlace.address || ''} onChange={(e) => setNewPlace({ ...newPlace, address: e.target.value })} /></Field>
            <div className="presta-row2">
              <Field label="Code postal"><input value={newPlace.postalCode || ''} inputMode="numeric" onChange={(e) => setNewPlace({ ...newPlace, postalCode: e.target.value })} /></Field>
              <Field label="Ville"><input value={newPlace.city || ''} onChange={(e) => setNewPlace({ ...newPlace, city: e.target.value })} /></Field>
            </div>
            <div className="presta-row2">
              <button type="button" onClick={() => void addPlace(newPlace)}><Icon name="plus" />Ajouter</button>
              <button type="button" className="secondary" onClick={() => setNewPlace(null)}>Non merci</button>
            </div>
          </div>
        )}
        <Field label="Titre"><input value={p.title} onChange={(e) => upd({ title: e.target.value })} /></Field>
      </div>

      <div className="card presta-stack">
        <h2>{days.length > 1 ? `${days.length} jours` : 'Horaires'}</h2>
        {days.map((d, i) => (
          <DayCard key={d.id} d={d} index={i} travel={travelOn} meal={rules.mealAllowance || 0} round={rules.roundMinutes ?? 60}
            lines={totals.lignes.filter((l) => l.date === d.date && (l.kind !== 'frais' || days.findIndex((x) => x.date === d.date) === i))}
            exp={{ list: days.findIndex((x) => x.date === d.date) === i ? (p.expenses || []).filter((e) => e.date === d.date) : [], add: (t) => addExpense(t, d.date), set: setExpense, remove: removeExpense, focus: focusExp }}
            onChange={(x) => setDay(i, x)} onRemove={days.length > 1 ? () => removeDay(i) : undefined} />
        ))}
        <button type="button" className="secondary" onClick={addDay}><Icon name="plus" />Ajouter un jour</button>
      </div>

      <div className="card presta-stack">
        <h2>Tarif</h2>
        {p.frozen && (
          <span className="muted">
            Tarifs figés à la validation ({new Date(p.frozen.at).toLocaleDateString('fr-BE')}) : les changements dans tes paramètres ou la fiche du client ne changent pas cette presta.{' '}
            <button type="button" className="link-btn" onClick={() => upd({ frozen: freezeRules(contact, settings) })}>Reprendre les tarifs actuels</button>
          </span>
        )}
        <ChoiceChips label="Mode de tarif" value={rules.rateMode} options={PRESTA_RATE_LABELS} onChange={(k) => setRule('rateMode', k)} />
        {rules.rateMode === 'forfait' && <>
          <Field label="Forfait journée (€ HT)"><OptNum value={p.rules?.dayRate} onChange={(n) => setRule('dayRate', n)} placeholder={base.dayRate != null ? fmtN(base.dayRate) : 'à définir'} /></Field>
          <span className="muted">{fmtN(rules.dayHours)} h comprises par jour{totals.heuresSup > 0 ? ` · ${fmtN(totals.heuresSup)} h sup.` : ''}</span>
        </>}
        {rules.rateMode === 'horaire' && <Field label="Taux horaire (€ HT)"><OptNum value={p.rules?.hourlyRate} onChange={(n) => setRule('hourlyRate', n)} placeholder={base.hourlyRate != null ? fmtN(base.hourlyRate) : 'à définir'} /></Field>}
        {rules.rateMode === 'libre' && <Field label="Montant de la presta (€ HT)"><OptNum value={p.freeAmount} onChange={(n) => upd({ freeAmount: n })} placeholder="ex. 450" /></Field>}
        {!hasRules && p.contactId && <span className="muted">Aucune règle de tarif : remplis tes paramètres généraux (Paramètres › Mes prestations) ou la fiche de ce client pour ne plus rien saisir.</span>}
      </div>

      <div className="card presta-stack">
        <h2>Trajet</h2>
        {!travelOn ? (
          p.rules?.travel === 'aucun' && base.travel !== 'aucun'
            ? <span className="muted">Pas de déplacement facturé pour cette presta. <button type="button" className="link-btn" onClick={() => setRule('travel', undefined)}>Remettre le déplacement</button></span>
            : <span className="muted">{PRESTA_TRAVEL_LABELS.aucun} chez ce client.</span>
        ) : <>
          <label className="presta-check">
            <input type="checkbox" checked={!!p.companyVehicle} onChange={(e) => { upd({ companyVehicle: e.target.checked || undefined }); setKmMsg(''); }} />
            <span>J'ai conduit un véhicule de la boîte (trajet jusqu'au dépôt)</span>
          </label>
          <Field label={p.companyVehicle ? 'Km aller domicile → dépôt' : 'Km aller domicile → lieu'}>
            <div className="presta-km">
              <OptNum value={kmValue} onChange={setKm} placeholder="km" aria-label="Km aller" />
              <button type="button" className="secondary" onClick={() => void computeKm()}>Calculer</button>
            </div>
            {kmMsg && <span className="muted" style={{ fontWeight: 400 }}>{kmMsg}</span>}
            {home && dest.address.trim() && <a className="muted" style={{ fontWeight: 400, fontSize: 13 }} href={googleMapsUrl(knownPlaceAddress(dest.address, contacts)?.address || dest.address, home)} target="_blank" rel="noreferrer"><Icon name="external" /> Vérifier l'itinéraire dans Google Maps</a>}
          </Field>
        {newPlace && placeAt === 'trajet' && (
          <div className="presta-day presta-stack">
            <strong>Ajouter ce lieu à mes lieux ?</strong>
            <span className="muted">Vérifie ce que FabEvent a trouvé : la prochaine fois, le nom suffira.</span>
            <Field label="Nom du lieu"><input value={newPlace.name || ''} onChange={(e) => setNewPlace({ ...newPlace, name: e.target.value })} placeholder="ex. La Sucrerie" /></Field>
            <Field label="Rue et numéro"><input value={newPlace.address || ''} onChange={(e) => setNewPlace({ ...newPlace, address: e.target.value })} /></Field>
            <div className="presta-row2">
              <Field label="Code postal"><input value={newPlace.postalCode || ''} inputMode="numeric" onChange={(e) => setNewPlace({ ...newPlace, postalCode: e.target.value })} /></Field>
              <Field label="Ville"><input value={newPlace.city || ''} onChange={(e) => setNewPlace({ ...newPlace, city: e.target.value })} /></Field>
            </div>
            <div className="presta-row2">
              <button type="button" onClick={() => void addPlace(newPlace)}><Icon name="plus" />Ajouter</button>
              <button type="button" className="secondary" onClick={() => setNewPlace(null)}>Non merci</button>
            </div>
          </div>
        )}
          <span className="muted">
            {PRESTA_TRAVEL_LABELS[rules.travel]}{rules.travel === 'franchise' ? ` (${fmtN(rules.freeKm)} km)` : ''} · {fmtN(totals.km)} km facturés × {fmtN(prestaPerKm(rules, settings))} € = {money(totals.trajetHT)}
          </span>
          <button type="button" className="secondary" onClick={() => setRule('travel', 'aucun')}><Icon name="trash" />Ne pas facturer de déplacement</button>
        </>}
      </div>

      {(loose.length > 0 || (rules.mealAllowance || 0) > 0 || (p.rules?.mealAllowance === 0 && (base.mealAllowance || 0) > 0)) && (
        <div className="card presta-stack">
          {loose.length > 0 && <>
            <h2>Frais sans date</h2>
            <span className="muted">Ces frais ne sont rattachés à aucun jour : ils iront à la fin de la facture.</span>
            {loose.map((e) => (
              <div key={e.id} className="presta-stack">
                <ExpenseRow e={e} x={{ set: setExpense, remove: removeExpense, focus: focusExp }} />
                {days.length > 0 && (
                  <span className="muted">Le mettre au{' '}
                    {[...days].sort((x, y) => x.date.localeCompare(y.date)).filter((x, i, a) => a.findIndex((y) => y.date === x.date) === i).map((x, i) => (
                      <Fragment key={x.id}>{i > 0 && ' · '}<button type="button" className="link-btn" onClick={() => setExpense(e.id, { date: x.date })}>{dayShort(x.date)}</button></Fragment>
                    ))}
                  </span>
                )}
              </div>
            ))}
          </>}
          {(rules.mealAllowance || 0) > 0 && <span className="muted">Forfait repas du client : {money(rules.mealAllowance || 0)} par jour, à cocher dans chaque jour. N'ajoute un repas que s'il est refacturé en plus. <button type="button" className="link-btn" onClick={() => setRule('mealAllowance', 0)}>Pas de forfait repas pour cette presta</button></span>}
          {p.rules?.mealAllowance === 0 && (base.mealAllowance || 0) > 0 && <span className="muted">Forfait repas retiré pour cette presta. <button type="button" className="link-btn" onClick={() => setRule('mealAllowance', undefined)}>Le remettre</button></span>}
        </div>
      )}
      <FocusOnMount id={focusExp} />

      <div className="card presta-recap">
        <h2>Récapitulatif</h2>
        {!totals.lignes.length ? <p className="muted">Rien à facturer pour l'instant : choisis le client et son tarif.</p> : (
          <table>
            <tbody>
              {totals.lignes.map((l, i) => {
                const drop = removeLine(l);
                // un titre par jour (les lignes sont regroupées par jour), puis « Autres frais » pour les frais sans jour
                const key = l.date && days.some((d) => d.date === l.date) ? l.date : l.kind === 'frais' ? '~' : '';
                const prev = i > 0 ? totals.lignes[i - 1] : undefined;
                const prevKey = prev ? (prev.date && days.some((d) => d.date === prev.date) ? prev.date : prev.kind === 'frais' ? '~' : '') : '';
                const day = days.find((d) => d.date === key);
                return (
                  <Fragment key={i}>
                  {key && key !== prevKey && <tr className="presta-recap-day"><td colSpan={3}>{day ? prestaDayTitle(day) : 'Autres frais'}</td></tr>}
                  <tr>
                    <td>{l.libellé}</td>
                    <td className="n">{money(l.totalHT)}</td>
                    <td className="presta-recap-x">{drop && <button type="button" className="ghost" onClick={drop} aria-label={`Retirer : ${l.libellé}`} title="Retirer de la facture"><Icon name="x" /></button>}</td>
                  </tr>
                  </Fragment>
                );
              })}
              <tr className="tot"><td>Total HT</td><td className="n">{money(totals.totalHT)}</td><td /></tr>
              <tr className="tot"><td>TVA {PRESTA_VAT} % (sur {money(totals.baseHT)})</td><td className="n">{money(totals.tva)}</td><td /></tr>
              <tr className="grand"><td>Total TTC</td><td className="n">{money(totals.totalTTC)}</td><td /></tr>
            </tbody>
          </table>
        )}
        <p className="muted" style={{ marginBottom: 0 }}>{fmtN(totals.heures)} h prestées{totals.km ? ` · ${fmtN(totals.km)} km facturés` : ''}</p>
      </div>

      <div className="card">
        <Field label="Notes (pour moi)"><textarea value={p.notes || ''} onChange={(e) => upd({ notes: e.target.value || undefined })} /></Field>
      </div>

      <div className="presta-actions">
        <button type="button" className="presta-big" disabled={busy} onClick={() => void finish(false)}><Icon name="check" />Enregistrer</button>
        {!invoiced && p.contactId && (
          <button type="button" className="secondary presta-big" disabled={busy} onClick={() => void finish(true)}><Icon name="receipt" />Enregistrer et faire la facture</button>
        )}
        {invoiced && p.docId && <Link className="btn secondary presta-big" to={'/documents/' + p.docId}>Voir la facture</Link>}
        {invoiced && p.docId && (
          <button type="button" className="secondary presta-big" disabled={busy} onClick={async () => {
            const credit = await undoInvoices([p.docId!]);
            if (credit === null) return;
            const fresh = await db.prestations.get(p.id);
            if (fresh) setP(withDays(fresh));
            if (credit) nav('/documents/' + credit);
          }}><Icon name="reset" />Défaire la facture</button>
        )}
      </div>
      <div className="presta-actions-more">
        <div className="row">
          {!invoiced && p.status !== 'completee' && <button type="button" className="secondary" disabled={busy} onClick={() => void later()}>Plus tard</button>}
          {!invoiced && p.status !== 'ignoree' && <button type="button" className="secondary" disabled={busy} onClick={() => void ignore()}>Ignorer</button>}
          <button type="button" className="danger" disabled={busy} onClick={() => void remove()}>Supprimer</button>
        </div>
        {syncEnabled() && <VersionHistory<Prestation> table="prestations" id={p.id} describe={describePresta}
          onRestore={async (v) => { const saved = await save(db.prestations, { ...v, id: p.id }); setP(withDays(saved)); }} />}
      </div>
    </div>
  );
}

/** Met le curseur dans le montant du frais qu'on vient d'ajouter. */
function FocusOnMount({ id }: { id: string }) {
  useEffect(() => { if (id) document.getElementById('presta-exp-focus')?.focus(); }, [id]);
  return null;
}

/* ---------------------------------------------------------------- tableau de bord */

/** Carte du tableau de bord : prestas à compléter et montant à facturer (seulement s'il y a des prestas). */
export function PrestaDashCard() {
  const nav = useNavigate();
  const settings = useSettings();
  const prestas = useLiveQuery(() => db.prestations.toArray(), []);
  const contacts = useLiveQuery(() => db.contacts.toArray(), []) || [];
  useAutoStatus(prestas);
  const docs = useInvoiceDocs(prestas);
  const all = (prestas || []).filter((p) => !p.removed && p.status !== 'ignoree' && p.status !== 'a_trier');
  if (!all.length) return null;
  const nSend = new Set(all.filter((p) => isToSend(p, docs)).map((p) => p.docId)).size;
  const todo = all.filter((p) => p.status === 'a_completer').sort((a, b) => b.start.localeCompare(a.start));
  const groups = prestasToInvoice(all, contacts, undefined, settings);
  const due = groups.reduce((a, g) => a + prestaInvoiceLines(g.prestas, g.contact, settings).totalTTC, 0);
  const nDue = groups.reduce((a, g) => a + g.prestas.length, 0);
  const cMap = new Map(contacts.map((c) => [c.id, c]));
  return (
    <div className="card">
      <h2><Icon name="bolt" />Mes prestations <button className="secondary small" onClick={() => nav('/prestations')}>Tout voir</button></h2>
      <div className="stats" style={{ marginBottom: todo.length ? 10 : 0 }}>
        <div className="stat click" onClick={() => nav('/prestations')}><b style={{ color: todo.length ? 'var(--warn)' : undefined }}>{todo.length}</b><span>presta{todo.length > 1 ? 's' : ''} à compléter</span></div>
        <div className="stat click" onClick={() => nav('/prestations?filtre=completee')}><b>{money(due)}</b><span>à facturer (TTC){nDue ? ` · ${nDue} presta${nDue > 1 ? 's' : ''}` : ''}</span></div>
        {nSend > 0 && <div className="stat click" onClick={() => nav('/prestations?filtre=a_envoyer')}><b style={{ color: 'var(--warn)' }}>{nSend}</b><span>facture{nSend > 1 ? 's' : ''} à envoyer</span></div>}
      </div>
      {todo.length > 0 && (
        <table className="list"><tbody>
          {todo.slice(0, 5).map((p) => (
            <tr key={p.id} className="click" onClick={() => nav('/prestations/' + p.id)}>
              <td><strong>{p.title}</strong><div className="muted">{(p.contactId && cMap.get(p.contactId)?.company) || 'Client à choisir'}</div></td>
              <td className="n">{dayShort(p.start.slice(0, 10))}</td>
              <td className="n"><span className="avail ko">Compléter</span></td>
            </tr>
          ))}
        </tbody></table>
      )}
    </div>
  );
}

export default function Prestations() {
  const { id } = useParams();
  return id ? <PrestaForm key={id} id={id} /> : <PrestaList />;
}
