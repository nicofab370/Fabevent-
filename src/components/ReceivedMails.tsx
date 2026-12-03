/**
 * Mails reçus sur la boîte des projets : dans la fiche projet (notes reçues par mail) et « à classer » (page Emails).
 */
import { useLiveQuery } from 'dexie-react-hooks';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { db } from '../db';
import { fileMail, mailFrom, useInboxAddress } from '../inbox';
import type { MailLog } from '../types';
import { fmtDate } from '../utils';

/** Choix du projet où ranger un mail */
export function MailProjectSelect({ mail, label = 'Ranger dans' }: { mail: MailLog; label?: string }) {
  const projects = useLiveQuery(() => db.projects.toArray(), []) || [];
  const list = projects.filter((p) => !p.isTemplate).sort((a, b) => (b.start || '').localeCompare(a.start || ''));
  return (
    <select aria-label={label} value="" onChange={(e) => e.target.value && void fileMail(mail, e.target.value)}>
      <option value="">{label}…</option>
      {list.map((p) => <option key={p.id} value={p.id} disabled={p.id === mail.projectId}>{p.number} — {p.name}{p.start ? ` (${fmtDate(p.start)})` : ''}</option>)}
    </select>
  );
}

/** Un mail reçu : expéditeur, sujet, texte dépliable, pièces jointes, rangement */
export function ReceivedMail({ m, showProject }: { m: MailLog; showProject?: boolean }) {
  const [open, setOpen] = useState(false);
  const text = (m.text || '').trim();
  const short = text.length > 280 || text.split('\n').length > 5;
  const project = useLiveQuery(() => (showProject && m.projectId ? db.projects.get(m.projectId) : undefined), [showProject, m.projectId]);
  return (
    <div className="rmail">
      <div className="rmail-head">
        <strong>{m.subject}</strong>
        <span className="muted nowrap">{fmtDate(m.createdAt)}</span>
      </div>
      <div className="muted rmail-from">
        de {mailFrom(m)}
        {m.matchedBy === 'numero' && <span title="Le numéro du projet est dans le sujet, l'adresse ou le texte du mail"> · rangé par le numéro du projet</span>}
        {m.matchedBy === 'client' && <span title="Une adresse du mail est celle du client de ce projet (projet en cours ou à venir le plus proche)"> · rangé par l'adresse du client</span>}
        {showProject && project && <> · <Link to={'/projets/' + project.id}>{project.number} {project.name}</Link></>}
      </div>
      {text && <div className={'rmail-text' + (short && !open ? ' cut' : '')}>{text}</div>}
      {short && <button type="button" className="ghost small" onClick={() => setOpen(!open)}>{open ? 'Réduire' : 'Lire tout'}</button>}
      {m.attachments?.length ? <div className="muted rmail-att">Pièces jointes : {m.attachments.join(', ')}{m.fileIds?.length ? ' (dans les fichiers du projet)' : ''}</div> : null}
      <div className="rmail-actions">
        <MailProjectSelect mail={m} label={m.projectId ? 'Déplacer vers' : 'Ranger dans'} />
        <button type="button" className="ghost small" onClick={() => { if (confirm('Supprimer ce mail de FabEvent ? (il reste dans la boîte mail)')) void db.mails.delete(m.id); }}>Supprimer</button>
      </div>
    </div>
  );
}

/** Section de la fiche projet */
export function ProjectMails({ projectId, number }: { projectId: string; number: string }) {
  const address = useInboxAddress();
  const list = useLiveQuery(() => db.mails.where('projectId').equals(projectId).toArray().then((l) => l.filter((m) => m.incoming).sort((a, b) => b.createdAt.localeCompare(a.createdAt))), [projectId]) || [];
  if (!address && !list.length) return null;
  return (
    <div className="project-mails">
      <h3>Mails reçus ({list.length})</h3>
      {address && (
        <p className="muted" style={{ marginTop: 0 }}>
          Mets <strong className="copyable">{address}</strong> en Cc de tes mails, ou transfère-lui un mail : il arrive ici.
          Pour être sûr du projet, garde <strong>{number}</strong> dans le sujet.
        </p>
      )}
      {list.length ? list.map((m) => <ReceivedMail key={m.id} m={m} />) : <p className="muted" style={{ marginBottom: 0 }}>Aucun mail reçu pour ce projet.</p>}
    </div>
  );
}
