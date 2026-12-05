/**
 * Mails reçus sur la boîte des projets : dans la fiche projet et sur la page Emails (à classer / triés).
 * Lecteur confortable : liste à gauche (non lus en gras), mail ouvert à droite (texte complet,
 * pièces jointes à ouvrir dans FabEvent, déplacer vers un autre projet). Sur téléphone : l'un puis l'autre.
 */
import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { db } from '../db';
import { fileMail, markMailRead, useInboxAddress } from '../inbox';
import type { MailLog } from '../types';
import { fmtDate } from '../utils';
import { FileViewer, type ViewFile } from './FileViewer';

/** Choix du projet où ranger un mail */
export function MailProjectSelect({ mail, label = 'Ranger dans', onMoved }: { mail: MailLog; label?: string; onMoved?: (projectId: string) => void }) {
  const projects = useLiveQuery(() => db.projects.toArray(), []) || [];
  const list = projects.filter((p) => !p.isTemplate).sort((a, b) => (b.start || '').localeCompare(a.start || ''));
  return (
    <select aria-label={label} value="" onChange={(e) => { const id = e.target.value; if (id) void fileMail(mail, id).then(() => onMoved?.(id)); }}>
      <option value="">{label}…</option>
      {list.map((p) => <option key={p.id} value={p.id} disabled={p.id === mail.projectId}>{p.number} — {p.name}{p.start ? ` (${fmtDate(p.start)})` : ''}</option>)}
    </select>
  );
}

const MATCHED: Record<string, [string, string]> = {
  numero: ['rangé par le numéro du projet', 'Le numéro du projet est dans le sujet, l\'adresse ou le texte du mail'],
  client: ['rangé par l\'adresse du client', 'Une adresse du mail est celle du client de ce projet (projet en cours ou à venir le plus proche)'],
  manuel: ['rangé à la main', 'Tu as choisi ce projet'],
};

/** Texte d'aperçu d'une ligne : début du mail, sur une ligne */
const snippet = (m: MailLog) => (m.text || '').replace(/\s+/g, ' ').trim().slice(0, 140);

/** Date courte : heure aujourd'hui, sinon date */
function when(iso: string) {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '';
  return d.toDateString() === new Date().toDateString() ? d.toLocaleTimeString('fr-BE', { hour: '2-digit', minute: '2-digit' }) : fmtDate(iso);
}

/** Mail ouvert : en-tête, texte complet, pièces jointes, actions */
export function MailView({ m, showProject, onBack, onGone }: { m: MailLog; showProject?: boolean; onBack?: () => void; onGone?: () => void }) {
  const project = useLiveQuery(() => (m.projectId ? db.projects.get(m.projectId) : undefined), [m.projectId]);
  const files = useLiveQuery(async () => (m.fileIds?.length ? db.files.bulkGet(m.fileIds) : []), [m.fileIds?.join()]) || [];
  const [view, setView] = useState<ViewFile | null>(null);
  const kept = new Map(files.filter(Boolean).map((f) => [f!.name, f!]));
  const matched = m.matchedBy && MATCHED[m.matchedBy];
  return (
    <article className="mail-view" aria-label={`Mail : ${m.subject}`}>
      {onBack && <button type="button" className="ghost small mail-back" onClick={onBack}>← Tous les mails</button>}
      <h3 className="mail-subject">{m.subject}</h3>
      <div className="mail-meta">
        <div><span className="muted">De</span> <strong>{m.fromName || m.from}</strong>{m.fromName && <span className="muted"> &lt;{m.from}&gt;</span>}</div>
        {m.to?.length ? <div><span className="muted">À</span> {m.to.join(', ')}</div> : null}
        {m.cc?.length ? <div><span className="muted">Cc</span> {m.cc.join(', ')}</div> : null}
        <div className="muted">{new Date(m.createdAt).toLocaleString('fr-BE', { dateStyle: 'full', timeStyle: 'short' })}</div>
        <div>
          {project ? <>Projet : {showProject ? <Link to={'/projets/' + project.id}>{project.number} {project.name}</Link> : <>{project.number} {project.name}</>}</> : <span className="avail ko">à classer</span>}
          {matched && <span className="muted" title={matched[1]}> · {matched[0]}</span>}
        </div>
      </div>
      {m.attachments?.length ? (
        <div className="mail-atts">
          {m.attachments.map((name, i) => {
            const f = kept.get(name);
            return f
              ? <button key={i} type="button" className="mail-att" onClick={() => setView({ name: f.name, type: f.type, blob: f.blob })} title="Ouvrir">📎 {name}</button>
              : <span key={i} className="mail-att off" title={m.projectId ? 'Trop lourde (plus de 10 Mo) : pas gardée dans FabEvent' : 'Rangée dans les fichiers du projet quand le mail est classé'}>📎 {name}</span>;
          })}
        </div>
      ) : null}
      <div className="mail-body">{(m.text || '').trim() || <span className="muted">(mail sans texte)</span>}</div>
      <div className="rmail-actions">
        <MailProjectSelect mail={m} label={m.projectId ? 'Déplacer vers un autre projet' : 'Ranger dans un projet'} onMoved={() => onGone?.()} />
        <button type="button" className="ghost small" onClick={() => { void markMailRead(m, false); onBack?.(); }}>Marquer non lu</button>
        <button type="button" className="ghost small" onClick={() => { if (confirm('Supprimer ce mail de FabEvent ? (il reste dans la boîte mail)')) { void db.mails.delete(m.id); onGone?.(); } }}>Supprimer</button>
      </div>
      {view && <FileViewer file={view} onClose={() => setView(null)} />}
    </article>
  );
}

/**
 * Liste + lecteur. `list` déjà triée (plus récents d'abord). `?mail=<id>` dans l'adresse ouvre ce mail
 * (lien d'une alerte). Le mail ouvert est marqué lu.
 */
export function MailReader({ list, showProject, empty }: { list: MailLog[]; showProject?: boolean; empty: string }) {
  const [params, setParams] = useSearchParams();
  const wanted = params.get('mail');
  const [sel, setSel] = useState<string | null>(wanted);
  useEffect(() => { if (wanted) setSel(wanted); }, [wanted]);
  const cur = list.find((m) => m.id === sel);
  useEffect(() => { if (cur && !cur.read) void markMailRead(cur); }, [cur?.id, cur?.read]);
  const projects = useLiveQuery(async () => (showProject ? db.projects.toArray() : []), [showProject]) || [];
  const pname = (id?: string) => { const p = id ? projects.find((x) => x.id === id) : undefined; return p ? `${p.number} ${p.name}` : ''; };
  const close = () => {
    setSel(null);
    if (wanted) { const n = new URLSearchParams(params); n.delete('mail'); setParams(n, { replace: true }); }
  };
  if (!list.length) return <p className="muted" style={{ marginBottom: 0 }}>{empty}</p>;
  return (
    <div className={'mail-reader' + (cur ? ' has-open' : '')}>
      <ul className="mail-list" role="list">
        {list.map((m) => (
          <li key={m.id}>
            <button type="button" className={'mail-row' + (m.id === sel ? ' on' : '') + (m.read ? '' : ' unread')} onClick={() => setSel(m.id)} aria-current={m.id === sel || undefined}>
              <span className="mail-row-top">
                <span className="mail-row-from">{!m.read && <span className="mail-dot" aria-label="non lu" />}{m.fromName || m.from}</span>
                <span className="mail-row-date">{when(m.createdAt)}</span>
              </span>
              <span className="mail-row-subject">{m.attachments?.length ? '📎 ' : ''}{m.subject}</span>
              {showProject && <span className="mail-row-project">{m.projectId ? pname(m.projectId) || 'projet' : 'à classer'}</span>}
              <span className="mail-row-snippet">{snippet(m)}</span>
            </button>
          </li>
        ))}
      </ul>
      <div className="mail-pane">
        {cur ? <MailView key={cur.id} m={cur} showProject={showProject} onBack={close} onGone={close} /> : <p className="muted mail-pick">Choisis un mail à lire.</p>}
      </div>
    </div>
  );
}

/** Section de la fiche projet */
export function ProjectMails({ projectId, number }: { projectId: string; number: string }) {
  const address = useInboxAddress();
  const list = useLiveQuery(() => db.mails.where('projectId').equals(projectId).toArray().then((l) => l.filter((m) => m.incoming).sort((a, b) => b.createdAt.localeCompare(a.createdAt))), [projectId]) || [];
  if (!address && !list.length) return null;
  const unread = list.filter((m) => !m.read).length;
  return (
    <div className="card project-mails" id="mails">
      <h2>Mails reçus ({list.length}){unread ? <span className="badge" style={{ marginLeft: 8 }}>{unread} non lu{unread > 1 ? 's' : ''}</span> : null}</h2>
      {address && (
        <p className="muted" style={{ marginTop: 0 }}>
          Mets <strong className="copyable">{address}</strong> en Cc de tes mails, ou transfère-lui un mail : il arrive ici.
          Pour être sûr du projet, garde <strong>{number}</strong> dans le sujet.
        </p>
      )}
      <MailReader list={list} empty="Aucun mail reçu pour ce projet." />
    </div>
  );
}

/**
 * Popup des mails reçus : reste à l'écran tant que tu n'as pas cliqué « OK » (ou ouvert le mail).
 * Une carte par alerte « Mail reçu » non lue (les 3 plus récentes, puis « + n autres »).
 */
export function MailPopups() {
  const nav = useNavigate();
  const list = useLiveQuery(() => db.notifications.where('kind').equals('mail_recu').filter((n) => !n.read).toArray()
    .then((l) => l.sort((a, b) => b.createdAt.localeCompare(a.createdAt))), []) || [];
  if (!list.length) return null;
  const ack = (ids: string[]) => db.notifications.where('id').anyOf(ids).modify({ read: true });
  const shown = list.slice(0, 3);
  return (
    <div className="mail-popups" role="region" aria-label="Mails reçus">
      {shown.map((n) => (
        <div key={n.id} className={'mail-popup' + (n.title.includes('classer') ? ' to-file' : '')} role="alert">
          <div className="mail-popup-title">✉️ {n.title}</div>
          <div className="mail-popup-text">{n.text}</div>
          <div className="mail-popup-actions">
            {n.link && <button type="button" className="small" onClick={() => { void ack([n.id]); nav(n.link!); }}>Ouvrir</button>}
            <button type="button" className="secondary small" onClick={() => void ack([n.id])}>OK</button>
          </div>
        </div>
      ))}
      {list.length > 1 && (
        <div className="mail-popup-more">
          {list.length > 3 && <span>+ {list.length - 3} autre{list.length > 4 ? 's' : ''}</span>}
          <button type="button" className="ghost small" onClick={() => void ack(list.map((n) => n.id))}>Tout marquer vu ({list.length})</button>
        </div>
      )}
    </div>
  );
}
