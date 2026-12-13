import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { guessClient, isDoubtful, looksPersonal, syncAgenda } from '../agendaSync';
import { db, getSettings } from '../db';
import { statusAfterEnd } from '../prestations';
import type { Contact, Prestation } from '../types';
import { fold, patch } from '../utils';
import { Icon } from './Icon';
import { useSettings } from './ui';

/*
 * « Dans ton agenda : N événements à trier » (Mes prestations) : les événements importés de l'agenda du propriétaire
 * (src/agendaSync.ts), à classer un par un : presta chez tel client (→ planifiée, ou à compléter si elle est finie),
 * ou perso (→ ignorée, ne réapparaît plus). Mode « tout est un job » (défaut) : seuls les jobs automatiques douteux
 * (sans client reconnu ou au titre perso) sont proposés : Garder ou Supprimer.
 * Lit l'agenda au montage si la dernière lecture date de plus de 30 minutes.
 */

const STALE_MS = 30 * 60 * 1000;

const dayFmt = (d: string) => new Date(`${d.slice(0, 10)}T12:00`).toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' });
/** « sam. 12 déc. · 08:00 → 18:00 », « 24 déc. → 26 déc. » (journées entières) */
function when(p: Prestation): string {
  const d0 = p.start.slice(0, 10), d1 = (p.end || p.start).slice(0, 10);
  const allDay = !p.days?.some((d) => d.start);
  const t0 = p.start.slice(11, 16), t1 = (p.end || '').slice(11, 16);
  if (allDay) return d0 === d1 ? `${dayFmt(d0)} (journée)` : `${dayFmt(d0)} → ${dayFmt(d1)}`;
  return d0 === d1 ? `${dayFmt(d0)} · ${t0} → ${t1}` : `${dayFmt(d0)} ${t0} → ${dayFmt(d1)} ${t1}`;
}
function ago(iso?: string): string {
  if (!iso) return 'jamais lu';
  const min = Math.round((Date.now() - Date.parse(iso)) / 60000);
  if (!Number.isFinite(min)) return '';
  if (min < 1) return 'lu à l’instant';
  if (min < 60) return `lu il y a ${min} min`;
  return 'lu le ' + new Date(iso).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
}

export default function AgendaInbox() {
  const s = useSettings();
  const jobsMode = (s.presta?.agendaMode || 'jobs') === 'jobs';
  // à trier (mode « je trie ») + jobs automatiques douteux (mode « tout est un job ») ; toutes les prestas servent
  // aussi d'historique pour deviner le client (même lieu, même titre)
  const allPrestas = useLiveQuery(() => db.prestations.toArray(), []);
  const toSort = useMemo(() => allPrestas?.filter((p) => !p.removed && (p.status === 'a_trier' || isDoubtful(p))), [allPrestas]);
  const contacts = useLiveQuery(() => db.contacts.toArray(), []);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');
  const [chosen, setChosen] = useState<Record<string, string>>({});

  const companies = useMemo(() => (contacts || [])
    .filter((c) => c.type !== 'lieu' && c.company?.trim())
    .sort((a, b) => fold(a.company).localeCompare(fold(b.company))), [contacts]);
  // les jobs déjà passés d'abord, du plus récent au plus ancien, puis ceux à venir, du plus proche au plus lointain
  const list = useMemo(() => {
    const now = new Date();
    const nowS = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}T${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
    const all = toSort || [];
    const past = all.filter((p) => p.start <= nowS).sort((a, b) => b.start.localeCompare(a.start));
    const future = all.filter((p) => p.start > nowS).sort((a, b) => a.start.localeCompare(b.start));
    return [...past, ...future];
  }, [toSort]);

  const refresh = async (quiet = false) => {
    setBusy(true); setError(''); if (!quiet) setInfo('');
    try {
      const r = await syncAgenda();
      if (!quiet) {
        const parts = [r.added && `${r.added} nouveau${r.added > 1 ? 'x' : ''}`, r.updated && `${r.updated} modifié${r.updated > 1 ? 's' : ''}`, r.removed && `${r.removed} retiré${r.removed > 1 ? 's' : ''}`].filter(Boolean);
        setInfo(parts.length ? `Agenda lu : ${parts.join(', ')}.` : 'Agenda lu : rien de nouveau.');
      }
      if (r.errors?.length) setError(r.errors.join(' · '));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally { setBusy(false); }
  };

  // lecture automatique au montage si la dernière date de plus de 30 minutes
  useEffect(() => {
    let off = false;
    getSettings().then((x) => {
      const at = Date.parse(x.presta?.agendaSyncedAt || '');
      if (!off && (x.presta?.agendaUrl || x.presta?.companyAgendas?.length) && !(Date.now() - at < STALE_MS)) void refresh(true);
    }).catch(() => undefined);
    return () => { off = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (!toSort || !contacts) return null;
  const hasUrl = !!s.presta?.agendaUrl || !!s.presta?.companyAgendas?.length;

  if (!hasUrl && !list.length) {
    return (
      <p className="muted" style={{ display: 'block', fontSize: 13, margin: '0 0 12px' }}>
        <Icon name="calendar" /> <span>Relie ton agenda (Outlook, Google…) pour retrouver tes jobs ici : <Link to="/parametres?rubrique=presta">Paramètres → Mes prestations</Link>.</span>
      </p>
    );
  }

  const refreshBtn = hasUrl && (
    <button type="button" className="secondary small" disabled={busy} onClick={() => refresh()} title={ago(s.presta?.agendaSyncedAt)}>
      <Icon name="reset" />{busy ? 'Lecture…' : 'Actualiser l’agenda'}
    </button>
  );

  if (!list.length) {
    return (
      <div className="actions muted" style={{ fontSize: 13, margin: '0 0 12px' }}>
        <span><Icon name="calendar" /> Agenda : {jobsMode ? 'tes jobs sont à jour' : 'rien à trier'} · {ago(s.presta?.agendaSyncedAt)}</span>
        {refreshBtn}
        {error && <span className="avail ko">{error}</span>}
        {info && !error && <span>{info}</span>}
      </div>
    );
  }

  const classify = async (p: Prestation, contactId: string) => {
    if (!contactId) { setError('Choisis d’abord le client de cette presta.'); return; }
    setError('');
    await patch(db.prestations, p.id, { contactId, status: statusAfterEnd({ ...p, status: 'planifiee' }) });
  };
  const ignore = (p: Prestation) => patch(db.prestations, p.id, { status: 'ignoree', agendaAuto: undefined });
  /** garder ce job (avec le client choisi, s'il y en a un) : il ne sera plus proposé à la suppression */
  const keep = async (p: Prestation, contactId: string) => {
    setError('');
    if (p.status === 'a_trier') return classify(p, contactId);
    await patch(db.prestations, p.id, { contactId: contactId || p.contactId, agendaAuto: undefined });
  };
  const removeAll = async () => {
    if (!confirm(`Supprimer ces ${list.length} événements de tes jobs ? Ils ne reviendront pas (même s'ils restent dans ton agenda).`)) return;
    for (const p of list) await ignore(p);
  };
  const history = allPrestas || [];

  return (
    <div className="card">
      <h2 style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <Icon name="calendar" /> {jobsMode ? `À vérifier : ${list.length} job${list.length > 1 ? 's' : ''} de ton agenda` : `Dans ton agenda : ${list.length} événement${list.length > 1 ? 's' : ''} à trier`}
        <span style={{ marginLeft: 'auto' }}>{refreshBtn}</span>
      </h2>
      {jobsMode && (
        <p style={{ fontSize: 13, margin: '0 0 6px' }}>
          Tous tes événements sont devenus des jobs. Ceux-ci n'ont pas de client reconnu ou ressemblent à un rendez-vous perso :
          supprime ceux qui ne sont pas des jobs, garde les autres.
          {list.length > 1 && <> <button type="button" className="ghost small" onClick={() => void removeAll()}><Icon name="trash" />Tout supprimer</button></>}
        </p>
      )}
      <p className="muted" style={{ fontSize: 13, marginTop: 0 }}>
        {ago(s.presta?.agendaSyncedAt)}{!hasUrl && <> · <Link to="/parametres?rubrique=presta">régler l’agenda</Link></>}
      </p>
      {error && <p className="avail ko" role="alert">{error}</p>}
      {info && !error && <p className="muted" role="status">{info}</p>}
      <div style={{ display: 'grid', gap: 10 }}>
        {list.map((p) => {
          const guess = p.contactId ? undefined : guessClient(p.title, companies as Contact[], p.location || '', history);
          const value = chosen[p.id] ?? p.contactId ?? guess?.id ?? '';
          const why = p.status === 'a_trier' ? '' : looksPersonal(p.title) ? 'ressemble à un rendez-vous perso' : 'client pas reconnu';
          return (
            <div key={p.id} style={{ border: '1px solid var(--border)', borderRadius: 'var(--radius)', padding: 12, display: 'grid', gap: 8 }}>
              <div>
                <div className="muted" style={{ fontSize: 13 }}>{when(p)}</div>
                <strong style={{ overflowWrap: 'anywhere' }}>{p.title}</strong>
                {p.location && <div className="muted" style={{ fontSize: 13, overflowWrap: 'anywhere' }}><Icon name="pin" /> {p.location}</div>}
                {why && <div className="muted" style={{ fontSize: 12 }}>{why}</div>}
              </div>
              <div className="actions">
                <select aria-label={`Client de « ${p.title} »`} value={value} onChange={(e) => setChosen({ ...chosen, [p.id]: e.target.value })} style={{ flex: '1 1 180px', minWidth: 0 }}>
                  <option value="">Client…</option>
                  {companies.map((c) => <option key={c.id} value={c.id}>{c.company}{guess?.id === c.id ? ' (suggéré)' : ''}</option>)}
                </select>
                {p.status === 'a_trier'
                  ? <button type="button" className="small" disabled={!value} onClick={() => classify(p, value)}><Icon name="check" />C’est une presta</button>
                  : <button type="button" className="small" onClick={() => void keep(p, value)}><Icon name="check" />Garder</button>}
                <button type="button" className="ghost small" onClick={() => ignore(p)}><Icon name="trash" />{p.status === 'a_trier' ? 'Perso, ignorer' : 'Supprimer'}</button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
