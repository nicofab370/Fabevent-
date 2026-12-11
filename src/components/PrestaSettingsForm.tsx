import { useState } from 'react';
import type { PrestaSettings, Settings } from '../types';
import PushToggle from './PushToggle';
import { OptNum } from './PrestaRulesEditor';
import { Field } from './ui';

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
        Quand je travaille comme technicien pour d'autres sociétés : point de départ des trajets, prix au km par défaut
        (si le client n'en a pas) et rappels « presta à compléter ». Les tarifs se règlent dans la fiche de chaque client.
      </p>
      <div className="form">
        <Field label="Adresse de mon domicile (départ des trajets)" full>
          <input value={p.homeAddress || ''} onChange={(e) => set('homeAddress', e.target.value || undefined)} placeholder="Rue, n°, code postal, ville" autoComplete="street-address" />
        </Field>
        <Field label="Prix au km par défaut (€ HT)"><OptNum value={p.perKm} onChange={(n) => set('perKm', n)} placeholder="ex. 0,42" /></Field>
        <Field label="E-mail pour les rappels">
          <input type="email" value={p.reminderEmail || ''} onChange={(e) => set('reminderEmail', e.target.value || undefined)} placeholder={s.company.email || 'moi@exemple.be'} />
        </Field>
        <Field label="Adresse secrète iCal de mon Google Agenda" full>
          <div style={{ display: 'flex', gap: 6 }}>
            <input type={showUrl ? 'text' : 'password'} autoComplete="off" spellCheck={false} value={p.agendaUrl || ''}
              onChange={(e) => set('agendaUrl', e.target.value.trim() || undefined)} placeholder="https://calendar.google.com/calendar/ical/…/private-…/basic.ics" />
            <button type="button" className="secondary" onClick={() => setShowUrl(!showUrl)}>{showUrl ? 'Masquer' : 'Afficher'}</button>
          </div>
          <span className="muted" style={{ fontWeight: 400 }}>
            Dans Google Agenda (sur ordinateur) : ⚙ Paramètres → choisis ton agenda à gauche → « Intégrer l'agenda » →
            « Adresse secrète au format iCal ». Copie-la ici. Garde-la pour toi : elle donne accès à tout ton agenda.
            {p.agendaSyncedAt ? ` Dernière lecture : ${new Date(p.agendaSyncedAt).toLocaleString('fr-BE')}.` : ''}
          </span>
        </Field>
        <div className="field full">
          <span>Notifications sur ce téléphone</span>
          <PushToggle />
        </div>
      </div>
    </>
  );
}
