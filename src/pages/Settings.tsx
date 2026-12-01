import { MoreSettings } from './SettingsMore';
import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Field, Modal, NumInput, PageHead, useSettings } from '../components/ui';
import { currentWorkspace, db, DEFAULT_PROJECT_TYPES, deleteWorkspace, listWorkspaces, setWsMeta, switchWorkspace, TABLES, wsMeta } from '../db';
import { setSyncUrlFor } from '../sync';
import { DEMO_WORKSPACE, seedDemo } from '../demo';
import type { InvoiceMoment, Settings } from '../types';
import { MOMENT_TRIGGERS, VAT_REGIME_LABELS } from '../types';
import { SyncPanel } from '../components/SyncPanel';
import { CodesPanel } from '../components/CodesPanel';
import { APP_PR, APP_PR_URL, APP_VERSION } from '../version';
import { createUser, useUser } from '../auth';
import { canManageUsers } from '../roles';
import { ROLE_LABELS, type Role } from '../types';
import { cleanLetter, depotLetter } from '../codegen';
import { settingsMoments } from '../invoicing';
import { DEFAULT_VAT_MENTIONS, qrSvg } from '../payment';
import { newTotpSecret, otpauthUri, verifyTotp } from '../totp';
import type { User } from '../types';
import { download, uid, money } from '../utils';
import { importRentman, mergeRentmanFiles, readRentmanFile, RENTMAN_LABELS, type ImportResult, type RentmanFile } from '../rentmanImport';
import { Icon } from '../components/Icon';
import { deleteBaseOnServer, inviteUser, knownAccount, knownBases, openBase, refreshAccount, serverOn } from '../serverAuth';
import { ServerAdmin } from '../components/ServerAdmin';

export default function SettingsPage() {
  const current = useSettings();
  const [s, setS] = useState<Settings>(current);
  const [loaded, setLoaded] = useState(false);
  const [msg, setMsg] = useState('');
  const [persisted, setPersisted] = useState<boolean | null>(null);
  const [newWs, setNewWs] = useState('');
  const [wsList, setWsList] = useState(listWorkspaces);
  const [socOpen, setSocOpen] = useState(false);
  const [socName, setSocName] = useState('');
  const [socUrl, setSocUrl] = useState('');

  useEffect(() => {
    db.settings.get('main').then((x) => { if (x) setS({ ...current, ...x, company: { ...current.company, ...x.company } }); setLoaded(true); });
    navigator.storage?.persisted?.().then(setPersisted).catch(() => setPersisted(null));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const setCo = (k: keyof Settings['company'], v: string) => setS({ ...s, company: { ...s.company, [k]: v } });

  const saveAll = async (e: React.FormEvent) => {
    e.preventDefault();
    const latest = await db.settings.get('main');
    await db.settings.put({ ...s, counters: latest?.counters || s.counters });
    setMsg('Paramètres enregistrés.');
    setTimeout(() => setMsg(''), 2500);
  };

  const backup = async () => {
    const data: Record<string, unknown[]> = {};
    for (const t of TABLES) data[t] = await db.table(t).toArray();
    // les fichiers joints (Blob) sont convertis en texte pour tenir dans le JSON
    data.files = await Promise.all((data.files as { blob: Blob }[]).map(async (f) => ({ ...f, blob: { dataUrl: await blobToDataUrl(f.blob), type: f.blob.type } })));
    download(`fabevent-${currentWorkspace()}-${new Date().toISOString().slice(0, 10)}.json`,
      JSON.stringify({ app: 'fabevent', version: 1, exportedAt: new Date().toISOString(), data }), 'application/json');
  };

  const restore = async (file: File) => {
    if (!confirm('Remplacer TOUTES les données de cette base par la sauvegarde ?')) return;
    try {
      const json = JSON.parse(await file.text());
      if (json.app !== 'fabevent') throw new Error('Fichier non reconnu');
      await db.transaction('rw', TABLES.map((t) => db.table(t)), async () => {
        for (const t of TABLES) {
          await db.table(t).clear();
          if (t === 'files' && json.data.files) {
            await db.files.bulkPut(json.data.files.map((f: { blob: { dataUrl?: string } }) => ({ ...f, blob: f.blob?.dataUrl ? dataUrlToBlob(f.blob.dataUrl) : new Blob() })));
          } else if (json.data[t]) await db.table(t).bulkPut(json.data[t]);
        }
      });
      alert('Sauvegarde restaurée.');
      location.reload();
    } catch (err) {
      alert('Échec de la restauration : ' + (err as Error).message);
    }
  };

  const moments = settingsMoments(s);

  if (!loaded) return <p>Chargement…</p>;

  return (
    <>
      <PageHead title="Paramètres" />
      {serverOn() && <SuperAdminCard />}
      <form className="card" onSubmit={saveAll}>
        <h2>Ma société (en-tête des documents)</h2>
        <div className="form">
          <Field label="Nom"><input value={s.company.name} onChange={(e) => setCo('name', e.target.value)} /></Field>
          <Field label="Email"><input value={s.company.email || ''} onChange={(e) => setCo('email', e.target.value)} /></Field>
          <Field label="Réponses aux mails envoyés par FabEvent (« Répondre à »)"><input type="email" value={s.company.replyTo || ''} onChange={(e) => setCo('replyTo', e.target.value)} placeholder={s.company.email || 'ex. nicolas@fabri.live'} aria-label="Adresse Répondre à" title="Les mails partent de l'adresse noreply du serveur ; quand le destinataire répond, sa réponse arrive à cette adresse (vide = email de la société)" /></Field>
          <Field label="Adresse (affichée sur les documents)" full><textarea value={s.company.address || ''} onChange={(e) => setCo('address', e.target.value)} /></Field>
          <Field label="Rue et numéro (Peppol)"><input value={s.company.street || ''} onChange={(e) => setCo('street', e.target.value)} /></Field>
          <Field label="Code postal"><input value={s.company.postalCode || ''} onChange={(e) => setCo('postalCode', e.target.value)} /></Field>
          <Field label="Ville"><input value={s.company.city || ''} onChange={(e) => setCo('city', e.target.value)} /></Field>
          <Field label="Pays (code)"><input value={s.company.country || ''} onChange={(e) => setCo('country', e.target.value)} placeholder="BE" /></Field>
          <Field label="Identifiant Peppol"><input value={s.company.peppolId || ''} onChange={(e) => setCo('peppolId', e.target.value)} placeholder="0208:0123456789 (BE) ou 0009:SIRET (FR)" /></Field>
          <Field label="Téléphone"><input value={s.company.phone || ''} onChange={(e) => setCo('phone', e.target.value)} /></Field>
          <Field label="N° d'entreprise / SIRET"><input value={s.company.siret || ''} onChange={(e) => setCo('siret', e.target.value)} /></Field>
          <Field label="N° TVA intracom."><input value={s.company.vatNumber || ''} onChange={(e) => setCo('vatNumber', e.target.value)} /></Field>
          <Field label="Forme juridique et RPM"><input value={s.company.rpm || ''} onChange={(e) => setCo('rpm', e.target.value)} placeholder="SRL · RPM Liège, division Liège" title="Obligatoire sur les factures d'une société belge (Code des sociétés) : forme juridique et registre des personnes morales avec le tribunal" /></Field>
          {(() => {
            // mentions obligatoires sur une facture belge (AR n° 1 TVA, art. 5 ; Code des sociétés, art. 2:20)
            const miss = [!s.company.name && 'nom', !(s.company.address || s.company.street) && 'adresse', !s.company.siret && "n° d'entreprise (BCE)", !s.company.vatNumber && 'n° de TVA', !s.company.rpm && 'forme juridique et RPM', !s.company.iban && 'IBAN'].filter(Boolean);
            return miss.length ? <p className="info warn-txt full" style={{ margin: 0, gridColumn: "1 / -1" }}>Mentions légales manquantes sur tes factures : {miss.join(', ')}.</p> : null;
          })()}
          <Field label="IBAN (factures)"><input value={s.company.iban || ''} onChange={(e) => setCo('iban', e.target.value)} /></Field>
          <Field label="BIC"><input value={s.company.bic || ''} onChange={(e) => setCo('bic', e.target.value)} /></Field>
          <Field label="Logo">
            <input type="file" accept="image/*" onChange={(e) => {
              const f = e.target.files?.[0];
              if (!f) return;
              const r = new FileReader();
              r.onload = () => setCo('logo', String(r.result));
              r.readAsDataURL(f);
            }} />
          </Field>
          {s.company.logo && <div className="field"><img src={s.company.logo} alt="Logo" style={{ maxHeight: 50, maxWidth: 160 }} /><button type="button" className="ghost small" onClick={() => setCo('logo', '')}>Retirer le logo</button></div>}
        </div>

        <h2 style={{ marginTop: 20 }}>Dépôts</h2>
        <p className="muted" style={{ marginTop: 0 }}>
          Les lieux où est rangé le matériel. Le premier est ton dépôt principal (chez toi) : son adresse sert au calcul des distances.
          La disponibilité compte tous les dépôts ensemble ; le dépôt sert à savoir où aller chercher chaque article
          (la liste de sortie prend d'abord ce qui est au dépôt principal, puis dans les autres dépôts, dans cet ordre).
        </p>
        {/* le dépôt principal est toujours affiché : son adresse sert au calcul des distances */}
        {(s.depots?.length ? s.depots : [{ id: 'main', name: 'Dépôt principal', letter: s.codeLetter || 'F', street: s.company.street, postalCode: s.company.postalCode, city: s.company.city, country: s.company.country }]).map((dp, i, all) => {
          const upd = (patch: Partial<typeof dp>) => setS({ ...s, depots: all.map((x, j) => (j === i ? { ...x, ...patch, id: x.id === 'main' ? uid() : x.id } : x)) });
          return (
            <div key={dp.id} className="depot-row">
              <input value={dp.name} onChange={(e) => upd({ name: e.target.value })} placeholder="Nom" />
              <input value={dp.letter || ''} maxLength={3} onChange={(e) => upd({ letter: cleanLetter(e.target.value) || undefined })} placeholder="Lettre" title="Lettre des codes du matériel de ce dépôt (F-S-0010)" aria-label={`Lettre du dépôt ${dp.name}`} style={{ width: 70 }} />
              <input value={dp.street || ''} onChange={(e) => upd({ street: e.target.value })} placeholder="Rue et numéro" />
              <input value={dp.postalCode || ''} onChange={(e) => upd({ postalCode: e.target.value })} placeholder="CP" />
              <input value={dp.city || ''} onChange={(e) => upd({ city: e.target.value })} placeholder="Ville" />
              <span className="muted" style={{ fontSize: 12, alignSelf: 'center' }}>{i === 0 ? 'principal' : ''}</span>
              <button type="button" className="ghost" disabled={i === 0} title={i === 0 ? 'Le dépôt principal ne peut pas être supprimé' : 'Supprimer'}
                onClick={() => confirm(`Supprimer le dépôt « ${dp.name} » ? Son matériel sera compté dans le dépôt principal.`) && setS({ ...s, depots: all.filter((_, j) => j !== i) })}><Icon name="x" /></button>
            </div>
          );
        })}
        <button type="button" className="secondary small" onClick={() => {
          const list = s.depots?.length ? s.depots : [{ id: uid(), name: 'Dépôt principal', letter: s.codeLetter || 'F', street: s.company.street, postalCode: s.company.postalCode, city: s.company.city, country: s.company.country }];
          const taken = list.map((d) => d.letter);
          const name = prompt('Nom du nouveau dépôt :', `Dépôt ${list.length + 1}`)?.trim();
          if (!name) return;
          let letter = '';
          while (!letter) {
            const a = prompt(`Lettre de « ${name} » dans les codes du matériel (ex. F-S-0010 pour le dépôt F) :`, cleanLetter(name).slice(0, 1));
            if (a === null) return;
            letter = cleanLetter(a);
            if (taken.includes(letter)) { alert(`La lettre ${letter} est déjà utilisée par un autre dépôt.`); letter = ''; }
          }
          setS({ ...s, depots: [...list, { id: uid(), name, letter }] });
        }}>+ Dépôt</button>
        {!(s.depots?.length) && (
          <label className="check-row" style={{ marginTop: 8 }}>Lettre des codes du matériel (F-S-0010)
            <input value={s.codeLetter ?? 'F'} maxLength={3} onChange={(e) => setS({ ...s, codeLetter: cleanLetter(e.target.value) || undefined })} style={{ width: 70 }} aria-label="Lettre du dépôt" />
          </label>
        )}

        <h2 style={{ marginTop: 20 }}>Propriétaires du matériel</h2>
        <p className="muted" style={{ marginTop: 0 }}>
          Le matériel que tu gères mais qui n'est pas à toi. Sur la fiche d'un article, indique combien sont à chaque propriétaire (ou, pour le matériel suivi par n° de série, le propriétaire de chaque unité).
          Ton matériel est toujours pris en premier ; celui d'un propriétaire est exclu de la valeur de ton parc, et il peut bloquer ses dates (Matériel › Propriétaires).
        </p>
        {(s.owners || []).map((o, i, all) => (
          <div key={o.id} className="toolbar" style={{ marginBottom: 6 }}>
            <input value={o.name} onChange={(e) => setS({ ...s, owners: all.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)) })} aria-label={`Nom du propriétaire ${i + 1}`} style={{ maxWidth: 280 }} />
            <button type="button" className="ghost" title="Supprimer" aria-label={`Supprimer le propriétaire ${o.name}`}
              onClick={() => confirm(`Retirer « ${o.name} » des propriétaires ? Son matériel sera compté comme le tien.`) && setS({ ...s, owners: all.filter((_, j) => j !== i) })}><Icon name="x" /></button>
          </div>
        ))}
        <button type="button" className="secondary small" onClick={() => {
          const name = prompt('Nom du propriétaire (personne ou société) :')?.trim();
          if (name) setS({ ...s, owners: [...(s.owners || []), { id: uid(), name }] });
        }}>+ Propriétaire</button>

        <h2 style={{ marginTop: 20 }}>Codes du matériel</h2>
        <CodesPanel letterOf={(id) => depotLetter(s, id)} />

        <h2 style={{ marginTop: 20 }}>Champs personnalisés</h2>
        <p className="muted" style={{ marginTop: 0 }}>Informations en plus sur les projets, contacts ou articles (ex. « Repas fourni », « Accès PMR »). Utilisables dans les documents : {'{{champ.nom_du_champ}}'}.</p>
        {(s.customFields || []).map((f, i, all) => {
          const upd = (patch: Partial<typeof f>) => setS({ ...s, customFields: all.map((x, j) => (j === i ? { ...x, ...patch } : x)) });
          return (
            <div key={f.id} style={{ display: 'flex', gap: 8, marginBottom: 6, maxWidth: 640, flexWrap: 'wrap' }}>
              <input value={f.label} onChange={(e) => upd({ label: e.target.value })} placeholder="Nom du champ" style={{ flex: 2, minWidth: 160 }} />
              <select value={f.entity} onChange={(e) => upd({ entity: e.target.value as typeof f.entity })} style={{ width: 'auto' }}>
                <option value="projet">Projets</option><option value="contact">Contacts</option><option value="materiel">Matériel</option>
              </select>
              <select value={f.type} onChange={(e) => upd({ type: e.target.value as typeof f.type })} style={{ width: 'auto' }}>
                <option value="texte">Texte</option><option value="oui_non">Oui / non</option><option value="nombre">Nombre</option><option value="date">Date</option><option value="liste">Liste déroulante</option>
              </select>
              {f.type === 'liste' && <input defaultValue={(f.choices || []).join(', ')} onBlur={(e) => upd({ choices: e.target.value.split(',').map((x) => x.trim()).filter(Boolean) })} placeholder="Valeurs séparées par des virgules" style={{ flex: 3, minWidth: 200 }} />}
              {f.entity === 'projet' && <label className="check-row" title="Colonne et filtre dans la liste des projets"><input type="checkbox" checked={!!f.inList} onChange={(e) => upd({ inList: e.target.checked })} /> En liste</label>}
              <button type="button" className="ghost" onClick={() => setS({ ...s, customFields: all.filter((_, j) => j !== i) })} aria-label="Retirer"><Icon name="x" /></button>
            </div>
          );
        })}
        <button type="button" className="secondary small" onClick={() => setS({ ...s, customFields: [...(s.customFields || []), { id: uid(), label: '', entity: 'projet', type: 'texte' }] })}>+ Champ</button>

        <h2 style={{ marginTop: 20 }}>Fonctions et tarifs clients</h2>
        <label className="check-row" style={{ marginBottom: 8 }}><input type="checkbox" checked={!!s.crewFinalByDefault} onChange={(e) => setS({ ...s, crewFinalByDefault: e.target.checked })} /> Nouveaux postes en planification finale (visibles des techniciens) par défaut</label>
        <p className="muted" style={{ marginTop: 0 }}>
          Le client paie la fonction (ex. Régisseur son 380 €/jour), quel que soit le technicien ou sous-traitant envoyé.
          Le coût, lui, dépend de la personne affectée (fiche dans Équipe) et ne joue que sur ta marge.
        </p>
        {(s.crewFunctions || []).map((f, i, all) => {
          const upd = (patch: Partial<typeof f>) => setS({ ...s, crewFunctions: all.map((x, j) => (j === i ? { ...x, ...patch } : x)) });
          return (
            <div key={i} style={{ display: 'flex', gap: 8, marginBottom: 6, alignItems: 'center', maxWidth: 640, flexWrap: 'wrap' }}>
              <input value={f.name} onChange={(e) => upd({ name: e.target.value })} placeholder="Fonction" style={{ flex: 2, minWidth: 160 }} />
              <label className="check-row">€/jour <NumInput step="any" value={f.dayRate} onChange={(n) => upd({ dayRate: n })} style={{ width: 90 }} /></label>
              <label className="check-row">€/heure <input type="number" step="any" value={f.hourRate ?? ''} onChange={(e) => upd({ hourRate: e.target.value === '' ? undefined : parseFloat(e.target.value) })} style={{ width: 90 }} /></label>
              <button type="button" className="ghost" onClick={() => setS({ ...s, crewFunctions: all.filter((_, j) => j !== i) })} aria-label="Retirer"><Icon name="x" /></button>
            </div>
          );
        })}
        <button type="button" className="secondary small" onClick={() => setS({ ...s, crewFunctions: [...(s.crewFunctions || []), { name: '', dayRate: 0 }] })}>+ Fonction</button>

        <h2 style={{ marginTop: 20 }}>Listes de postes</h2>
        <p className="muted" style={{ marginTop: 0 }}>Équipes types avec leur tarif client prévu (ex. « Équipe son conférence » : 1 régisseur son, 2 techniciens). Elles s'ajoutent d'un coup dans un projet
          (Équipe & transport → Postes à prévoir) et se créent avec « Enregistrer ces postes comme liste ».</p>
        {(s.crewPresets || []).length === 0 && <p className="muted">Aucune liste pour l'instant.</p>}
        {(s.crewPresets || []).map((pr, i, all) => (
          <div key={pr.id} className="preset-row">
            <input value={pr.name} onChange={(e) => setS({ ...s, crewPresets: all.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)) })} aria-label="Nom de la liste de postes" />
            <span className="muted">{pr.posts.map((x) => `${x.qty} × ${x.function} (${money(x.rate)}${x.rateUnit === 'heure' ? '/h' : '/j'})`).join(', ')}</span>
            <button type="button" className="ghost" aria-label={`Supprimer la liste ${pr.name}`} onClick={() => confirm(`Supprimer la liste « ${pr.name} » ?`) && setS({ ...s, crewPresets: all.filter((_, j) => j !== i) })}><Icon name="x" /></button>
          </div>
        ))}

        <h2 style={{ marginTop: 20 }}>Types de projet</h2>
        <p className="muted" style={{ marginTop: 0 }}>Chaque type a une couleur, reprise dans la liste des projets, et ses moments de facturation par défaut.</p>
        {(s.projectTypes?.length ? s.projectTypes : DEFAULT_PROJECT_TYPES).map((t, i, all) => (
          <div key={i} className="type-row" style={{ display: 'flex', gap: 8, marginBottom: 6, maxWidth: 680 }}>
            <input type="color" value={t.color} style={{ width: 48, padding: 2 }} onChange={(e) => setS({ ...s, projectTypes: all.map((x, j) => (j === i ? { ...x, color: e.target.value } : x)) })} />
            <input value={t.name} onChange={(e) => setS({ ...s, projectTypes: all.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)) })} />
            <select multiple title="Moments de facturation par défaut (Ctrl + clic pour en choisir plusieurs)" value={t.moments || []} style={{ minWidth: 200, height: 'auto' }} size={Math.min(3, moments.length)}
              onChange={(e) => setS({ ...s, projectTypes: all.map((x, j) => (j === i ? { ...x, moments: [...e.target.selectedOptions].map((o) => o.value).slice(0, 3) } : x)) })}>
              {moments.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
            </select>
            <button type="button" className="ghost" onClick={() => setS({ ...s, projectTypes: all.filter((_, j) => j !== i) })} aria-label="Retirer"><Icon name="x" /></button>
          </div>
        ))}
        <button type="button" className="secondary small" onClick={() => setS({ ...s, projectTypes: [...(s.projectTypes?.length ? s.projectTypes : DEFAULT_PROJECT_TYPES), { name: 'Nouveau type', color: '#64748b' }] })}>+ Type</button>

        <h2 style={{ marginTop: 20 }}>Moments de facturation</h2>
        <p className="muted" style={{ marginTop: 0 }}>
          Quand facturer et quelle part du projet (ex. 30 % à la confirmation, 70 % après la prestation). Un projet en utilise 3 au plus,
          choisis sur le projet, sinon sur le client, sinon sur le type de projet. Ils alimentent la liste « À facturer ».
        </p>
        {moments.map((m, i) => {
          const upd = (c: Partial<InvoiceMoment>) => setS({ ...s, invoiceMoments: moments.map((x, j) => (j === i ? { ...x, ...c } : x)) });
          return (
            <div key={m.id} style={{ display: 'flex', gap: 8, marginBottom: 6, maxWidth: 760, flexWrap: 'wrap', alignItems: 'center' }}>
              <input value={m.name} onChange={(e) => upd({ name: e.target.value })} placeholder="Nom (affiché sur la facture)" style={{ flex: 2, minWidth: 180 }} />
              <NumInput step="any" value={m.percent} onChange={(n) => upd({ percent: n })} style={{ width: 80 }} title="Part du total (%)" /> %
              <select value={m.trigger} onChange={(e) => upd({ trigger: e.target.value as InvoiceMoment['trigger'] })} style={{ width: 'auto' }}>
                {Object.entries(MOMENT_TRIGGERS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
              {m.trigger !== 'accord' && <><NumInput value={m.days || 0} onChange={(n) => upd({ days: n })} style={{ width: 70 }} title="Décalage en jours" /> j {m.trigger === 'avant' ? 'avant' : 'après'}</>}
              <button type="button" className="ghost" onClick={() => setS({ ...s, invoiceMoments: moments.filter((_, j) => j !== i) })} aria-label="Retirer"><Icon name="x" /></button>
            </div>
          );
        })}
        <button type="button" className="secondary small" onClick={() => setS({ ...s, invoiceMoments: [...moments, { id: uid(), name: 'Nouveau moment', percent: 50, trigger: 'avant', days: 7 }] })}>+ Moment</button>

        <h2 style={{ marginTop: 20 }}>Tarification</h2>
        <div className="form">
          <Field label="Taux de TVA (%)"><NumInput step="any" value={s.vatRate} onChange={(n) => setS({ ...s, vatRate: n })} /></Field>
          <Field label="Transport : prix au km par défaut (€ HT)"><NumInput step="any" value={s.pricePerKm ?? 1} onChange={(n) => setS({ ...s, pricePerKm: n })} /></Field>
          <Field label="Transport : allers-retours par défaut"><NumInput step="1" min={1} value={s.defaultTrips ?? 2} onChange={(n) => setS({ ...s, defaultTrips: n || 1 })} /></Field>
          <Field label=" "><label className="check-row"><input type="checkbox" checked={s.structuredComm !== false} onChange={(e) => setS({ ...s, structuredComm: e.target.checked })} /> Communication structurée belge (+++…+++) sur les factures</label></Field>
          <Field label="Heures sup. au-delà de (heures / jour)"><NumInput step="0.5" value={s.overtimeAfter ?? 10} onChange={(n) => setS({ ...s, overtimeAfter: n })} /></Field>
          <Field label="Majoration des heures sup. (%)"><NumInput value={s.overtimeRate ?? 50} onChange={(n) => setS({ ...s, overtimeRate: n })} /></Field>
          <Field label="Rappels : nouveau délai accordé (jours)"><NumInput value={s.reminderDays ?? 10} onChange={(n) => setS({ ...s, reminderDays: n })} /></Field>
          {(['autoliquidation', 'exonere', 'hors_ue'] as const).map((r) => (
            <Field key={r} label={`Mention légale — ${VAT_REGIME_LABELS[r]}`} full>
              <input value={s.vatMentions?.[r] ?? DEFAULT_VAT_MENTIONS[r]} onChange={(e) => setS({ ...s, vatMentions: { ...s.vatMentions, [r]: e.target.value } })} />
            </Field>
          ))}
          <Field label="Délai de paiement des factures (jours)"><NumInput value={s.paymentDays} onChange={(n) => setS({ ...s, paymentDays: n })} /></Field>
          <Field label="Validité des devis (jours)"><NumInput value={s.quoteValidityDays} onChange={(n) => setS({ ...s, quoteValidityDays: n })} /></Field>
          <Field label="Coefficients par durée (1 j, 2 j, 3 j…) séparés par des « ; »" full>
            <input value={s.factors.join(' ; ')} onChange={(e) => setS({ ...s, factors: e.target.value.split(';').map((x) => parseFloat(x.replace(',', '.'))).filter((x) => !isNaN(x)) })} />
          </Field>
          <Field label="Au-delà : + par jour supplémentaire"><NumInput step="any" value={s.factorExtraPerDay} onChange={(n) => setS({ ...s, factorExtraPerDay: n })} /></Field>
          <Field label="Assurance du matériel par défaut (% de la location, 0 = aucune)"><NumInput step="any" value={s.insurancePct ?? 0} onChange={(n) => setS({ ...s, insurancePct: n })} /></Field>
          <Field label="Conditions générales (imprimées après les devis)" full><textarea style={{ minHeight: 120 }} value={s.terms || ''} onChange={(e) => setS({ ...s, terms: e.target.value || undefined })} placeholder="Annulation, casse, retards, assurance…" /></Field>
          <Field label=" " full><label className="check-row"><input type="checkbox" checked={!!s.termsOnInvoices} onChange={(e) => setS({ ...s, termsOnInvoices: e.target.checked })} /> Imprimer aussi les conditions générales sur les factures</label></Field>
          <Field label="Pied de page des documents" full><textarea value={s.footer} onChange={(e) => setS({ ...s, footer: e.target.value })} /></Field>
          <Field label="Adresse web de l'application (pour les liens d'agenda)" full>
            <input value={s.appUrl} placeholder={location.origin + location.pathname} onChange={(e) => setS({ ...s, appUrl: e.target.value })} />
          </Field>
        </div>
        <MoreSettings s={s} setS={setS} />
        <div className="form-actions" style={{ display: 'flex', marginTop: 12 }}>
          {msg && <span className="avail ok" style={{ alignSelf: 'center' }}>{msg}</span>}
          <button type="submit">Enregistrer</button>
        </div>
      </form>

      <SyncPanel />
      <div className="card">
        <h2>Données & hors ligne</h2>
        <p className="muted">
          Les données sont enregistrées dans ce navigateur et fonctionnent sans connexion ; avec la synchronisation, elles sont aussi
          sur le serveur. Une sauvegarde de temps en temps reste une bonne idée.
        </p>
        <p>
          Stockage protégé contre l'effacement automatique : <strong>{persisted === null ? 'inconnu' : persisted ? 'oui' : 'non'}</strong>{' '}
          {!persisted && <button className="secondary small" onClick={async () => setPersisted(!!(await navigator.storage?.persist?.()))}>Activer</button>}
        </p>
        <div className="toolbar">
          <button onClick={backup}>Télécharger une sauvegarde (.json)</button>
          <label className="btn secondary" style={{ background: 'var(--soft)', color: 'var(--text)', border: '1px solid var(--border)' }}>
            Restaurer une sauvegarde
            <input type="file" accept="application/json,.json" hidden onChange={(e) => e.target.files?.[0] && restore(e.target.files[0])} />
          </label>
        </div>
      </div>

      <RentmanImportCard />

      <div className="card">
        <h2>Base de démonstration</h2>
        <p className="muted">
          Une base séparée remplie de clients, de matériel, d'une équipe et de projets fictifs (dates calculées à partir d'aujourd'hui)
          pour tester toutes les fonctions sans toucher à tes vraies données.
        </p>
        <div className="toolbar">
          {currentWorkspace() === DEMO_WORKSPACE ? (
            <>
              <button onClick={async () => {
                if (!confirm('Effacer la base de démo et recréer les données fictives ?')) return;
                await seedDemo(); location.hash = '#/'; location.reload();
              }}>Réinitialiser les données de démo</button>
              <button className="secondary" onClick={() => switchWorkspace('principal')}>Revenir à ma base principale</button>
            </>
          ) : (
            <button onClick={() => switchWorkspace(DEMO_WORKSPACE)}>Ouvrir la base de démo</button>
          )}
        </div>
      </div>

      {serverOn() ? <ServerBasesCard /> : <div className="card">
        <h2>Bases de données</h2>
        <p className="muted">Une base séparée par activité, par collègue ou par société. Base active : <strong>{currentWorkspace()}</strong>{wsMeta(currentWorkspace()).society && <> — <span className="avail ok">société isolée (aucun lien avec les autres bases)</span></>}</p>
        <ul className="ws-list">
          {wsList.map((w) => {
            const m = wsMeta(w);
            return (
            <li key={w}>
              <button className={w === currentWorkspace() ? '' : 'secondary'} disabled={w === currentWorkspace()} onClick={() => switchWorkspace(w)}>{m.label || w}</button>
              {m.society && <span className="avail ok">société isolée</span>}
              {w === currentWorkspace() && <span className="muted">ouverte</span>}
              {w !== 'principal' && (
                <button className="danger ws-del" aria-label={`Supprimer la base ${w}`} onClick={async () => {
                  const typed = prompt(`Supprimer définitivement la base « ${w} » et toutes ses données sur cet appareil ?\nFais d'abord une sauvegarde si besoin. Tape le nom de la base pour confirmer :`);
                  if (typed === null) return;
                  if (typed.trim() !== w) { alert('Nom incorrect : rien n\'a été supprimé.'); return; }
                  await deleteWorkspace(w);
                  setWsList(listWorkspaces());
                }}>Supprimer</button>
              )}
            </li>
            );
          })}
        </ul>
        <p className="muted">La suppression efface la base de cet appareil seulement. La base principale ne peut pas être supprimée.</p>
        <div className="toolbar">
          <input placeholder="Nom de la nouvelle base" value={newWs} onChange={(e) => setNewWs(e.target.value)} aria-label="Nom de la nouvelle base" />
          <button className="secondary" disabled={!newWs.trim()} onClick={() => switchWorkspace(newWs.trim().toLowerCase().replace(/[^a-z0-9-]+/g, '-'))}>Créer et ouvrir</button>
          <button className="secondary" onClick={() => { setSocName(''); setSocUrl(''); setSocOpen(true); }}>Nouvelle base pour une autre société…</button>
        </div>
      </div>}
      {socOpen && (
        <Modal title="Nouvelle base pour une autre société" onClose={() => setSocOpen(false)}>
          <p className="muted">
            La base créée est <strong>100 % isolée</strong> : ses données (IndexedDB séparée sur chaque appareil), ses comptes
            utilisateurs et son espace de synchronisation côté serveur (préfixé du nom de la base) n’ont <strong>aucun lien</strong> avec
            les autres bases. Tu peux en plus lui donner sa propre adresse de synchro (autre serveur).
          </p>
          <Field label="Nom de la société" full>
            <input autoFocus value={socName} onChange={(e) => setSocName(e.target.value)} aria-label="Nom de la société" placeholder="Ex. : Beta SPRL" />
          </Field>
          <Field label="Adresse de synchro propre à cette base (optionnel)" full>
            <input value={socUrl} onChange={(e) => setSocUrl(e.target.value)} aria-label="Adresse de synchro de la nouvelle base" placeholder="https://…/api/sync.php — vide = api/sync.php à côté de l’app" />
          </Field>
          <div className="form-actions">
            <button type="button" disabled={!socName.trim()} onClick={() => {
              const slug = socName.trim().toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '');
              if (!slug) return;
              if (listWorkspaces().includes(slug)) { alert('Une base porte déjà ce nom.'); return; }
              setWsMeta(slug, { label: socName.trim(), society: true });
              if (socUrl.trim()) setSyncUrlFor(slug, socUrl.trim());
              setSocOpen(false);
              switchWorkspace(slug);
            }}>Créer et ouvrir</button>
            <button type="button" className="secondary" onClick={() => setSocOpen(false)}>Annuler</button>
          </div>
        </Modal>
      )}
      <UsersCard />
      <div className="card">
        <h2>Version</h2>
        <p style={{ margin: '0 0 6px' }}>FabEvent <strong>v{APP_VERSION}</strong> — pull request <a href={APP_PR_URL} target="_blank" rel="noreferrer">#{APP_PR}</a></p>
        <p className="muted" style={{ margin: 0, fontSize: 12 }}>Le numéro de version est le numéro de la PR GitHub fusionnée : chaque merge publie une nouvelle version. Après une mise à jour, recharge la page (éventuellement deux fois) pour vider le cache du service worker.</p>
      </div>
    </>
  );
}

/** Gestion des comptes utilisateurs (admin seulement) : rôles admin / entrepôt / sous-traitant. */
function UsersCard() {
  const me = useUser();
  const users = useLiveQuery(() => db.users.toArray(), []) || [];
  const s = useSettings();
  const people = useLiveQuery(() => db.people.toArray().then((ps) => ps.filter((p) => !p.pending)), []) || [];
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [pass, setPass] = useState('');
  const [role, setRole] = useState<Role>('warehouse');
  const [personId, setPersonId] = useState('');
  const [msg, setMsg] = useState('');
  const [mfa, setMfa] = useState<{ user: User; secret: string; code: string; err: string } | null>(null);
  if (!canManageUsers(me)) return null;
  const pMap = new Map(people.map((p) => [p.id, p]));
  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    setMsg('');
    try {
      // avec le serveur : l'utilisateur est ajouté par son email ; il reçoit une invitation (son mot de passe est celui de son compte)
      const srv = serverOn();
      await createUser(name, email, srv ? '' : pass, role, role === 'subcontractor' ? personId || undefined : undefined);
      setName(''); setEmail(''); setPass(''); setPersonId('');
      if (srv) {
        const { schedule } = await import('../sync');
        schedule(0);
        // l'invitation part quand l'utilisateur est arrivé sur le serveur (synchronisation)
        setTimeout(() => { void inviteUser(email.trim().toLowerCase()).then(() => setMsg(`Ajouté : une invitation a été envoyée à ${email.trim()}.`)).catch((e3) => setMsg(`Ajouté. Invitation non envoyée (${(e3 as Error).message}) : utilise « Inviter » plus tard.`)); }, 4000);
        setMsg('Ajouté : envoi de l\'invitation…');
      } else setMsg('Compte créé.');
    } catch (e2) { setMsg((e2 as Error).message); }
  };
  return (
    <div className="card">
      <h2>Utilisateurs de cette base</h2>
      <p className="muted" style={{ marginTop: 0 }}>
        <strong>Administrateur</strong> : tout. <strong>Entrepôt</strong> : inventaire, liste du matériel, ajout/modification d'équipements
        <em> sans les prix</em>, préparation des sorties et retours. <strong>Sous-traitant</strong> : lié à une personne de l'équipe,
        il ne voit que son planning, le matériel et les horaires de ses jobs (lecture seule). Les comptes sont synchronisés avec la base.
      </p>
      {users.length === 0 && <p className="muted">Aucun compte : la base est ouverte. Crée au moins un administrateur pour la verrouiller.</p>}
      {users.length > 0 && (
        <table className="list"><tbody>
          {users.map((u) => (
            <tr key={u.id}>
              <td><strong>{u.name}</strong>{u.id === me?.id && <span className="muted"> (toi)</span>}<div className="muted">{u.email}</div></td>
              <td>{ROLE_LABELS[u.role].split(' (')[0]}{u.role === 'subcontractor' && u.personId && <div className="muted">{pMap.get(u.personId)?.name}</div>}{!u.active && <span className="badge st-annule" style={{ marginLeft: 6 }}>désactivé</span>}
                {(s.customRoles || []).length > 0 && u.role !== 'admin' && (
                  <div><select value={u.customRoleId || ''} aria-label={`Rôle personnalisé de ${u.name}`} style={{ width: 'auto', fontSize: 12 }}
                    onChange={(e) => db.users.update(u.id, { customRoleId: e.target.value || undefined, updatedAt: new Date().toISOString() })}>
                    <option value="">Rôle standard</option>
                    {s.customRoles!.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
                  </select></div>
                )}</td>
              <td style={{ whiteSpace: 'nowrap' }}>
                {/* avec le serveur, le MFA appartient au compte : chacun le règle pour lui-même */}
                {(!serverOn() || u.id === me?.id) && <><button className="secondary small" onClick={() => setMfa({ user: u, secret: u.totpSecret || '', code: '', err: '' })} title="Double authentification (TOTP)">{u.totpOn ? 'MFA…' : 'Activer MFA'}</button>{' '}</>}
                {u.id !== me?.id && (
                  <>
                    <button className="secondary small" onClick={() => db.users.update(u.id, { active: !u.active, updatedAt: new Date().toISOString() })}>{u.active ? 'Désactiver' : 'Réactiver'}</button>{' '}
                    {serverOn() && <button className="secondary small" title="Renvoie l'invitation (lien pour créer son mot de passe s'il n'a pas encore de compte)" onClick={() => inviteUser(u.email).then(() => setMsg(`Invitation envoyée à ${u.email}.`)).catch((e3) => setMsg((e3 as Error).message))}>Inviter</button>}{' '}
                    {!serverOn() && <button className="secondary small" onClick={async () => { const p = prompt(`Nouveau mot de passe pour ${u.name} (min. 6 caractères) :`); if (p && p.length >= 6) { const salt = (await import('../auth')).newSalt(); await db.users.update(u.id, { salt, passHash: await (await import('../auth')).hashPass(p, salt), updatedAt: new Date().toISOString() }); setMsg('Mot de passe changé.'); } }}>Mot de passe…</button>}{' '}
                    <button className="ghost small" onClick={() => confirm(`Supprimer le compte de ${u.name} ?`) && db.users.delete(u.id)}>Supprimer</button>
                  </>
                )}
              </td>
            </tr>
          ))}
        </tbody></table>
      )}
      <form className="form" style={{ marginTop: 10 }} onSubmit={add}>
        <div className="field full"><span>Nouvel utilisateur</span>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <input placeholder="Nom" value={name} onChange={(e) => setName(e.target.value)} aria-label="Nom du nouvel utilisateur" />
            <input placeholder="Email" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} aria-label="Email du nouvel utilisateur" />
            {!serverOn() && <input placeholder="Mot de passe (min. 6)" type="password" required minLength={6} value={pass} onChange={(e) => setPass(e.target.value)} aria-label="Mot de passe du nouvel utilisateur" />}
            <select value={role} onChange={(e) => setRole(e.target.value as Role)} aria-label="Rôle du nouvel utilisateur">
              {(Object.keys(ROLE_LABELS) as Role[]).map((r) => <option key={r} value={r}>{ROLE_LABELS[r]}</option>)}
            </select>
            {role === 'subcontractor' && (
              <select value={personId} onChange={(e) => setPersonId(e.target.value)} aria-label="Personne liée (sous-traitant)">
                <option value="">— lier à une personne de l'équipe —</option>
                {people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            )}
            <button className="small" type="submit">+ Ajouter</button>
          </div>
        </div>
        {msg && <p className="avail ok field full" style={{ margin: 0 }}>{msg}</p>}
      </form>
      {mfa && (
        <Modal title={`MFA (double authentification) — ${mfa.user.name}`} onClose={() => setMfa(null)}>
          {mfa.user.totpOn && !mfa.secret ? (
            <div className="form">
              <p className="muted">MFA active : à chaque connexion, un code à 6 chiffres est demandé après le mot de passe.</p>
              <div className="form-actions">
                <button type="button" className="secondary" onClick={async () => {
                  if (!confirm(`Réinitialiser le MFA de ${mfa.user.name} ? L'ancien code ne fonctionnera plus.`)) return;
                  const secret = newTotpSecret();
                  await db.users.update(mfa.user.id, { totpSecret: secret, updatedAt: new Date().toISOString() });
                  setMfa({ ...mfa, secret });
                }}>Réinitialiser</button>
                <button type="button" className="danger" onClick={async () => {
                  if (!confirm(`Désactiver le MFA de ${mfa.user.name} ?`)) return;
                  await db.users.update(mfa.user.id, { totpSecret: undefined, totpOn: undefined, updatedAt: new Date().toISOString() });
                  setMfa(null);
                }}>Désactiver</button>
                <button type="button" className="secondary" onClick={() => setMfa(null)}>Fermer</button>
              </div>
            </div>
          ) : (
            <form className="form" onSubmit={async (e) => {
              e.preventDefault();
              const err = await (async () => {
                if (!mfa.secret) return 'Génère d’abord un secret.';
                if (!(await verifyTotp(mfa.secret, mfa.code))) return 'Code incorrect.';
                await db.users.update(mfa.user.id, { totpSecret: mfa.secret, totpOn: true, updatedAt: new Date().toISOString() });
                return '';
              })();
              if (err) setMfa({ ...mfa, err });
              else setMfa(null);
            }}>
              <p className="muted">Scanne ce QR code avec ton application d’authentification (Google Authenticator, Microsoft Authenticator, Authy…), puis entre le code affiché pour activer.</p>
              {!mfa.secret && <button type="button" className="secondary" onClick={() => setMfa({ ...mfa, secret: newTotpSecret() })}>Générer un secret</button>}
              {mfa.secret && (
                <>
                  <div style={{ display: 'flex', justifyContent: 'center', margin: '8px 0' }} dangerouslySetInnerHTML={{ __html: qrSvg(otpauthUri('FabEvent', mfa.user.email, mfa.secret), 150) }} />
                  <p className="muted" style={{ textAlign: 'center' }}>Secret manuel : <code className="mfa-secret">{mfa.secret}</code></p>
                  <Field label="Code à 6 chiffres" full><input inputMode="numeric" pattern="[0-9]{6}" maxLength={6} required value={mfa.code} onChange={(e) => setMfa({ ...mfa, code: e.target.value, err: '' })} aria-label="Code de confirmation MFA" /></Field>
                </>
              )}
              {mfa.err && <p className="avail ko field full" style={{ margin: 0 }}>{mfa.err}</p>}
              <div className="form-actions">
                <button type="button" className="secondary" onClick={() => setMfa(null)}>Annuler</button>
                {mfa.secret && <button type="submit">Activer le MFA</button>}
              </div>
            </form>
          )}
        </Modal>
      )}
    </div>
  );
}

function blobToDataUrl(b: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(b);
  });
}

function dataUrlToBlob(url: string): Blob {
  const [head, data] = url.split(',');
  const type = head.match(/data:([^;]+)/)?.[1] || 'application/octet-stream';
  const bin = atob(data || '');
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type });
}

/** Importer depuis Rentman : fichier produit par l'export (GitHub « Export Rentman pour FabEvent » ou tools/rentman-import). */
function RentmanImportCard() {
  const [file, setFile] = useState<RentmanFile | null>(null);
  const [err, setErr] = useState('');
  const [update, setUpdate] = useState(false);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<ImportResult[] | null>(null);
  const counts = file ? Object.entries(file.data).flatMap(([k, v]): [string, number][] => {
    const list = (v || []) as { photoOf?: string; projectTypes?: unknown[]; depots?: unknown[] }[];
    if (k === 'files') return [['files', list.filter((f) => !f.photoOf).length], ['photos', list.filter((f) => f.photoOf).length]];
    if (k === 'settings') return [[k, list.reduce((n, x) => n + (x.projectTypes?.length || 0) + (x.depots?.length || 0), 0)]];
    return [[k, list.length]];
  }).filter(([, n]) => n) : [];
  const missingParts = file?.parts && !file.data.files?.length ? file.parts : 0;
  return (
    <div className="card rentman-import">
      <h2>Importer depuis Rentman</h2>
      <p className="muted" style={{ marginTop: 0 }}>
        Ajoute à cette base ({currentWorkspace()}) tout ton Rentman : clients, lieux et fournisseurs (avec leurs contacts), catégories, matériel (kits, accessoires,
        unités numérotées, photos), équipe et indisponibilités, véhicules, projets au complet (sous-projets, groupes, lignes de matériel, postes, véhicules,
        coûts, sous-locations, remises), réparations, rendez-vous, devis et factures, fichiers, types de projet et dépôts. Rien n'est effacé. Les fichiers viennent
        de l'export Rentman (GitHub → Actions → « Export Rentman pour FabEvent ») : choisis-les tous ensemble (le fichier principal et les « -fichiers-N »).
      </p>
      <label className="btn secondary" style={{ background: 'var(--soft)', color: 'var(--text)', border: '1px solid var(--border)' }}>
        Choisir les fichiers d'export (.json)
        <input type="file" accept="application/json,.json" multiple hidden aria-label="Fichier d'export Rentman" onChange={async (e) => {
          const fs = [...(e.target.files || [])]; e.target.value = '';
          if (!fs.length) return;
          setErr(''); setDone(null);
          try {
            const list: RentmanFile[] = [];
            for (const f of fs) list.push(readRentmanFile(await f.text()));
            setFile(mergeRentmanFiles(list));
          } catch (x) { setFile(null); setErr((x as Error).message); }
        }} />
      </label>
      {err && <p className="avail ko">{err}</p>}
      {file && !done && (
        <div className="rentman-preview">
          <p style={{ marginBottom: 4 }}>Export du {new Date(file.exportedAt).toLocaleString('fr-FR')} :</p>
          <ul>{counts.map(([k, n]) => <li key={k}>{n} {RENTMAN_LABELS[k as keyof typeof RENTMAN_LABELS] || k}</li>)}</ul>
          {!!missingParts && <p className="avail ko">Les {missingParts} paquet(s) de fichiers (« -fichiers-1.json »…) n'ont pas été choisis : les documents et photos ne seront pas importés. Tu pourras les importer ensuite.</p>}
          {!!file.report?.skipped?.length && <p className="muted">Non accessible avec la clé utilisée : {file.report.skipped.join(', ')}.</p>}
          {!!file.report?.warnings?.length && <details><summary className="muted">{file.report.warnings.length} remarque(s)</summary><ul className="muted">{file.report.warnings.map((w) => <li key={w}>{w}</li>)}</ul></details>}
          <label className="check-row"><input type="checkbox" checked={update} onChange={(e) => setUpdate(e.target.checked)} /> Mettre à jour les fiches déjà importées (sinon elles sont gardées : seuls leurs champs vides ou à 0, comme une quantité, sont remplis)</label>
          <div className="form-actions" style={{ justifyContent: 'flex-start' }}>
            <button type="button" disabled={busy} onClick={async () => {
              if (!confirm(`Importer ces données Rentman dans la base « ${currentWorkspace()} » ?`)) return;
              setBusy(true);
              try { setDone(await importRentman(file, { update })); } catch (x) { setErr((x as Error).message); } finally { setBusy(false); }
            }}>{busy ? 'Import en cours…' : 'Importer'}</button>
            <button type="button" className="secondary" onClick={() => setFile(null)}>Annuler</button>
          </div>
        </div>
      )}
      {done && (
        <div className="info">
          <strong>Import terminé.</strong>
          <ul style={{ margin: '4px 0 0' }}>{done.map((r) => <li key={r.table}>{RENTMAN_LABELS[r.table]} : {r.added} ajouté(s){r.updated ? `, ${r.updated} mis à jour` : ''}{r.kept ? `, ${r.kept} déjà là (gardé(s)${r.filled ? `, dont ${r.filled} complété(s) là où c'était vide` : ''})` : ''}</li>)}</ul>
        </div>
      )}
    </div>
  );
}

/**
 * Comptes v2 (serveur FabEvent) : les bases ne sont plus créées sur l'appareil mais attribuées à des comptes.
 * Tes bases (celles de ton email) ; l'administrateur du serveur crée les bases et les attribue ;
 * l'administrateur d'une base peut la supprimer du serveur.
 */
/** Super admin : visible seulement pour l'administrateur du serveur (une seule personne) */
function SuperAdminCard() {
  const [acc, setAcc] = useState(() => knownAccount());
  useEffect(() => { void refreshAccount().then((r) => setAcc(r.account)); }, []);
  if (!acc?.superAdmin) return null;
  return (
    <div className="card super-admin" id="super-admin">
      <h2><Icon name="users" />Super admin</h2>
      <ServerAdmin me={acc.email} />
    </div>
  );
}

function ServerBasesCard() {
  const me = useUser();
  const [acc, setAcc] = useState(() => ({ account: knownAccount(), bases: knownBases() }));
  const [err, setErr] = useState('');
  useEffect(() => { void refreshAccount().then(setAcc); }, []);
  const ws = currentWorkspace();
  return (
    <div className="card">
      <h2>Bases de ton compte</h2>
      <p className="muted" style={{ marginTop: 0 }}>
        Ton compte ({acc.account?.email || me?.email}) donne accès à toutes les bases où ton email a été ajouté : elles apparaissent d'elles-mêmes, sans se reconnecter.
        Chaque base a ses propres utilisateurs (Paramètres › Utilisateurs de cette base, par email).
      </p>
      <ul className="ws-list">
        {acc.bases.map((b) => (
          <li key={b.ws}>
            <button className={b.ws === ws ? '' : 'secondary'} disabled={b.ws === ws} onClick={() => openBase(b)}>{b.name}</button>
            <span className="muted">{ROLE_LABELS[b.role]?.split(' (')[0]}{b.ws === ws ? ' · ouverte' : ''}</span>
          </li>
        ))}
      </ul>
      {me?.role === 'admin' && ws !== 'principal' && !acc.account?.superAdmin && (
        <button className="danger small" onClick={async () => {
          const typed = prompt(`Supprimer DÉFINITIVEMENT la base « ${ws} » du serveur, avec toutes ses données et ses utilisateurs ?\nFais d'abord une sauvegarde. Tape l'identifiant de la base (${ws}) pour confirmer :`);
          if (typed === null) return;
          if (typed.trim() !== ws) { setErr('Identifiant incorrect : rien n\'a été supprimé.'); return; }
          try { await deleteBaseOnServer(ws, typed.trim()); } catch (e) { setErr((e as Error).message); }
        }}><Icon name="trash" />Supprimer cette base du serveur</button>
      )}
      {err && <p className="avail ko">{err}</p>}
    </div>
  );
}
