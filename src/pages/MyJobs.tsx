/**
 * « Mes jobs » : la page du sous-traitant connecté. Pour chaque projet où il a un poste : ses horaires, le lieu
 * (adresse, plan, accès, parking, électricité, contact sur place), le matériel prévu (sans prix), les notes publiques,
 * les collègues et les véhicules. Jamais de prix, de client, de note privée ni de mail.
 * Avec le serveur, il ne reçoit d'ailleurs que ces informations (server/_soustraitant.php).
 */
import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect } from 'react';
import { Empty, PageHead } from '../components/ui';
import { Icon } from '../components/Icon';
import { useUser } from '../auth';
import { db } from '../db';
import { hashParam } from '../filterMemory';
import { mapsUrl, placeAddress, placeName, spotOf } from '../places';
import type { CrewAssignment, EquipmentLine, Project, Subproject } from '../types';
import { VENUE_INFO_LABELS, type VenueInfo } from '../types';
import { fmtDate, fmtRange } from '../utils';

const hm = (s?: string) => (s && s.length > 10 ? s.slice(11, 16) : '');
/** « sam. 12/07 08:00 → 23:00 » (même jour) ou les deux dates */
function slot(start: string, end: string) {
  const d = new Date(start);
  const day = isNaN(d.getTime()) ? '' : d.toLocaleDateString('fr-FR', { weekday: 'short', day: '2-digit', month: '2-digit' });
  return start.slice(0, 10) === end.slice(0, 10) ? `${day} ${hm(start)} → ${hm(end)}` : fmtRange(start, end);
}

function Job({ project, mine, open }: { project: Project; mine: CrewAssignment[]; open: boolean }) {
  const subIds = [...new Set(mine.map((c) => c.subprojectId))];
  const data = useLiveQuery(async () => {
    const [subs, lines, crew, venue, vas] = await Promise.all([
      db.subprojects.bulkGet(subIds),
      db.lines.where('subprojectId').anyOf(subIds).toArray(),
      db.crew.where('subprojectId').anyOf(subIds).toArray(),
      project.venueId ? db.contacts.get(project.venueId) : undefined,
      db.vehicleAssignments.where('subprojectId').anyOf(subIds).toArray(),
    ]);
    const people = await db.people.bulkGet([...new Set(crew.map((c) => c.personId).filter((x): x is string => !!x))]);
    const vehicles = await db.vehicles.bulkGet([...new Set(vas.map((v) => v.vehicleId))]);
    const eq = await db.equipment.bulkGet([...new Set(lines.map((l) => l.equipmentId).filter((x): x is string => !!x))]);
    return { subs: subs.filter((s): s is Subproject => !!s), lines, crew, venue, vas, people: people.filter(Boolean), vehicles: vehicles.filter(Boolean), eq: eq.filter(Boolean) };
  }, [project.id, subIds.join(',')]);
  const myIds = new Set(mine.map((c) => c.id));
  if (!data) return null;
  const spot = spotOf(data.venue, project.spotId);
  const addr = placeAddress(data.venue, spot) || project.venue || '';
  const info: VenueInfo = { ...data.venue?.venueInfo, ...spot?.info };
  const pName = new Map(data.people.map((p) => [p!.id, p!]));
  const notes = [project.notes, ...(project.noteList || []).filter((n) => n.public || n.on.includes('feuille_route') || n.on.includes('bon_sortie')).map((n) => [n.title, n.text].filter(Boolean).join(' : '))].filter((x): x is string => !!x && !!x.trim());
  const linesBySub = (sid: string) => data.lines.filter((l) => l.subprojectId === sid && !l.optional).sort((a, b) => a.order - b.order);
  return (
    <details className="card job" id={'job-' + project.id} open={open}>
      <summary>
        <span className="job-title"><strong>{project.name}</strong> <span className="muted">{project.number}</span></span>
        <span className="muted">{fmtRange(project.start, project.end)}</span>
      </summary>

      <h3><Icon name="clock" /> Mes horaires</h3>
      <ul className="job-list">
        {mine.sort((a, b) => a.start.localeCompare(b.start)).map((c) => (
          <li key={c.id}><strong>{c.function}</strong> · {slot(c.start, c.end)}{!c.final && <span className="badge" style={{ marginLeft: 6 }}>provisoire</span>}{c.notes ? <div className="muted">{c.notes}</div> : null}</li>
        ))}
      </ul>

      <h3><Icon name="building" /> Lieu</h3>
      {addr ? (
        <p style={{ marginTop: 0 }}>
          {placeName(data.venue, spot) || project.venue}{addr && <><br />{addr} · <a href={mapsUrl(addr)} target="_blank" rel="noreferrer">Itinéraire</a></>}
          {data.venue?.phone && <><br />Tél. <a href={'tel:' + data.venue.phone}>{data.venue.phone}</a></>}
        </p>
      ) : <p className="muted" style={{ marginTop: 0 }}>Lieu pas encore indiqué.</p>}
      {(Object.keys(VENUE_INFO_LABELS) as (keyof VenueInfo)[]).filter((k) => info[k]?.trim()).map((k) => (
        <p key={k} className="job-info"><strong>{VENUE_INFO_LABELS[k]}</strong><br />{info[k]}</p>
      ))}
      {data.venue?.comments?.filter((c) => c.onRoadmap).map((c) => <p key={c.id} className="job-info">{c.text}</p>)}

      {notes.length > 0 && <>
        <h3><Icon name="file" /> Infos</h3>
        {notes.map((n, i) => <p key={i} className="job-info">{n}</p>)}
      </>}

      {data.subs.sort((a, b) => a.order - b.order).map((s) => {
        const lines = linesBySub(s.id);
        const periods = (s.periods || []).filter((p) => !p.hideInternal);
        const team = data.crew.filter((c) => c.subprojectId === s.id && !myIds.has(c.id) && c.personId);
        const vas = data.vas.filter((v) => v.subprojectId === s.id);
        return (
          <div key={s.id} className="job-sub">
            {data.subs.length > 1 || s.name ? <h3>{s.name || 'Salle'}</h3> : null}
            {periods.length > 0 && <ul className="job-list">{periods.map((p) => <li key={p.id}>{p.name} · {slot(p.start, p.end)}</li>)}</ul>}
            {s.notes?.trim() && <p className="job-info">{s.notes}</p>}
            {lines.length > 0 && <>
              <h4>Matériel ({lines.reduce((n, l) => n + (l.kitPart ? 0 : l.qty), 0)})</h4>
              <ul className="job-gear">{lines.map((l: EquipmentLine) => <li key={l.id} className={l.kitPart ? 'kit-part' : ''}><span className="qty">{l.qty}</span> {l.name}</li>)}</ul>
            </>}
            {team.length > 0 && <>
              <h4>Équipe</h4>
              <ul className="job-list">{team.map((c) => { const p = pName.get(c.personId!); return <li key={c.id}>{p?.name || '—'} · {c.function} · {slot(c.start, c.end)}{p?.phone && <> · <a href={'tel:' + p.phone}>{p.phone}</a></>}</li>; })}</ul>
            </>}
            {vas.length > 0 && <>
              <h4>Véhicules</h4>
              <ul className="job-list">{vas.map((v) => { const ve = data.vehicles.find((x) => x!.id === v.vehicleId); return <li key={v.id}>{ve?.name || 'Véhicule'}{ve?.plate ? ` (${ve.plate})` : ''} · {slot(v.start, v.end)}{v.driverId ? ` · chauffeur : ${pName.get(v.driverId)?.name || '—'}` : ''}</li>; })}</ul>
            </>}
          </div>
        );
      })}
    </details>
  );
}

export default function MyJobs() {
  const me = useUser();
  const pid = me?.personId;
  const crew = useLiveQuery(() => (pid ? db.crew.where('personId').equals(pid).toArray() : Promise.resolve([] as CrewAssignment[])), [pid]) || [];
  const projects = useLiveQuery(() => db.projects.bulkGet([...new Set(crew.map((c) => c.projectId))]), [crew.map((c) => c.projectId).join(',')]) || [];
  const asked = hashParam('job');
  const since = new Date(Date.now() - 2 * 86400000).toISOString().slice(0, 10);
  const list = projects.filter((p): p is Project => !!p && !p.isTemplate && p.status !== 'annule')
    .map((p) => ({ p, mine: crew.filter((c) => c.projectId === p.id) }))
    .filter((x) => x.mine.length);
  const upcoming = list.filter((x) => x.mine.some((c) => c.end.slice(0, 10) >= since)).sort((a, b) => a.p.start.localeCompare(b.p.start));
  const past = list.filter((x) => !upcoming.includes(x)).sort((a, b) => b.p.start.localeCompare(a.p.start));
  useEffect(() => { if (asked) document.getElementById('job-' + asked)?.scrollIntoView({ block: 'start' }); }, [asked, list.length]);
  return (
    <>
      <PageHead title="Mes jobs" />
      {!pid && <div className="info">Ton compte n'est pas encore relié à ta fiche technicien : demande à l'administrateur de la choisir (Paramètres → Bases et utilisateurs).</div>}
      {pid && !list.length && <Empty>Aucun job prévu pour toi pour le moment.</Empty>}
      {upcoming.map(({ p, mine }, i) => <Job key={p.id} project={p} mine={mine} open={asked ? asked === p.id : i < 3} />)}
      {past.length > 0 && <>
        <h2 className="muted" style={{ marginTop: 24 }}>Jobs passés</h2>
        {past.map(({ p, mine }) => <Job key={p.id} project={p} mine={mine} open={asked === p.id} />)}
      </>}
      <p className="muted" style={{ fontSize: 12 }}>Mis à jour le {fmtDate(new Date().toISOString())}.</p>
    </>
  );
}
