import { peppolLocked } from '../peppolState';
import { useLiveQuery } from 'dexie-react-hooks';
import { useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { PageHead } from '../components/ui';
import { appBaseUrl, db } from '../db';
import type { ProjectStatus, Subproject } from '../types';
import { STATUS_LABELS } from '../types';
import { buildIcs, deleteProject, download, fmtDate, fmtRange, money } from '../utils';
import { copyProject, recurrenceStarts, shiftBetween, shiftDate } from '../projectOps';
import { Field, Modal, NumInput } from '../components/ui';
import type { Project } from '../types';
import CostsTab from './project/CostsTab';
import CrewTab from './project/CrewTab';
import EquipmentTab from './project/EquipmentTab';
import FinanceTab from './project/FinanceTab';
import GeneralTab from './project/GeneralTab';
import LogTab from './project/LogTab';
import PlanningTab, { SubprojectModal } from './project/PlanningTab';
import { addProjectFiles } from './project/GeneralTab';
import { useProjectData, type ProjectData } from './project/shared';
import { setProjectStatus } from './project/status';
import SubrentTab from './project/SubrentTab';
import { Icon } from '../components/Icon';

const TABS = [
  ['general', 'Général'],
  ['planning', 'Planning'],
  ['equipement', 'Équipement'],
  ['equipe', 'Équipe & transport'],
  ['couts', 'Coûts supplémentaires'],
  ['finances', 'Finances & documents'],
  ['souslocation', 'Sous-locations & commandes'],
  ['registre', 'Registre'],
] as const;

export default function ProjectDetail() {
  const { id } = useParams();
  const raw = useProjectData(id!);
  if (!raw.project || !raw.finance) return <p>Chargement…</p>;
  return <ProjectPage d={raw as ProjectData} />;
}

function ProjectPage({ d }: { d: ProjectData }) {
  const nav = useNavigate();
  const [params, setParams] = useSearchParams();
  const tab = params.get('onglet') || 'general';
  const goTab = (t: string) => setParams(t === 'general' ? {} : { onglet: t }, { replace: true });
  const [editSub, setEditSub] = useState<Partial<Subproject> | null>(null);
  const [repeat, setRepeat] = useState(false);
  const [dup, setDup] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const { project, client, settings, subs, finance, conflicts, projectCrew } = d;
  const venueAlerts = (d.contacts.find((c) => c.id === project.venueId)?.comments || []).filter((c) => c.important);
  const open = projectCrew.filter((c) => !c.personId).length;

  const exportIcs = () => {
    const base = appBaseUrl(settings);
    const events = subs.flatMap((sp) => (sp.periods?.length ? sp.periods : [{ id: sp.id, name: '', start: sp.start, end: sp.end }]).map((pe) => ({
      uid: pe.id, title: `${project.name} — ${sp.name}${pe.name ? ` · ${pe.name}` : ''}`, start: pe.start, end: pe.end,
      location: sp.venue || project.venue, description: `${project.number} · Statut : ${STATUS_LABELS[sp.status]}`, url: `${base}#/projets/${project.id}`,
    })));
    download(`${project.number}.ics`, buildIcs(project.name, events), 'text/calendar;charset=utf-8');
  };

  // éditions du même évènement (projet dupliqué d'année en année)
  const root = project.editionOf || project.id;
  const editions = (useLiveQuery(() => db.projects.filter((p) => !p.isTemplate && (p.id === root || p.editionOf === root)).toArray(), [root]) || [])
    .sort((a, b) => (a.start || '').localeCompare(b.start || ''));
  const saveAsTemplate = async () => {
    const name = prompt('Nom du modèle :', project.name);
    if (!name) return;
    const t = await copyProject(project.id, { name, isTemplate: true, status: 'brouillon' });
    nav('/projets/' + t.id);
  };

  // glisser-déposer d'un fichier n'importe où sur la page : joint au projet
  const onDragOver = (e: React.DragEvent) => {
    if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; setDragOver(true); }
  };
  const onDragLeave = (e: React.DragEvent) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setDragOver(false); };
  const onDrop = async (e: React.DragEvent) => {
    if (!e.dataTransfer.types.includes('Files')) return;
    e.preventDefault(); e.stopPropagation(); setDragOver(false);
    const added = await addProjectFiles(project.id, Array.from(e.dataTransfer.files));
    if (added > 0) goTab('general');
  };

  return (
    <div className={'project-page' + (dragOver ? ' dropping' : '')} onDragOver={onDragOver} onDragLeave={onDragLeave} onDrop={onDrop}>
      {dragOver && <div className="drop-overlay"><Icon name="upload" /> Déposer pour joindre au projet « {project.name} »</div>}
      <PageHead title={`${project.number} · ${project.name}`}>
        {project.typeName && <span className="badge" style={{ background: project.color || undefined, color: project.color ? '#fff' : undefined }}>{project.typeName}</span>}
        <select value={project.status} onChange={(e) => setProjectStatus(d, e.target.value as ProjectStatus)} style={{ width: 'auto' }}>
          {Object.entries(STATUS_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
        <button className="secondary" onClick={() => setDup(true)} title="Créer une copie du projet (nouvelle édition, autres dates) : sous-projets, horaires, matériel, postes, véhicules et coûts suivent">Dupliquer…</button>
        {!project.isTemplate && <button className="secondary" onClick={() => setRepeat(true)}>Répéter…</button>}
        {!project.isTemplate && <button className="secondary" onClick={saveAsTemplate}>Enregistrer comme modèle</button>}
        <button className="secondary" onClick={exportIcs}>Agenda .ics</button>
        <button className="danger" onClick={async () => {
          const sent = (await db.docs.where({ projectId: project.id }).toArray()).filter(peppolLocked);
          if (sent.length) { alert(`Ce projet contient une facture envoyée par Peppol (${sent.map((d) => d.number).join(', ')}) : il ne peut pas être supprimé.`); return; }
          if (confirm('Supprimer le projet, ses sous-projets, ses documents et ses fichiers ?')) { await deleteProject(project.id); nav('/projets'); }
        }}>Supprimer</button>
      </PageHead>
      {editions.length > 1 && (
        <div className="editions muted" style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center', margin: '-4px 0 10px', fontSize: 13 }}>
          <span title="Projets dupliqués d'une édition à l'autre du même évènement">Éditions :</span>
          {editions.map((e) => e.id === project.id
            ? <strong key={e.id} className="badge">{e.start ? new Date(e.start).getFullYear() : e.number} · {e.number}</strong>
            : <a key={e.id} href={'#/projets/' + e.id} className="badge" title={`${e.name} — ${fmtRange(e.start, e.end)}`}>{e.start ? new Date(e.start).getFullYear() : e.number} · {e.number}</a>)}
        </div>
      )}

      <div className="stats">
        <div className="stat"><b style={{ fontSize: 15 }}>{client?.company || '—'}</b><span>client{project.contactPerson && ` · ${project.contactPerson}`}</span></div>
        <div className="stat"><b style={{ fontSize: 15 }}>{fmtRange(project.start, project.end)}</b><span>{project.venue || 'lieu non défini'} · {subs.length} sous-projet(s)</span></div>
        <div className="stat"><b>{money(finance.totalHT)}</b><span>total HT</span></div>
        <div className="stat"><b style={{ color: finance.margin < 0 ? 'var(--danger)' : undefined }}>{money(finance.margin)}</b><span>marge</span></div>
      </div>

      {venueAlerts.length > 0 && (
        <div className="alert venue-alert">
          {venueAlerts.map((c) => <div key={c.id}><strong><Icon name="warning" />Lieu :</strong> {c.text}</div>)}
        </div>
      )}
      {(conflicts.length > 0 || open > 0) && (
        <div className="alert">
          {conflicts.length > 0 && <div><strong>Manque de matériel :</strong> {Array.from(conflicts.reduce((m, c) => m.set(c.equipment.name, Math.max(m.get(c.equipment.name) || 0, c.shortage)), new Map<string, number>())).map(([n, q]) => `${n} (−${q})`).join(', ')} — <a href="#" onClick={(e) => { e.preventDefault(); goTab('souslocation'); }}>sous-louer</a></div>}
          {open > 0 && <div><strong>{open} poste(s) à pourvoir</strong> — <a href="#" onClick={(e) => { e.preventDefault(); goTab('equipe'); }}>planifier l'équipe</a></div>}
        </div>
      )}
      {project.isTemplate && (
        <div className="info">
          <strong>Modèle de projet</strong> — il n'apparaît pas dans le planning et ne réserve rien. Utilise-le depuis « Projets → + Nouveau projet → À partir d'un modèle ».
        </div>
      )}
      {['demande', 'brouillon', 'option'].includes(project.status) && !project.isTemplate && !subs.every((x) => x.reserve || x.status === 'annule') && (
        <div className="info">Statut « {STATUS_LABELS[project.status]} » : le matériel est décompté des disponibilités mais pas réservé ferme — un projet confirmé passera avant.
          Il sera réservé à la confirmation (devis accepté), ou tout de suite avec « Réserver le matériel » dans l'onglet Planning.</div>
      )}

      <div className="tabs project-tabs">
        {TABS.map(([k, label]) => <button key={k} className={tab === k ? 'on' : ''} onClick={() => goTab(k)}>{label}</button>)}
      </div>

      {tab === 'general' && <GeneralTab d={d} goTab={goTab} />}
      {tab === 'planning' && <PlanningTab d={d} onEditSub={setEditSub} />}
      {tab === 'equipement' && <EquipmentTab d={d} />}
      {tab === 'equipe' && <CrewTab d={d} />}
      {tab === 'couts' && <CostsTab d={d} />}
      {tab === 'finances' && <FinanceTab d={d} />}
      {tab === 'souslocation' && <SubrentTab d={d} />}
      {tab === 'registre' && <LogTab projectId={project.id} />}

      {repeat && <RepeatModal project={project} onClose={() => setRepeat(false)} />}
      {dup && <DuplicateModal project={project} onClose={() => setDup(false)} />}
      {editSub && <SubprojectModal sp={editSub} project={project} onClose={() => setEditSub(null)} />}
    </div>
  );
}

/** Crée des copies du projet à intervalle régulier (projets récurrents). */
function RepeatModal({ project, onClose }: { project: Project; onClose: () => void }) {
  const nav = useNavigate();
  const [freq, setFreq] = useState<'semaine' | '2semaines' | 'mois'>('semaine');
  const [count, setCount] = useState(4);
  const [keepPeople, setKeepPeople] = useState(true);
  const [busy, setBusy] = useState(false);
  const starts = recurrenceStarts(project.start, freq, Math.max(1, Math.min(52, count)));
  return (
    <Modal title="Répéter le projet" onClose={onClose}>
      <form className="form" onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        for (const st of starts) await copyProject(project.id, { name: project.name, status: project.status === 'annule' ? 'brouillon' : project.status, shift: shiftBetween(project.start, st), keepPeople });
        setBusy(false);
        onClose();
        nav('/projets');
      }}>
        <Field label="Fréquence">
          <select value={freq} onChange={(e) => setFreq(e.target.value as typeof freq)}>
            <option value="semaine">Chaque semaine</option><option value="2semaines">Toutes les deux semaines</option><option value="mois">Chaque mois</option>
          </select>
        </Field>
        <Field label="Nombre de répétitions"><NumInput min={1} value={count} onChange={(n) => setCount(n || 1)} /></Field>
        <Field label=" " full><label className="check-row"><input type="checkbox" checked={keepPeople} onChange={(e) => setKeepPeople(e.target.checked)} /> Garder les mêmes personnes sur les postes</label></Field>
        <div className="field full">
          <span>Nouvelles dates de début ({starts.length})</span>
          <div className="muted">{starts.map((s) => fmtDate(s)).join(' · ')}</div>
        </div>
        <div className="form-actions">
          <button type="button" className="secondary" onClick={onClose}>Annuler</button>
          <button type="submit" disabled={busy}>{busy ? 'Création…' : `Créer ${starts.length} projet(s)`}</button>
        </div>
      </form>
    </Modal>
  );
}

/** nom de la nouvelle édition : l'année du nom avance d'autant que les dates (« Festival 2026 » → « Festival 2027 ») */
function nextEditionName(name: string, years: number, newYear?: number): string {
  if (years > 0 && /\b(19|20)\d{2}\b/.test(name)) return name.replace(/\b((?:19|20)\d{2})\b/g, (y) => String(+y + years));
  // pas d'année dans le nom : on ajoute celle de la nouvelle édition pour distinguer les deux projets
  return years > 0 && newYear ? `${name} ${newYear}` : `${name} (copie)`;
}

/** Dupliquer : copie du projet à d'autres dates (édition suivante), reliée à l'original. */
function DuplicateModal({ project, onClose }: { project: Project; onClose: () => void }) {
  const nav = useNavigate();
  const d0 = (project.start || '').slice(0, 10);
  const plusYear = d0 ? `${+d0.slice(0, 4) + 1}${d0.slice(4)}` : '';
  const [date, setDate] = useState(plusYear);
  const years = d0 && date ? +date.slice(0, 4) - +d0.slice(0, 4) : 0;
  const [name, setName] = useState(nextEditionName(project.name, 1, plusYear ? +plusYear.slice(0, 4) : undefined));
  const [touched, setTouched] = useState(false);
  const [edition, setEdition] = useState(true);
  const [keepPeople, setKeepPeople] = useState(false);
  const [busy, setBusy] = useState(false);
  const newStart = date ? date + (project.start || '').slice(10) : project.start;
  const end = project.end && project.start ? shiftDate(project.end, shiftBetween(project.start, newStart)) : undefined;
  return (
    <Modal title="Dupliquer le projet" onClose={onClose}>
      <form className="form" onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        try {
          const p = await copyProject(project.id, { name: name.trim() || project.name, status: 'brouillon', shift: shiftBetween(project.start, newStart), keepPeople, edition });
          onClose();
          nav('/projets/' + p.id);
        } finally { setBusy(false); }
      }}>
        <Field label="Nom de la copie" full><input required autoFocus value={name} onChange={(e) => { setName(e.target.value); setTouched(true); }} /></Field>
        <Field label="Nouvelle date de début">
          <input type="date" value={date} onChange={(e) => { setDate(e.target.value); if (!touched && e.target.value) setName(nextEditionName(project.name, +e.target.value.slice(0, 4) - +d0.slice(0, 4), +e.target.value.slice(0, 4))); }} />
        </Field>
        <Field label="Fin (calculée)"><input readOnly value={end ? fmtDate(end) : ''} tabIndex={-1} /></Field>
        <div className="field full" style={{ gap: 6 }}>
          <label className="check-row" title="Les éditions d'un même évènement sont reliées : on passe de l'une à l'autre depuis l'en-tête du projet">
            <input type="checkbox" checked={edition} onChange={(e) => setEdition(e.target.checked)} /> Nouvelle édition du même évènement (relier les projets)
          </label>
          <label className="check-row" title="Sinon les postes sont recopiés sans personne, à pourvoir">
            <input type="checkbox" checked={keepPeople} onChange={(e) => setKeepPeople(e.target.checked)} /> Garder les mêmes techniciens sur les postes
          </label>
        </div>
        <p className="muted" style={{ margin: 0, gridColumn: "1 / -1", fontSize: 13 }}>
          Copiés : client, lieu, sous-projets et horaires (décalés{years ? ` de ${years} an${years > 1 ? 's' : ''}` : ''}), matériel, postes, véhicules, coûts supplémentaires, notes et tâches.
          Pas copiés : documents (devis, factures), référence de commande du client, coûts réels, fichiers. La copie démarre en « Brouillon ».
        </p>
        <div className="form-actions">
          <button type="button" className="secondary" onClick={onClose}>Annuler</button>
          <button type="submit" disabled={busy}>{busy ? 'Copie…' : 'Dupliquer'}</button>
        </div>
      </form>
    </Modal>
  );
}
