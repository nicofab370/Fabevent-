import { inPreset, PeriodFilter } from '../components/PeriodFilter';
import { ContactField } from '../components/ContactField';
import { useLiveQuery } from 'dexie-react-hooks';
import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Empty, Field, Modal, NumInput, PageHead, StatusBadge, useSettings } from '../components/ui';
import { DEFAULT_PROJECT_TYPES, db, nextNumber } from '../db';
import { copyProject, shiftBetween } from '../projectOps';
import type { Project, ProjectStatus } from '../types';
import { STATUS_LABELS } from '../types';
import { fmtRange, save, toLocalInput } from '../utils';
import { ContactForm } from './Contacts';
import { ContactPicker } from '../components/ContactPicker';
import { CsvButton, customText, exportCsv, Tags } from '../components/extra';
import { Icon } from '../components/Icon';
import { BulkBar, BulkSet, SelectAllTh, SelectTd, useSelection } from '../components/Selection';
import { deleteProject } from '../utils';
import { setProjectStatus } from './project/status';
import type { ProjectData } from './project/shared';
import { INVOICE_TYPES } from '../types';
import { hashParam, useFilter } from '../filterMemory';
import { useAvailability } from '../data';
import { loadInvoicingQueue } from '../invoicing';
import { loadProjectTotals } from './project/shared';
import { endAfterStart, inView, NO_FLAGS, PROJECT_VIEWS, sortForView, STATUS_GROUPS, statusMatches, todo, type ProjectFlags } from '../projectViews';
import { RESERVING } from '../types';

type Draft = Omit<Project, 'id' | 'createdAt' | 'updatedAt' | 'number'> & Partial<Project>;

function ProjectForm({ initial, onDone }: { initial?: Draft; onDone: (p?: Project) => void }) {
  const today = new Date();
  today.setHours(8, 0, 0, 0);
  const end = new Date(today);
  end.setHours(23, 0);
  const [p, setP] = useState<Draft>(initial || { name: '', status: 'brouillon', start: toLocalInput(today), end: toLocalInput(end), discount: 0 });
  const [newContact, setNewContact] = useState<'client' | 'lieu' | null>(null);
  const settings = useSettings();
  const types = settings.projectTypes?.length ? settings.projectTypes : DEFAULT_PROJECT_TYPES;
  const clients = useLiveQuery(() => db.contacts.orderBy('company').toArray(), []) || [];
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setP({ ...p, [k]: v });

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (p.end < p.start) return alert('La fin doit être après le début.');
    const isNew = !p.id;
    const number = p.number || (await nextNumber('P'));
    // nouveau projet : régime de TVA et remise globale par défaut du client
    const client = isNew && p.clientId ? clients.find((c) => c.id === p.clientId) : undefined;
    const saved = await save(db.projects, {
      ...p, number, vatRegime: p.vatRegime ?? client?.vatRegime, discount: p.discount || client?.discounts?.total || 0,
      // nouveau projet : note automatique, remises par partie, assurance et bon de commande du client
      ...(client ? {
        notes: [p.notes, client.autoProjectNote].filter((x) => x?.trim()).join('\n\n') || undefined,
        partDiscounts: p.partDiscounts || client.partDiscounts,
        insurancePct: p.insurancePct ?? client.insurancePct,
        externalRef: p.externalRef || client.purchaseNumber,
      } : {}),
    } as Project);
    if (isNew) {
      // Un premier sous-projet est créé automatiquement
      await save(db.subprojects, { projectId: saved.id, name: 'Principal', venue: saved.venue, status: saved.status, start: saved.start, end: saved.end, order: 0 });
    }
    onDone(saved);
  };

  if (newContact) {
    // nouveau client ou nouveau lieu, puis retour au projet avec ce contact choisi
    return <ContactForm initial={{ type: newContact, company: '' }} onDone={(c) => {
      setNewContact(null);
      if (!c) return;
      if (newContact === 'lieu') setP({ ...p, venueId: c.id, venue: c.company, spotId: undefined });
      else setP({ ...p, clientId: c.id, contactPerson: undefined, contactPersonId: undefined, departmentId: undefined });
    }} />;
  }

  return (
    <form className="form" onSubmit={submit}>
      <Field label="Nom du projet *" full><input required autoFocus value={p.name} onChange={(e) => set('name', e.target.value)} /></Field>
      <Field label="Client">
        <div style={{ display: 'flex', gap: 6 }}>
          <ContactField label="client" contacts={clients.filter((c) => c.type === 'client' || c.id === p.clientId)} value={p.clientId}
            onChange={(id) => setP({ ...p, clientId: id, contactPerson: undefined, contactPersonId: undefined, departmentId: undefined })} />
          <button type="button" className="secondary small" title="Nouveau client" aria-label="Nouveau client" onClick={() => setNewContact('client')}>+</button>
        </div>
        {clients.find((c) => c.id === p.clientId)?.warning && <div className="warn-banner" role="alert" style={{ marginTop: 6 }}><strong>Avertissement : </strong>{clients.find((c) => c.id === p.clientId)!.warning}</div>}
      </Field>
      {(() => {
        const client = clients.find((c) => c.id === p.clientId);
        return client ? (
          <Field label="Service / interlocuteur">
            <ContactPicker client={client} value={p} onChange={(v) => setP({ ...p, ...v })} />
          </Field>
        ) : null;
      })()}
      <Field label="Type de projet">
        <select value={p.typeName || ''} onChange={(e) => setP({ ...p, typeName: e.target.value || undefined, color: types.find((t) => t.name === e.target.value)?.color })}>
          <option value="">—</option>
          {types.map((t) => <option key={t.name} value={t.name}>{t.name}</option>)}
        </select>
      </Field>
      <Field label="Statut">
        <select value={p.status} onChange={(e) => set('status', e.target.value as ProjectStatus)}>
          {Object.entries(STATUS_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
      </Field>
      <Field label="Début"><input type="datetime-local" required value={p.start} onChange={(e) => setP({ ...p, start: e.target.value, end: endAfterStart(p, e.target.value) })} /></Field>
      <Field label="Fin"><input type="datetime-local" required value={p.end} onChange={(e) => set('end', e.target.value)} /></Field>
      <Field label="Lieu">
        <div style={{ display: 'flex', gap: 6 }}>
          <ContactField label="lieu" contacts={clients.filter((c) => c.type === 'lieu' || c.id === p.venueId)} value={p.venueId}
            onChange={(id) => { const v = clients.find((c) => c.id === id); setP({ ...p, venueId: id, spotId: undefined, venue: v ? v.company : undefined }); }} />
          <button type="button" className="secondary small" title="Nouveau lieu" aria-label="Nouveau lieu" onClick={() => setNewContact('lieu')}>+</button>
        </div>
        {!p.venueId && <input style={{ marginTop: 6 }} value={p.venue || ''} onChange={(e) => set('venue', e.target.value)} placeholder="ou un lieu en texte libre (non enregistré)" aria-label="Lieu en texte libre" />}
      </Field>
      <Field label="Remise globale (%)"><NumInput value={p.discount} onChange={(n) => set('discount', n)} /></Field>
      <label className="check-row" style={{ margin: '2px 0 10px' }}>
        <input type="checkbox" checked={!!p.free} onChange={(e) => set('free', e.target.checked)} aria-label="Projet offert (gratuit)" />
        Projet offert (gratuit) — les devis et factures seront à 0 €
      </label>
      <Field label="Notes (visibles sur feuille de route / bon de sortie)" full><textarea value={p.notes || ''} onChange={(e) => set('notes', e.target.value)} /></Field>
      <div className="form-actions">
        <button type="button" className="secondary" onClick={() => onDone()}>Annuler</button>
        <button type="submit">Enregistrer</button>
      </div>
    </form>
  );
}

export default function Projects() {
  const nav = useNavigate();
  const projects = useLiveQuery(() => db.projects.orderBy('start').reverse().toArray(), []) || [];
  const contacts = useLiveQuery(() => db.contacts.toArray(), []) || [];
  const [q, setQ] = useFilter('projets.q', '', hashParam('q'));
  const [status, setStatus] = useFilter('projets.status', '');
  const [view, setView] = useFilter('projets.view', 'actifs');
  // affichage : liste unique, groupes par statut (par défaut) ou colonnes kanban
  const [layout, setLayout] = useFilter('projets.layout', 'groupes');
  const [folded, setFolded] = useState<string[]>([]);
  const [clientF, setClientF] = useFilter('projets.client', '');
  const [typeF, setTypeF] = useFilter('projets.type', '');
  const [period, setPeriod] = useFilter('projets.period', '');
  const [manager, setManager] = useFilter('projets.manager', '');
  const [searchParams, setSearchParams] = useSearchParams();
  // ?date=AAAA-MM-JJ (clic sur un jour du planning) : nouveau projet pré-rempli à cette date
  const dateParam = searchParams.get('date');
  const [creating, setCreating] = useState(!!dateParam || searchParams.has('nouveau'));
  const [fromTemplate, setFromTemplate] = useState(false);
  const [showTemplates, setShowTemplates] = useState(false);
  const cMap = new Map(contacts.map((c) => [c.id, c.company]));
  const templates = projects.filter((p) => p.isTemplate);
  const [tag, setTag] = useFilter('projets.tag', '');
  const listFields = (useSettings().customFields || []).filter((f) => f.entity === 'projet' && f.inList);
  const [fieldFilter, setFieldFilter] = useFilter<Record<string, string>>('projets.fields', {});
  const allTags = Array.from(new Set(projects.flatMap((p) => p.tags || []))).sort();
  // indicateurs : postes à venir sans technicien, matériel qui manque (réservations fermes), facturation arrivée
  const av = useAvailability();
  const crew = useLiveQuery(() => db.crew.toArray(), []) || [];
  const toInvoice = useLiveQuery(async () => new Set((await loadInvoicingQueue(await loadProjectTotals()))
    .filter((q) => !q.project.externalInvoiced && q.total > 0 && (q.next?.state === 'a_facturer' || q.next?.state === 'en_retard')).map((q) => q.project.id)), []) || new Set<string>();
  const now = toLocalInput(new Date());
  const flags = new Map<string, ProjectFlags>();
  const flag = (id: string) => { let f = flags.get(id); if (!f) flags.set(id, (f = { ...NO_FLAGS })); return f; };
  const subStatus = new Map(av.subs.map((x) => [x.id, x.status]));
  for (const c of crew) if (!c.personId && c.end >= now && RESERVING.includes(subStatus.get(c.subprojectId) || 'annule')) flag(c.projectId).openPosts++;
  const short = new Map<string, Set<string>>();
  for (const c of av.conflicts()) if (c.level === 'ferme' && c.end >= now) short.set(c.projectId, new Set([...(short.get(c.projectId) || []), c.equipment.id]));
  for (const [id, eqs] of short) flag(id).shortage = eqs.size;
  for (const id of toInvoice) flag(id).toInvoice = true;
  const flagsOf = (id: string) => flags.get(id) || NO_FLAGS;
  const usedClients = Array.from(new Set(projects.filter((p) => !p.isTemplate && p.clientId).map((p) => p.clientId!)))
    .map((id) => [id, cMap.get(id) || '?'] as [string, string]).sort((a, b) => a[1].localeCompare(b[1]));
  const usedTypes = Array.from(new Set(projects.filter((p) => !p.isTemplate).map((p) => p.typeName).filter((t): t is string => !!t))).sort();
  const base = projects.filter((p) =>
    !!p.isTemplate === showTemplates &&
    statusMatches(status, p.status) &&
    (!manager || p.manager === manager) &&
    (!clientF || p.clientId === clientF) &&
    (!typeF || p.typeName === typeF) &&
    inPreset(period, p.start, p.end) &&
    (!tag || p.tags?.includes(tag)) &&
    listFields.every((f) => !fieldFilter[f.id] || customText(f, p.custom?.[f.id]) === fieldFilter[f.id]) &&
    [p.number, p.name, p.venue, p.clientId && cMap.get(p.clientId), ...(p.tags || [])].join(' ').toLowerCase().includes(q.toLowerCase()));
  const viewCount = (v: string) => base.filter((p) => inView(v, p, flagsOf(p.id), now)).length;
  const filtered = showTemplates ? base : sortForView(view, base.filter((p) => inView(view, p, flagsOf(p.id), now)));
  const anyFilter = !!(q || status || period || manager || clientF || typeF || tag || Object.values(fieldFilter).some(Boolean));
  const clearFilters = () => { setQ(''); setStatus(''); setPeriod(''); setManager(''); setClientF(''); setTypeF(''); setTag(''); setFieldFilter({}); };
  const sel = useSelection(filtered.map((p) => p.id));
  const types = useSettings().projectTypes || DEFAULT_PROJECT_TYPES;
  const csv = (list = filtered) => exportCsv('projets.csv', ['Numéro', 'Projet', 'Type', 'Client', 'Début', 'Fin', 'Lieu', 'Statut', 'Référence client', 'Étiquettes'],
    list.map((p) => [p.number, p.name, p.typeName, p.clientId ? cMap.get(p.clientId) : '', p.start.replace('T', ' '), p.end.replace('T', ' '), p.venue, STATUS_LABELS[p.status], p.externalRef, (p.tags || []).join(', ')]));

  const row = (p: Project) => (
    <tr key={p.id} className="click" onClick={() => nav('/projets/' + p.id)}>
      <SelectTd sel={sel} id={p.id} label={p.name} />
      <td className="muted">{p.number}</td>
      <td><span className="color-dot" style={{ background: p.color || 'var(--border)' }} /><strong>{p.name}</strong> {p.free && <span className="avail ok">offert</span>} <Tags tags={p.tags} /></td>
      <td className="muted">{p.typeName}</td>
      <td>{p.clientId && cMap.get(p.clientId)}</td>
      <td>{fmtRange(p.start, p.end)}</td>
      <td>{p.venue}</td>
      {listFields.map((f) => <td key={f.id}>{customText(f, p.custom?.[f.id])}</td>)}
      <td><StatusBadge status={p.status} /></td>
      {!showTemplates && <td className="project-todo">{todo(p, flagsOf(p.id), now).filter((r) => r !== 'à confirmer').map((r) => <span key={r} className={'avail ' + (r === 'à facturer' ? 'warn' : 'ko')}>{r}</span>)}</td>}
    </tr>
  );
  // groupes par statut, dans l'ordre du cycle de vie d'un projet
  const groups = (Object.keys(STATUS_LABELS) as ProjectStatus[]).map((st) => [st, filtered.filter((p) => p.status === st)] as [ProjectStatus, Project[]]).filter(([, l]) => l.length > 0);

  return (
    <>
      <PageHead title={showTemplates ? 'Modèles de projet' : 'Projets'}>
        <CsvButton onClick={() => csv()} />
        <button className="secondary" onClick={() => setShowTemplates(!showTemplates)}>{showTemplates ? <><Icon name="arrow-left" />Projets</> : `Modèles (${templates.length})`}</button>
        {templates.length > 0 && <button className="secondary" onClick={() => setFromTemplate(true)}>+ À partir d'un modèle</button>}
        <button onClick={() => setCreating(true)}>+ Nouveau projet</button>
      </PageHead>
      {showTemplates && <div className="info">Un modèle se crée depuis un projet existant (« Enregistrer comme modèle ») : il garde sous-projets, horaires, matériel, postes et coûts, sans rien réserver.</div>}
      <div className="card">
        {!showTemplates && (
          <div className="toolbar project-views">
            <div className="seg" role="group" aria-label="Vue des projets">
              {PROJECT_VIEWS.map(([v, l, t]) => (
                <button key={v} type="button" aria-pressed={view === v} title={t} onClick={() => setView(v)}>{l} <span className="seg-n">{viewCount(v)}</span></button>
              ))}
            </div>
            <div className="seg layout-seg" role="group" aria-label="Affichage">
              {([['liste', 'Liste', 'list'], ['groupes', 'Groupes', 'grid'], ['kanban', 'Kanban', 'columns']] as const).map(([v, l, ic]) => (
                <button key={v} type="button" aria-pressed={layout === v} title={`Affichage : ${l.toLowerCase()}`} onClick={() => setLayout(v)}>{ic === 'columns' ? <span className="ico-cols" aria-hidden="true"><i /><i /><i /></span> : <Icon name={ic} />}{l}</button>
              ))}
            </div>
          </div>
        )}
        <div className="toolbar">
          <input placeholder="Rechercher…" value={q} onChange={(e) => setQ(e.target.value)} />
          <select value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Statut">
            <option value="">Tous statuts</option>
            <optgroup label="Groupes">
              {Object.entries(STATUS_GROUPS).map(([k, g]) => <option key={k} value={k}>{g.label}</option>)}
            </optgroup>
            <optgroup label="Statut">
              {Object.entries(STATUS_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </optgroup>
          </select>
          {usedClients.length > 0 && (
            <select value={clientF} onChange={(e) => setClientF(e.target.value)} aria-label="Client">
              <option value="">Tous les clients</option>
              {usedClients.map(([id, n]) => <option key={id} value={id}>{n}</option>)}
            </select>
          )}
          {usedTypes.length > 0 && (
            <select value={typeF} onChange={(e) => setTypeF(e.target.value)} aria-label="Type de projet">
              <option value="">Tous les types</option>
              {usedTypes.map((t) => <option key={t}>{t}</option>)}
            </select>
          )}
          <PeriodFilter value={period} onChange={setPeriod} />
          {projects.some((p) => p.manager) && (
            <select value={manager} onChange={(e) => setManager(e.target.value)} aria-label="Chargé de projet">
              <option value="">Tous les chargés de projet</option>
              {Array.from(new Set(projects.map((p) => p.manager).filter((m): m is string => !!m))).sort().map((m) => <option key={m}>{m}</option>)}
            </select>
          )}
          {listFields.map((f) => {
            const values = f.type === 'liste' ? f.choices || [] : Array.from(new Set(projects.map((p) => customText(f, p.custom?.[f.id])).filter(Boolean))).sort();
            return values.length ? (
              <select key={f.id} value={fieldFilter[f.id] || ''} onChange={(e) => setFieldFilter({ ...fieldFilter, [f.id]: e.target.value })} title={f.label}>
                <option value="">{f.label} : tous</option>
                {values.map((v) => <option key={v} value={v}>{v}</option>)}
              </select>
            ) : null;
          })}
          {allTags.length > 0 && (
            <select value={tag} onChange={(e) => setTag(e.target.value)}>
              <option value="">Toutes étiquettes</option>
              {allTags.map((t) => <option key={t} value={t}>{t}</option>)}
            </select>
          )}
          {anyFilter && <button type="button" className="secondary small" onClick={clearFilters}>Effacer les filtres</button>}
        </div>
        {!showTemplates && <p className="muted project-count">{filtered.length} projet(s){view !== 'tous' && base.length > filtered.length ? <> sur {base.length} : <button type="button" className="ghost small" onClick={() => setView('tous')}>tout afficher</button></> : ''}</p>}
        <BulkBar sel={sel} noun={showTemplates ? 'modèle(s)' : 'projet(s)'}>
          {!showTemplates && <BulkSet label="Changer le statut" options={Object.entries(STATUS_LABELS)} onApply={async (st) => {
            if (!confirm(`Passer ${sel.size} projet(s) en « ${STATUS_LABELS[st as ProjectStatus]} » ?`)) return;
            const eqMap = new Map((await db.equipment.toArray()).map((e) => [e.id, e]));
            for (const id of sel.ids) {
              const project = await db.projects.get(id);
              if (!project) continue;
              const [subs, lines] = await Promise.all([db.subprojects.where({ projectId: id }).toArray(), db.lines.where({ projectId: id }).toArray()]);
              await setProjectStatus({ project, subs, lines, eqMap } as unknown as ProjectData, st as ProjectStatus);
            }
          }} />}
          <BulkSet label="Changer le type" options={types.map((t) => [t.name, t.name])} onApply={async (name) => {
            for (const id of sel.ids) await db.projects.update(id, { typeName: name, updatedAt: new Date().toISOString() });
          }} />
          {!showTemplates && <button className="secondary small" title="Déjà facturés en dehors de FabEvent (ex. dans Rentman avant l'import) : plus proposés « à facturer »" onClick={async () => {
            if (!confirm(`Marquer ${sel.size} projet(s) comme déjà facturé(s) en dehors de FabEvent ?\nIls ne seront plus proposés « à facturer » (réversible dans l'onglet Finances du projet).`)) return;
            const now = new Date().toISOString();
            await db.transaction('rw', db.projects, async () => { for (const id of sel.ids) await db.projects.update(id, { externalInvoiced: true, updatedAt: now }); });
            sel.clear();
          }}>Marquer facturés</button>}
          <button className="secondary small" onClick={() => csv(filtered.filter((p) => sel.has(p.id)))}>Exporter (CSV)</button>
          <button className="danger small" onClick={async () => {
            const invoiced = new Set((await db.docs.where('projectId').anyOf(sel.ids).toArray()).filter((d) => INVOICE_TYPES.includes(d.type)).map((d) => d.projectId));
            const ok = sel.ids.filter((id) => !invoiced.has(id));
            const msg = `Supprimer ${ok.length} projet(s), avec leurs sous-projets, documents et fichiers ?`
              + (invoiced.size ? `\n${invoiced.size} projet(s) déjà facturé(s) sont gardés (une facture émise ne se supprime pas).` : '');
            if (!ok.length) { alert(`Les ${invoiced.size} projet(s) sélectionnés sont déjà facturés : ils ne peuvent pas être supprimés.`); return; }
            if (!confirm(msg)) return;
            for (const id of ok) await deleteProject(id);
            sel.clear();
          }}>Supprimer</button>
        </BulkBar>
        {filtered.length === 0 ? <Empty>{showTemplates ? 'Aucun modèle.' : view === 'a_traiter' ? 'Rien à traiter.' : 'Aucun projet.'}</Empty>
          : showTemplates || layout === 'liste' ? (
          <div className="table-wrap">
            <table className="list">
              <thead><tr><SelectAllTh sel={sel} /><th>N°</th><th>Projet</th><th>Type</th><th>Client</th><th>Dates</th><th>Lieu</th>{listFields.map((f) => <th key={f.id}>{f.label}</th>)}<th>Statut</th>{!showTemplates && <th className="no-sort">À faire</th>}</tr></thead>
              <tbody>{filtered.map(row)}</tbody>
            </table>
          </div>
        ) : layout === 'kanban' ? (
          <div className="kanban" role="list">
            {groups.map(([st, list]) => (
              <section key={st} className={'kcol g-' + st} role="listitem" aria-label={`${STATUS_LABELS[st]} : ${list.length} projet(s)`}>
                <header className="kcol-head"><span className="kcol-title">{STATUS_LABELS[st]}</span><span className="kcol-n">{list.length}</span></header>
                <div className="kcol-body">
                  {list.map((p) => {
                    const todos = todo(p, flagsOf(p.id), now).filter((x) => x !== 'à confirmer');
                    return (
                      <button key={p.id} type="button" className="kcard" onClick={() => nav('/projets/' + p.id)}>
                        <span className="kcard-top"><span className="color-dot" style={{ background: p.color || 'var(--border)' }} /><strong>{p.name}</strong></span>
                        {p.clientId && <span className="kcard-client">{cMap.get(p.clientId)}</span>}
                        <span className="kcard-meta"><Icon name="calendar" />{fmtRange(p.start, p.end)}</span>
                        {p.venue && <span className="kcard-meta"><Icon name="pin" />{p.venue}</span>}
                        <span className="kcard-foot"><span className="muted">{p.number}</span>{p.typeName && <span className="kcard-type">{p.typeName}</span>}</span>
                        {todos.length > 0 && <span className="kcard-todo">{todos.map((t) => <span key={t} className={'avail ' + (t === 'à facturer' ? 'warn' : 'ko')}>{t}</span>)}</span>}
                      </button>
                    );
                  })}
                </div>
              </section>
            ))}
          </div>
        ) : (
          <div className="pgroups">
            {groups.map(([st, list]) => {
              const shut = folded.includes(st);
              return (
                <section key={st} className={'pgroup g-' + st + (shut ? ' shut' : '')}>
                  <h3 className="pgroup-title">
                    <button type="button" className="ghost pgroup-toggle" aria-expanded={!shut} onClick={() => setFolded(shut ? folded.filter((x) => x !== st) : [...folded, st])}>
                      <Icon name={shut ? 'chevron-right' : 'chevron-down'} />{STATUS_LABELS[st]}
                    </button>
                    <span className="pgroup-n">{list.length} projet(s)</span>
                  </h3>
                  {!shut && (
                    <div className="table-wrap">
                      <table className="list pgroup-table">
                        <thead><tr><SelectAllTh sel={sel} /><th>N°</th><th>Projet</th><th>Type</th><th>Client</th><th>Dates</th><th>Lieu</th>{listFields.map((f) => <th key={f.id}>{f.label}</th>)}<th>Statut</th>{!showTemplates && <th className="no-sort">À faire</th>}</tr></thead>
                        <tbody>{list.map(row)}</tbody>
                      </table>
                    </div>
                  )}
                </section>
              );
            })}
          </div>
        )}
      </div>
      {fromTemplate && <FromTemplateModal templates={templates} onClose={() => setFromTemplate(false)} />}
      {creating && (
        <Modal title="Nouveau projet" onClose={() => { setCreating(false); setSearchParams({}); }}>
          <ProjectForm
            initial={dateParam ? { name: '', status: 'brouillon', start: dateParam + 'T08:00', end: dateParam + 'T23:00', discount: 0 } as Draft : undefined}
            onDone={(p) => { setCreating(false); setSearchParams({}); if (p) nav('/projets/' + p.id); }}
          />
        </Modal>
      )}
    </>
  );
}

/** Nouveau projet à partir d'un modèle : tout est recopié et décalé à la date choisie. */
function FromTemplateModal({ templates, onClose }: { templates: Project[]; onClose: () => void }) {
  const nav = useNavigate();
  const [tplId, setTplId] = useState(templates[0]?.id || '');
  const tpl = templates.find((t) => t.id === tplId);
  const [name, setName] = useState('');
  const [start, setStart] = useState(() => { const d = new Date(); d.setDate(d.getDate() + 7); d.setHours(8, 0, 0, 0); return toLocalInput(d); });
  const [clientId, setClientId] = useState('');
  const clients = useLiveQuery(() => db.contacts.where('type').equals('client').sortBy('company'), []) || [];
  return (
    <Modal title="Nouveau projet à partir d'un modèle" onClose={onClose}>
      <form className="form" onSubmit={async (e) => {
        e.preventDefault();
        if (!tpl) return;
        const p = await copyProject(tpl.id, { name: name.trim() || tpl.name, status: 'brouillon', shift: shiftBetween(tpl.start, start) });
        const client = clients.find((c) => c.id === clientId);
        if (client) await save(db.projects, { ...p, clientId: client.id, vatRegime: client.vatRegime, discount: client.discounts?.total || p.discount });
        onClose();
        nav('/projets/' + p.id);
      }}>
        <Field label="Modèle" full>
          <select value={tplId} onChange={(e) => setTplId(e.target.value)}>
            {templates.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
        </Field>
        <Field label="Nom du projet" full><input value={name} placeholder={tpl?.name} onChange={(e) => setName(e.target.value)} /></Field>
        <Field label="Début"><input type="datetime-local" value={start} onChange={(e) => setStart(e.target.value)} /></Field>
        <Field label="Client">
          <select value={clientId} onChange={(e) => setClientId(e.target.value)}>
            <option value="">Celui du modèle</option>
            {clients.map((c) => <option key={c.id} value={c.id}>{c.company}</option>)}
          </select>
        </Field>
        <p className="muted field full" style={{ margin: 0 }}>Toutes les dates du modèle (créneaux, postes, véhicules) sont décalées pour commencer à cette date.</p>
        <div className="form-actions">
          <button type="button" className="secondary" onClick={onClose}>Annuler</button>
          <button type="submit" disabled={!tpl}>Créer le projet</button>
        </div>
      </form>
    </Modal>
  );
}
