/** Facture : fenêtre de confirmation « Envoyer par Peppol » et carte qui dit où en est l'envoi. */
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useUser } from '../auth';
import { peppolBlocker, peppolReachable, peppolStatus, refreshPeppol, resolvePeppol, sendPeppol, type PeppolStatus } from '../peppol';
import { PEPPOL_LABELS } from '../peppolState';
import { serverOn } from '../serverAuth';
import type { Doc } from '../types';
import { DOC_LABELS } from '../types';
import { normalizePeppolId } from '../ubl';
import { fmtDate, money } from '../utils';
import { Modal } from './ui';

/** Un administrateur, sur un serveur FabEvent, peut envoyer par Peppol. */
export const useCanPeppol = () => useUser()?.role === 'admin' && serverOn();

export function PeppolSendModal({ doc, buildXml, onEmail, onClose }: {
  /** facture avec les identifiants à jour (withLiveIds), déjà vérifiée complète */
  doc: Doc; buildXml: () => Promise<string>; onEmail: () => void; onClose: () => void;
}) {
  const client = doc.snapshot.client!;
  const recipient = normalizePeppolId(client.peppolId, client.vatNumber)!;
  const [st, setSt] = useState<PeppolStatus | null>(null);
  const [reach, setReach] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  useEffect(() => {
    let on = true;
    void (async () => {
      try {
        const s = await peppolStatus();
        if (!on) return;
        setSt(s);
        if (!peppolBlocker(s)) { const r = await peppolReachable(recipient, doc.type === 'avoir'); if (on) setReach(r); }
      } catch (e) { if (on) setErr((e as Error).message); }
    })();
    return () => { on = false; };
  }, [recipient, doc.type]);
  const blocker = st && peppolBlocker(st);
  const send = async () => {
    setErr(''); setBusy(true);
    try { await sendPeppol(doc, recipient, await buildXml(), !!st?.test); onClose(); } catch (e) { setErr((e as Error).message); setBusy(false); }
  };
  return (
    <Modal title="Envoyer par Peppol" onClose={() => { if (!busy) onClose(); }}>
      {st?.test && !blocker && <p className="info"><b>Mode test :</b> l'envoi est simulé, rien ne part chez le client.</p>}
      <table className="list no-sort peppol-recap"><tbody>
        <tr><td>Client</td><td><strong>{client.company}</strong><div className="muted">{recipient}</div></td></tr>
        <tr><td>{DOC_LABELS[doc.type]}</td><td><strong>{doc.number}</strong></td></tr>
        <tr><td>Total TTC</td><td><strong>{money(doc.snapshot.totalTTC)}</strong></td></tr>
      </tbody></table>
      {blocker ? <p className="info">{blocker} <Link to="/parametres?rubrique=peppol">Ouvrir les réglages Peppol</Link></p>
        : reach === null ? !err && <p className="muted" role="status">Vérification du client sur Peppol…</p>
        : reach ? <p><span className="avail ok">Facture complète, client inscrit sur Peppol.</span></p>
        : <p className="info">Ce client ne reçoit pas ce type de document par Peppol (ou l'annuaire ne répond pas). Vérifie son identifiant sur sa fiche, ou envoie la facture par email.</p>}
      {reach && !st?.test && <p className="muted">Une fois envoyée, la facture ne peut plus être modifiée ni supprimée.</p>}
      {err && <p className="avail ko" role="alert">{err}</p>}
      <div className="form-actions">
        <button type="button" className="secondary" disabled={busy} onClick={onClose}>Annuler</button>
        {reach === false && <button type="button" onClick={() => { onClose(); onEmail(); }}>Envoyer par email</button>}
        {reach && <button type="button" disabled={busy} onClick={send}>{busy ? 'Envoi…' : st?.test ? 'Envoyer (test)' : 'Envoyer la facture'}</button>}
      </div>
    </Modal>
  );
}

export function PeppolPanel({ doc, onRetry }: { doc: Doc; onRetry: () => void }) {
  const can = useCanPeppol();
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const p = doc.peppol;
  // à l'ouverture : le serveur dit où en est l'envoi (accusé de réception arrivé depuis, envoi fait sur un autre appareil…)
  useEffect(() => {
    if (!can || (p && !['envoi', 'attente', 'inconnue'].includes(p.state))) return;
    refreshPeppol(doc.id).catch(() => undefined);   // hors ligne : on garde ce qui est noté sur la facture
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc.id, can]);
  if (!p) return null;
  const run = async (f: () => Promise<unknown>) => { setErr(''); setBusy(true); try { await f(); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); } };
  const cls = p.state === 'livree' ? 'ok' : p.state === 'refusee' || p.state === 'echec' ? 'ko' : 'warn';
  const doubt = p.state === 'inconnue' || p.state === 'echec';
  return (
    <div className="card no-print">
      <h2>Peppol{p.test && <> <span className="badge">test</span></>}</h2>
      <p><span className={'avail ' + cls}>{PEPPOL_LABELS[p.state]}</span> <span className="muted">· {fmtDate(p.at)}</span></p>
      {p.recipient && <p className="muted">Destinataire {p.recipient}.{p.test && ' Envoi simulé : le client n\'a rien reçu.'}</p>}
      {p.error && <p>{p.error}</p>}
      {!p.test && (p.state === 'livree' || p.state === 'attente') && <p className="muted">Cette facture est définitive : pour la corriger, crée un avoir.</p>}
      {can && doubt && <p className="muted">{p.state === 'inconnue' ? '« Réessayer » ne risque pas d\'envoyer la facture deux fois. ' : ''}Si le doute reste, regarde dans Recommand (Documents) ou demande au client, puis indique-le ici.</p>}
      {can && (
        <div className="toolbar" style={{ margin: 0 }}>
          {(p.state === 'refusee' || p.state === 'inconnue' || p.test) && <button className="secondary" disabled={busy} onClick={onRetry}>{p.test && !doubt && p.state !== 'refusee' ? 'Renvoyer' : 'Réessayer'}</button>}
          {(p.state === 'attente' || p.state === 'envoi' || p.state === 'inconnue') && <button className="secondary" disabled={busy} onClick={() => run(() => refreshPeppol(doc.id))}>Actualiser</button>}
          {doubt && <button className="secondary" disabled={busy} onClick={() => { if (confirm('Tu as vérifié que le client a bien reçu cette facture ?')) void run(() => resolvePeppol(doc.id, true)); }}>Elle est arrivée</button>}
          {doubt && <button className="secondary" disabled={busy} onClick={() => { if (confirm('Tu as vérifié que le client ne l\'a PAS reçue ? Elle pourra alors être renvoyée.')) void run(() => resolvePeppol(doc.id, false)); }}>Elle n'est pas arrivée</button>}
        </div>
      )}
      {err && <p className="avail ko" role="alert" style={{ marginBottom: 0 }}>{err}</p>}
    </div>
  );
}
