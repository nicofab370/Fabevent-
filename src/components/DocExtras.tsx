/**
 * Panneaux de la page d'un document :
 * - devis en ligne : vues du client, historique, demandes de modification, mot de passe, mise hors ligne ;
 * - paiements reçus (factures, acomptes) : partiels ou totaux, avec date et mode ; la facture passe « payée » d'elle-même ;
 * - notes internes (jamais montrées au client).
 */
import { useState } from 'react';
import { db } from '../db';
import { quotePasswordFor } from '../mailer';
import type { Doc, Payment } from '../types';
import { fmtDate, money, parseNumber, round2, save, uid } from '../utils';
import { Field, useSettings } from './ui';
import { ago } from './Notifications';

const EVENTS: Record<string, string> = {
  cree: 'Créé', publie: 'Publié en ligne', envoye: 'Envoyé', ouvert: 'Ouvert par le client', accepte: 'Accepté par le client', refuse: 'Refusé par le client',
  remarque: 'Demande de modification', hors_ligne: 'Mis hors ligne', en_ligne: 'Remis en ligne', mot_de_passe: 'Mot de passe changé', paiement: 'Paiement enregistré', signe: 'Signé en ligne par le client',
};
export const eventLabel = (e: string) => EVENTS[e] || e;

/** Ajoute un événement à l'historique du document. */
export function withEvent(d: Doc, event: string, by?: string): Doc {
  return { ...d, history: [...(d.history || []), { at: new Date().toISOString(), event, by }].slice(-100) };
}

export function OnlineQuotePanel({ doc }: { doc: Doc }) {
  const settings = useSettings();
  if (doc.type !== 'devis' || !doc.publicToken) return null;
  const views = doc.views || [];
  const setPassword = async (on: boolean) => {
    const pw = on ? quotePasswordFor(doc) : undefined;
    await save(db.docs, withEvent({ ...doc, publicPassword: pw }, 'mot_de_passe'));
  };
  return (
    <div className="card no-print online-quote">
      <h2>Devis en ligne</h2>
      <div className="oq-grid">
        <div><strong>{views.length}</strong> vue{views.length > 1 ? 's' : ''}{views.length ? <span className="muted"> · dernière {ago(views[views.length - 1].at)}</span> : null}</div>
        <div>{doc.publicDisabled ? <span className="avail ko">Hors ligne : le lien ne s'ouvre plus</span> : <span className="avail ok">En ligne</span>}</div>
        <div>Mot de passe : {doc.publicPassword ? <code>{doc.publicPassword}</code> : <span className="muted">aucun</span>}</div>
      </div>
      <div className="toolbar">
        <button className="secondary small" onClick={() => save(db.docs, withEvent({ ...doc, publicDisabled: !doc.publicDisabled }, doc.publicDisabled ? 'en_ligne' : 'hors_ligne'))}>
          {doc.publicDisabled ? 'Remettre en ligne' : 'Mettre le devis hors ligne'}
        </button>
        <button className="secondary small" onClick={() => setPassword(true)}>{doc.publicPassword ? (doc.publicPassword === quotePasswordFor(doc) ? 'Recréer le mot de passe' : 'Mot de passe standard (client + n° de projet)') : 'Exiger un mot de passe'}</button>
        {doc.publicPassword && <button className="secondary small" onClick={() => setPassword(false)}>Retirer le mot de passe</button>}
      </div>
      {doc.signature && (
        <div className="oq-signature">
          <h3>Signature du client</h3>
          {doc.signature.image && <img src={doc.signature.image} alt="Signature du client" style={{ maxHeight: 90, maxWidth: '100%', background: '#fff', border: '1px solid var(--border)', borderRadius: 8 }} />}
          <div><strong>{doc.signature.name}</strong>{doc.signature.role ? `, ${doc.signature.role}` : ''} — {fmtDate(doc.signature.at)}</div>
          <div className="muted">{doc.signature.email} {doc.signature.emailVerified ? <span className="avail ok">adresse vérifiée par code</span> : <span className="avail ko">adresse non vérifiée (envoi du code impossible)</span>}</div>
          <div className="muted" style={{ fontSize: 12 }}>Adresse IP {doc.signature.ip || '—'} · empreinte du devis signé {doc.signature.docHash?.slice(0, 16)}…</div>
        </div>
      )}
      {settings.quotePassword && !doc.publicPassword && <p className="muted">Les paramètres demandent un mot de passe pour les devis en ligne : clique sur « Exiger un mot de passe ».</p>}
      {(doc.clientRemarks || []).length > 0 && (
        <>
          <h3>Remarques du client</h3>
          <ul className="oq-remarks">{doc.clientRemarks!.map((r) => <li key={r.at}><span className="muted">{fmtDate(r.at)}</span> — {r.text}</li>)}</ul>
        </>
      )}
      {(doc.history || []).length > 0 && (
        <details>
          <summary>Historique du document ({doc.history!.length})</summary>
          <ul className="oq-history">{[...doc.history!].reverse().map((h, i) => <li key={h.at + i}><span className="muted">{fmtDate(h.at)}</span> {eventLabel(h.event)}{h.by && h.by !== 'client' ? ` (${h.by})` : ''}</li>)}</ul>
        </details>
      )}
    </div>
  );
}

/** Reste à payer : total TTC moins les acomptes déduits, moins les paiements reçus. */
export function balanceDue(doc: Doc): number {
  const total = doc.snapshot.totalTTC - (doc.snapshot.deposits || []).reduce((a, x) => a + x.ttc, 0);
  return round2(total - (doc.payments || []).reduce((a, p) => a + p.amount, 0));
}

export function PaymentsPanel({ doc }: { doc: Doc }) {
  const settings = useSettings();
  const methods = settings.paymentMethods?.length ? settings.paymentMethods : ['Virement', 'Carte', 'Espèces', 'Domiciliation'];
  const due = balanceDue(doc);
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState(methods[0]);
  if (doc.type !== 'facture' && doc.type !== 'acompte') return null;
  const apply = async (payments: Payment[]) => {
    const rest = balanceDue({ ...doc, payments });
    const status = payments.length && rest <= 0.005 ? 'paye' : doc.status === 'paye' ? 'envoye' : doc.status;
    await save(db.docs, withEvent({ ...doc, payments: payments.length ? payments : undefined, status }, 'paiement'));
    if (status === 'paye' && doc.status !== 'paye') {
      const { fireWebhook } = await import('../webhooks');
      void fireWebhook('facture_payee', { number: doc.number, total: doc.snapshot.totalTTC });
    }
  };
  const add = async () => {
    const a = amount.trim() ? parseNumber(amount) : due;
    if (!a) return;
    await apply([...(doc.payments || []), { id: uid(), date, amount: round2(a), method }]);
    setAmount('');
  };
  return (
    <div className="card no-print">
      <h2>Paiements</h2>
      <p>{due > 0.005 ? <>Reste à payer : <strong>{money(due)}</strong>{(doc.payments || []).length ? ' (partiellement payée)' : ''}</> : <span className="avail ok">Payée</span>}</p>
      {(doc.payments || []).length > 0 && (
        <table className="list no-sort"><tbody>
          {doc.payments!.map((p) => (
            <tr key={p.id}>
              <td>{fmtDate(p.date, false)}</td><td>{p.method}</td><td className="num">{money(p.amount)}</td>
              <td><button className="ghost small" aria-label="Supprimer le paiement" onClick={() => apply(doc.payments!.filter((x) => x.id !== p.id))}>Supprimer</button></td>
            </tr>
          ))}
        </tbody></table>
      )}
      {due > 0.005 && (
        <div className="form">
          <Field label="Date"><input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
          <Field label={`Montant (vide = ${money(due)})`}><input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder={due.toFixed(2)} /></Field>
          <Field label="Mode"><select value={method} onChange={(e) => setMethod(e.target.value)}>{methods.map((m) => <option key={m}>{m}</option>)}</select></Field>
          <div className="form-actions"><button className="secondary" onClick={add}>Enregistrer le paiement</button></div>
        </div>
      )}
    </div>
  );
}

export function InternalNotes({ doc }: { doc: Doc }) {
  const [v, setV] = useState(doc.internalNotes || '');
  return (
    <div className="card no-print">
      <h2>Notes internes</h2>
      <textarea aria-label="Notes internes du document" value={v} placeholder="Jamais montrées au client" onChange={(e) => setV(e.target.value)}
        onBlur={() => v !== (doc.internalNotes || '') && save(db.docs, { ...doc, internalNotes: v || undefined })} />
    </div>
  );
}

/** Introduction rédigée à partir du projet : nom, dates, lieu, groupes de matériel et total (sans IA). */
export function draftIntro(doc: Doc): string {
  const s = doc.snapshot;
  const groups = new Map<string, number>();
  for (const sp of s.subprojects) for (const l of sp.equipment) if (!l.kid && !l.optional) groups.set(l.group || 'Matériel', (groups.get(l.group || 'Matériel') || 0) + 1);
  const crew = s.subprojects.reduce((a, sp) => a + sp.crew.filter((c) => c.billable).length, 0);
  const parts = [...groups].map(([g, n]) => `${g.toLowerCase()} (${n} poste${n > 1 ? 's' : ''})`);
  if (crew) parts.push(`l'équipe technique (${crew} poste${crew > 1 ? 's' : ''})`);
  const when = s.project.start ? ` du ${new Date(s.project.start).toLocaleDateString('fr-BE')}${s.project.end && s.project.end.slice(0, 10) !== s.project.start.slice(0, 10) ? ` au ${new Date(s.project.end).toLocaleDateString('fr-BE')}` : ''}` : '';
  return `Suite à votre demande, nous avons le plaisir de vous adresser notre proposition pour « ${s.project.name} »${when}${s.project.venue ? ` à ${s.project.venue}` : ''}.`
    + (parts.length ? `\n\nElle comprend ${parts.join(', ')}.` : '')
    + `\n\nNous restons à votre disposition pour adapter cette offre à vos besoins.`;
}

export function DocOptions({ doc }: { doc: Doc }) {
  const [intro, setIntro] = useState(doc.introText || '');
  const hasKits = doc.snapshot.subprojects.some((sp) => sp.equipment.some((l) => l.kid));
  return (
    <div className="card no-print">
      <h2>Options du document</h2>
      {!doc.snapshot.hidePrices && ['devis', 'facture', 'contrat'].includes(doc.type) && (
        <label className="check-row">Prix du matériel
          <select value={doc.priceMode || ''} onChange={(e) => save(db.docs, { ...doc, priceMode: (e.target.value || undefined) as Doc['priceMode'] })} aria-label="Prix du matériel" style={{ width: 'auto' }}>
            <option value="">détaillés par article</option>
            <option value="categories">uniquement le total de chaque catégorie</option>
          </select>
        </label>
      )}
      {hasKits && <label className="check-row"><input type="checkbox" checked={!doc.collapseKits} onChange={(e) => save(db.docs, { ...doc, collapseKits: !e.target.checked || undefined })} /> Détailler le contenu des kits</label>}
      <div className="form">
        <Field label="Nom du fichier (PDF)"><input defaultValue={doc.fileName || ''} placeholder={`${doc.number}`} onBlur={(e) => e.target.value !== (doc.fileName || '') && save(db.docs, { ...doc, fileName: e.target.value.trim() || undefined })} /></Field>
        <Field label="Sujet du mail"><input defaultValue={doc.mailSubject || ''} placeholder="sujet par défaut" onBlur={(e) => e.target.value !== (doc.mailSubject || '') && save(db.docs, { ...doc, mailSubject: e.target.value.trim() || undefined })} /></Field>
        <Field label="Introduction (remplace celle du modèle)" full>
          <textarea value={intro} onChange={(e) => setIntro(e.target.value)} onBlur={() => intro !== (doc.introText || '') && save(db.docs, { ...doc, introText: intro.trim() || undefined })} />
        </Field>
      </div>
      <button className="secondary small" onClick={async () => { const t = draftIntro(doc); setIntro(t); await save(db.docs, { ...doc, introText: t }); }}>Rédiger l'introduction</button>
    </div>
  );
}
