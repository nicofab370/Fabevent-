import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { ClientPrestaRules, PrestaBilling, PrestaParkingVat, PrestaRateMode, PrestaTravelMode } from '../types';
import { PRESTA_BILLING_LABELS, PRESTA_PARKING_VAT_LABELS, PRESTA_RATE_LABELS, PRESTA_TRAVEL_LABELS } from '../types';
import { DEFAULT_DAY_HOURS, DEFAULT_FREE_KM, generalRules } from '../prestations';
import { drivingRoute } from '../geo';
import { Field, useSettings } from './ui';
import '../prestations.css';

/**
 * Nombre facultatif (accepte la virgule) : vide = non renseigné (undefined), la valeur par défaut est montrée en
 * indication. Utilisé par les règles « Mes prestations » et le formulaire de fin de presta.
 */
export function OptNum({ value, onChange, placeholder, ...rest }: {
  value?: number; onChange: (n: number | undefined) => void; placeholder?: string; className?: string; style?: React.CSSProperties; 'aria-label'?: string; title?: string; id?: string;
}) {
  const shown = (n?: number) => (n != null && Number.isFinite(n) ? String(n).replace('.', ',') : '');
  const [text, setText] = useState(shown(value));
  const focused = useRef(false);
  useEffect(() => { if (!focused.current) setText(shown(value)); }, [value]);
  return (
    <input type="text" inputMode="decimal" value={text} placeholder={placeholder}
      onFocus={(e) => { focused.current = true; e.currentTarget.select(); }}
      onBlur={() => { focused.current = false; setText(shown(value)); }}
      onChange={(e) => {
        const raw = e.target.value;
        if (!/^\d*[.,]?\d*$/.test(raw.trim())) return;
        setText(raw);
        const n = parseFloat(raw.replace(',', '.'));
        onChange(raw.trim() === '' || isNaN(n) ? undefined : n);
      }}
      {...rest} />
  );
}

/** Choix parmi quelques valeurs, en gros boutons (pensé téléphone). */
export function ChoiceChips<K extends string>({ value, options, onChange, label }: { value: K; options: Record<K, string>; onChange: (k: K) => void; label: string }) {
  return (
    <div className="presta-choice" role="radiogroup" aria-label={label}>
      {(Object.keys(options) as K[]).map((k) => (
        <button key={k} type="button" role="radio" aria-checked={value === k} className={value === k ? 'on' : ''} onClick={() => onChange(k)}>{options[k]}</button>
      ))}
    </div>
  );
}

/** Choix de la TVA d'un frais refacturé (comprise, en plus, débours), avec un exemple chiffré. */
function VatChoice({ label, k, value, general, tag, onChange }: {
  label: string; k: 'parkingVat' | 'expenseVat'; value?: PrestaParkingVat; general?: PrestaParkingVat; tag: ReactNode; onChange: (v: PrestaParkingVat) => void;
}) {
  const v = value || general || 'comprise';
  const what = k === 'parkingVat' ? 'Ticket de 12,10 €' : 'Frais de 12,10 €';
  return (
    <Field label={<>{label}{tag}</>} full>
      <ChoiceChips label={label} value={v} options={PRESTA_PARKING_VAT_LABELS} onChange={onChange} />
      <span className="muted" style={{ fontWeight: 400 }}>
        {v === 'comprise' && `${what} : 10,00 € HT + 2,10 € de TVA (21 %), le client paie 12,10 €.`}
        {v === 'en_plus' && `${what} : 12,10 € HT + 2,54 € de TVA (21 %), le client paie 14,64 €.`}
        {v === 'sans' && `${what} : refacturé 12,10 € sans TVA. Seulement pour de vrais débours, payés au nom et pour le compte du client (art. 28, 5° du Code de la TVA) ; un frais payé à ton nom est soumis à la TVA.`}
      </span>
    </Field>
  );
}

/** Section repliable de la fiche contact (ouverte d'office quand le client a déjà des règles). */
export function PrestaRulesSection({ value, onChange }: { value?: ClientPrestaRules; onChange: (v: ClientPrestaRules | undefined) => void }) {
  const [open, setOpen] = useState(!!value);
  return (
    <details className="field full presta-details" open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>Mes prestations (quand je travaille pour ce client)</summary>
      {open && <PrestaRulesEditor value={value} onChange={onChange} />}
    </details>
  );
}

const num = (n?: number) => (n != null ? String(n).replace('.', ',') : undefined);

/**
 * Règles de mes prestations : tarif, arrondi, trajet, dépôt, forfait repas, facturation.
 * - chez un client (Contact.prestaRules, fiche contact, section « Mes prestations ») : un champ laissé vide reprend
 *   les paramètres généraux, montrés en indication ;
 * - `general` : les paramètres généraux eux-mêmes (Paramètres › Mes prestations), sans dépôt ni mots d'agenda.
 */
export function PrestaRulesEditor({ value, onChange, general }: { value?: ClientPrestaRules; onChange: (v: ClientPrestaRules | undefined) => void; general?: boolean }) {
  const settings = useSettings();
  const r = value || {};
  const g: ClientPrestaRules = general ? {} : generalRules(settings);
  /** « · général » à côté d'un choix que le client ne fixe pas lui-même */
  const tag = (k: keyof ClientPrestaRules) => (!general && r[k] === undefined ? <span className="muted" style={{ fontWeight: 400 }}> · paramètres généraux</span> : null);
  const own = (['rateMode', 'dayRate', 'dayHours', 'overtimeRate', 'hourlyRate', 'roundMinutes', 'travel', 'freeKm', 'perKm', 'mealAllowance', 'parkingVat', 'expenseVat', 'billing'] as const).filter((k) => r[k] !== undefined);
  const resetToGeneral = () => {
    const keep: ClientPrestaRules = {};
    for (const k of ['depotAddress', 'depotKm', 'agendaKeywords'] as const) if (r[k] !== undefined) (keep as Record<string, unknown>)[k] = r[k];
    onChange(Object.keys(keep).length ? keep : undefined);
  };
  const [calc, setCalc] = useState('');
  const set = <K extends keyof ClientPrestaRules>(k: K, v: ClientPrestaRules[K]) => {
    const n: ClientPrestaRules = { ...r, [k]: v };
    if (v === undefined || v === '') delete n[k];
    onChange(Object.keys(n).length ? n : undefined);
  };
  const rate: PrestaRateMode = r.rateMode || g.rateMode || 'forfait';
  const travel: PrestaTravelMode = r.travel || g.travel || 'aucun';
  const freeKm = r.freeKm ?? g.freeKm ?? DEFAULT_FREE_KM;
  const dayRate = r.dayRate ?? g.dayRate;
  const dayHours = r.dayHours ?? g.dayHours ?? DEFAULT_DAY_HOURS;
  const home = settings.presta?.homeAddress?.trim();

  const compute = async () => {
    if (!home) return setCalc('Renseigne d\'abord ton adresse de domicile (Paramètres › Mes prestations).');
    if (!r.depotAddress?.trim()) return setCalc('Renseigne l\'adresse du dépôt.');
    setCalc('Calcul en cours…');
    try {
      const route = await drivingRoute(home, r.depotAddress);
      set('depotKm', route.km);
      setCalc(`${route.km} km${route.estimated ? ' (estimation à vol d\'oiseau × 1,3)' : ''} · ${route.minutes} min${route.approx ? ` · calculé vers « ${route.approx} » : vérifie les km` : ''}`);
    } catch (e) {
      setCalc('Calcul impossible : ' + (e as Error).message);
    }
  };

  return (
    <div className="form presta-rules">
      {!general && (
        <div className="field full muted" style={{ fontWeight: 400 }}>
          Ce que tu laisses vide ici reprend tes paramètres généraux (Paramètres › Mes prestations), montrés en gris.
          Ne remplis que ce qui change pour ce client.
          {own.length > 0 && <> <button type="button" className="link-btn" onClick={resetToGeneral}>Tout remettre aux paramètres généraux</button></>}
        </div>
      )}
      <Field label={<>Mode de tarif{tag('rateMode')}</>} full>
        <ChoiceChips label="Mode de tarif" value={rate} options={PRESTA_RATE_LABELS} onChange={(k) => set('rateMode', k)} />
      </Field>
      {rate === 'forfait' && <>
        <Field label="Forfait journée (€ HT)"><OptNum value={r.dayRate} onChange={(n) => set('dayRate', n)} placeholder={num(g.dayRate) || 'ex. 300'} /></Field>
        <Field label="Heures comprises dans le forfait"><OptNum value={r.dayHours} onChange={(n) => set('dayHours', n)} placeholder={num(g.dayHours) || String(DEFAULT_DAY_HOURS)} /></Field>
        <Field label="Taux des heures sup. (€ HT / h)"><OptNum value={r.overtimeRate} onChange={(n) => set('overtimeRate', n)} placeholder={num(g.overtimeRate) || (dayRate ? `${num(Math.round(dayRate / dayHours * 100) / 100)} (forfait ÷ heures)` : 'ex. 40')} /></Field>
      </>}
      {rate === 'horaire' && <Field label="Taux horaire (€ HT / h)"><OptNum value={r.hourlyRate} onChange={(n) => set('hourlyRate', n)} placeholder={num(g.hourlyRate) || 'ex. 40'} /></Field>}
      {rate !== 'libre' && (
        <Field label={<>Heures prestées arrondies{tag('roundMinutes')}</>} full>
          <ChoiceChips label="Arrondi des heures" value={String(r.roundMinutes ?? g.roundMinutes ?? 60) as '15' | '30' | '60' | '0'}
            options={{ 15: 'Au quart d\'heure', 30: 'À la demi-heure', 60: 'À l\'heure', 0: 'Exact' } as Record<'15' | '30' | '60' | '0', string>}
            onChange={(k) => set('roundMinutes', Number(k))} />
        </Field>
      )}
      {rate === 'libre' && <p className="muted field full" style={{ margin: 0 }}>Le montant se saisit à chaque presta, dans le formulaire de fin de presta.</p>}

      <Field label={<>Trajet{tag('travel')}</>} full>
        <ChoiceChips label="Trajet" value={travel} options={{ aucun: 'Aucun', complet: '100 % aller-retour', franchise: 'Franchise' } as Record<PrestaTravelMode, string>} onChange={(k) => set('travel', k)} />
        <span className="muted" style={{ fontWeight: 400 }}>
          {travel === 'aucun' && PRESTA_TRAVEL_LABELS.aucun + '.'}
          {travel === 'complet' && 'Km facturés par jour : aller × 2.'}
          {travel === 'franchise' && `Km facturés par jour : (aller − ${freeKm}) × 2 ; rien si l'aller fait moins de ${freeKm} km.`}
        </span>
      </Field>
      {travel === 'franchise' && <Field label="Franchise (km sur l'aller)"><OptNum value={r.freeKm} onChange={(n) => set('freeKm', n)} placeholder={num(g.freeKm) || String(DEFAULT_FREE_KM)} /></Field>}
      {travel !== 'aucun' && !general && <Field label={`Prix au km (€ HT${settings.presta?.perKm != null ? `, défaut ${String(settings.presta.perKm).replace('.', ',')}` : ''})`}>
        <OptNum value={r.perKm} onChange={(n) => set('perKm', n)} placeholder={settings.presta?.perKm != null ? String(settings.presta.perKm).replace('.', ',') : 'ex. 0,42'} />
      </Field>}

      {!general && <>
      <Field label="Adresse du dépôt (quand je conduis un véhicule de la boîte)" full>
        <input value={r.depotAddress || ''} onChange={(e) => set('depotAddress', e.target.value || undefined)} placeholder="Rue, n°, code postal, ville" />
      </Field>
      <Field label="Distance domicile → dépôt (km aller)">
        <div className="presta-km">
          <OptNum value={r.depotKm} onChange={(n) => set('depotKm', n)} placeholder="km" aria-label="Distance domicile → dépôt (km)" />
          <button type="button" className="secondary" onClick={() => void compute()}>Calculer</button>
        </div>
        {calc && <span className="muted" style={{ fontWeight: 400 }}>{calc}</span>}
      </Field>

      <Field label="Mots dans l'agenda" full>
        <input value={r.agendaKeywords || ''} onChange={(e) => set('agendaKeywords', e.target.value || undefined)} placeholder="ex. Forest National, AB, Lotto Arena" />
        <span className="muted" style={{ fontWeight: 400 }}>Séparés par des virgules. Un événement de ton agenda dont le titre ou le lieu contient un de ces mots (ou le nom du client) est relié à ce client.</span>
      </Field>
      </>}
      <Field label="Forfait repas par jour (€)"><OptNum value={r.mealAllowance} onChange={(n) => set('mealAllowance', n)} placeholder={num(g.mealAllowance) || 'aucun'} /></Field>
      <VatChoice label="TVA du parking refacturé" k="parkingVat" value={r.parkingVat} general={g.parkingVat} tag={tag('parkingVat')} onChange={(v) => set('parkingVat', v)} />
      <VatChoice label="TVA du forfait repas, des repas et des autres frais" k="expenseVat" value={r.expenseVat} general={g.expenseVat} tag={tag('expenseVat')} onChange={(v) => set('expenseVat', v)} />
      <Field label={<>Facturation{tag('billing')}</>} full>
        <ChoiceChips label="Facturation" value={(r.billing || g.billing || 'presta') as PrestaBilling} options={PRESTA_BILLING_LABELS} onChange={(k) => set('billing', k)} />
      </Field>
    </div>
  );
}
