import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { db } from '../db';
import { billingGaps, type BillingField } from '../billingInfo';
import type { Contact } from '../types';
import { save } from '../utils';
import { Field, Modal } from './ui';

const LABELS: Record<BillingField, string> = {
  company: 'Dénomination', address: 'Adresse (rue et n°)', postalCode: 'Code postal', city: 'Ville', vatNumber: 'N° de TVA',
};

/**
 * Avant une facture (ou un acompte) : si le client est professionnel et que sa fiche est incomplète,
 * fenêtre qui liste ce qui manque, avec les champs à remplir sur place. Résout true pour créer la facture
 * (complétée, client particulier, ou « Créer quand même »), false pour annuler.
 */
export async function confirmBillingInfo(contactId: string | undefined): Promise<boolean> {
  const c = contactId ? await db.contacts.get(contactId) : undefined;
  if (!c || !billingGaps(c).length) return true;
  return new Promise((resolve) => {
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    const done = (ok: boolean) => { resolve(ok); setTimeout(() => { root.unmount(); host.remove(); }); };
    root.render(<BillingCheck contact={c} onDone={done} />);
  });
}

/** Même vérification pour le client d'un projet. */
export async function confirmProjectBilling(projectId: string): Promise<boolean> {
  return confirmBillingInfo((await db.projects.get(projectId))?.clientId);
}

function BillingCheck({ contact, onDone }: { contact: Contact; onDone: (ok: boolean) => void }) {
  const [c, setC] = useState<Contact>(contact);
  const [fields] = useState(() => billingGaps(contact).map((g) => g.field));
  const gaps = billingGaps(c);
  const set = (k: BillingField, v: string) => setC({ ...c, [k]: v });
  const saveIt = async (kind?: Contact['clientKind']) => {
    await save(db.contacts, { ...c, ...(kind ? { clientKind: kind } : {}) });
    onDone(true);
  };
  return (
    <Modal title="Infos de facturation incomplètes" onClose={() => onDone(false)}>
      <p style={{ marginTop: 0 }}>
        <strong>{contact.company || 'Ce client'}</strong> est un client professionnel : une facture doit porter sa dénomination,
        son adresse complète et son numéro de TVA. Complète sa fiche, elle est enregistrée pour les prochaines fois.
      </p>
      {gaps.length > 0 && <ul className="muted" style={{ marginTop: 0, paddingLeft: 18 }}>{gaps.map((g) => <li key={g.field + g.text}>{g.text}</li>)}</ul>}
      <form className="form" onSubmit={(e) => { e.preventDefault(); void saveIt(); }}>
        {fields.map((k) => (
          <Field key={k} label={LABELS[k]} full={k === 'address' || k === 'company'}>
            <input value={c[k] || ''} onChange={(e) => set(k, e.target.value)} autoFocus={k === fields[0]}
              placeholder={k === 'vatNumber' ? 'BE0123.456.789' : undefined} autoComplete="off" />
          </Field>
        ))}
        <div className="field full" style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button type="submit" disabled={gaps.length > 0}>Enregistrer et créer la facture</button>
          <button type="button" className="secondary" onClick={() => void saveIt()}>Créer quand même</button>
          <button type="button" className="secondary" onClick={() => void saveIt('particulier')} title="Ce client est un particulier : plus de vérification pour lui">C'est un particulier</button>
        </div>
      </form>
    </Modal>
  );
}
