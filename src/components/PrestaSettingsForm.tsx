import { useState } from 'react';
import type { PrestaSettings, Settings } from '../types';
import PushToggle from './PushToggle';
import { ChoiceChips, OptNum, PrestaRulesEditor } from './PrestaRulesEditor';
import { Field } from './ui';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db';
import { uid } from '../utils';
import { Icon } from './Icon';
import type { CompanyAgenda } from '../types';

/** Paramètres › Mes prestations (dans le formulaire des paramètres : enregistré par son bouton « Enregistrer »). */
export function PrestaSettingsForm({ s, setS }: { s: Settings; setS: (s: Settings) => void }) {
  const p = s.presta || {};
  const [showUrl, setShowUrl] = useState(false);
  const set = <K extends keyof PrestaSettings>(k: K, v: PrestaSettings[K]) => {
    const n: PrestaSettings = { ...p, [k]: v };
    if (v === undefined) delete n[k];
    setS({ ...s, presta: n });
  };
  return (
    <>
      <h2>Mes prestations (technicien freelance)</h2>
      <p className="muted" style={{ marginTop: 0 }}>
        Quand je travaille comme technicien pour d'autres sociétés : point de départ des trajets, règles générales
        (tarif, arrondi, trajet, repas, facturation) et rappels « presta à compléter ». Un client qui fonctionne autrement
        se règle dans sa fiche (Mes prestations) : seul ce qui y est rempli remplace les règles générales.
      </p>
      <div className="form">
        <Field label="Adresse de mon domicile (départ des trajets)" full>
          <input value={p.homeAddress || ''} onChange={(e) => set('homeAddress', e.target.value || undefined)} placeholder="Rue, n°, code postal, ville" autoComplete="street-address" />
        </Field>
        <div className="field full"><h3 style={{ margin: '8px 0 0' }}>Règles générales (tous les clients)</h3></div>
        <Field label="Prix au km (€ HT)"><OptNum value={p.perKm} onChange={(n) => set('perKm', n)} placeholder="ex. 0,42" /></Field>
        <div className="field full">
          <PrestaRulesEditor general value={p.defaultRules} onChange={(v) => set('defaultRules', v)} />
        </div>
        <div className="field full"><h3 style={{ margin: '8px 0 0' }}>Rappels et agenda</h3></div>
        <Field label="E-mail pour les rappels">
          <input type="email" value={p.reminderEmail || ''} onChange={(e) => set('reminderEmail', e.target.value || undefined)} placeholder={s.company.email || 'moi@exemple.be'} />
        </Field>
        <Field label="Adresse iCal de mon agenda (Outlook, Google ou iCloud)" full>
          <div style={{ display: 'flex', gap: 6 }}>
            <input type={showUrl ? 'text' : 'password'} autoComplete="off" spellCheck={false} value={p.agendaUrl || ''}
              onChange={(e) => set('agendaUrl', e.target.value.trim() || undefined)} placeholder="https://calendar.google.com/calendar/ical/…/private-…/basic.ics" />
            <button type="button" className="secondary" onClick={() => setShowUrl(!showUrl)}>{showUrl ? 'Masquer' : 'Afficher'}</button>
          </div>
          <span className="muted" style={{ fontWeight: 400 }}>
            Outlook (outlook.com ou Outlook sur le web) : ⚙ Paramètres → Calendrier → Calendriers partagés → « Publier un calendrier » →
            choisis l'agenda et « Peut afficher les titres et les emplacements » → Publier → copie le lien ICS.
            Google Agenda (sur ordinateur) : ⚙ Paramètres → ton agenda → « Intégrer l'agenda » → « Adresse secrète au format iCal ».
            Garde ce lien pour toi : il donne accès à ton agenda.
            {p.agendaSyncedAt ? ` Dernière lecture : ${new Date(p.agendaSyncedAt).toLocaleString('fr-BE')}.` : ''}
          </span>
        </Field>
        <Field label="Événements de l'agenda" full>
          <ChoiceChips label="Événements de l'agenda" value={p.agendaMode || 'jobs'}
            options={{ jobs: 'Tout est un job, je supprime le reste', trier: 'Je trie chaque événement' }}
            onChange={(k) => set('agendaMode', k === 'jobs' ? undefined : k)} />
          <span className="muted" style={{ fontWeight: 400 }}>
            Le client est reconnu tout seul quand le titre ou le lieu contient son nom, un de ses « mots dans l'agenda »
            (fiche du client → Mes prestations), ou le même lieu / le même titre qu'un job déjà relié à ce client.
          </span>
        </Field>
        <div className="field full">
          <CompanyAgendas list={p.companyAgendas || []} onChange={(l) => set('companyAgendas', l.length ? l : undefined)} />
        </div>
        <div className="field full">
          <span>Notifications sur ce téléphone</span>
          <PushToggle />
        </div>
      </div>
    </>
  );
}

/**
 * Agendas automatiques des sociétés (outil de planning de la boîte) : intitulé exact du job et horaires par jour.
 * Fusionnés avec mon agenda à chaque lecture, sans doublon (src/agendaSync.ts planAgendaSync).
 */
function CompanyAgendas({ list, onChange }: { list: CompanyAgenda[]; onChange: (l: CompanyAgenda[]) => void }) {
  const contacts = useLiveQuery(() => db.contacts.toArray(), []) || [];
  const clients = contacts.filter((c) => c.type !== 'lieu' && c.company).sort((a, b) => a.company!.localeCompare(b.company!, 'fr'));
  const [shown, setShown] = useState<string | null>(null);
  const upd = (id: string, patch: Partial<CompanyAgenda>) => onChange(list.map((x) => (x.id === id ? { ...x, ...patch } : x)));
  return (
    <div className="co-agendas">
      <h3 style={{ margin: '8px 0 4px' }}>Agendas des sociétés</h3>
      <p className="muted" style={{ margin: '0 0 8px', fontSize: 13 }}>
        Le lien iCal (https://… ou webcal://…) que te donne l'outil de planning d'une boîte : FabEvent y prend
        l'intitulé du job et les horaires prévus de chaque jour, regroupe montage, presta et démontage en une seule
        presta, et le fusionne avec le même job de ton agenda (jamais de doublon). Les indisponibilités sont ignorées.
      </p>
      {list.map((a) => (
        <div key={a.id} className="co-agenda">
          <select value={a.contactId} onChange={(e) => upd(a.id, { contactId: e.target.value })} aria-label="Société">
            <option value="">— Société —</option>
            {clients.map((c) => <option key={c.id} value={c.id}>{c.company}</option>)}
          </select>
          <div className="co-agenda-url">
            <input type={shown === a.id ? 'text' : 'password'} autoComplete="off" spellCheck={false} value={a.url}
              onChange={(e) => upd(a.id, { url: e.target.value.trim() })} placeholder="https://…/calendar.ics" aria-label="Adresse iCal de l'agenda de la société" />
            <button type="button" className="secondary" onClick={() => setShown(shown === a.id ? null : a.id)}>{shown === a.id ? 'Masquer' : 'Afficher'}</button>
            <button type="button" className="ghost" onClick={() => onChange(list.filter((x) => x.id !== a.id))} aria-label="Retirer cet agenda"><Icon name="trash" /></button>
          </div>
        </div>
      ))}
      <button type="button" className="secondary small" onClick={() => onChange([...list, { id: uid(), contactId: '', url: '' }])}><Icon name="plus" />Agenda d'une société</button>
    </div>
  );
}
