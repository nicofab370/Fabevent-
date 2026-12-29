/** Paramètres → Envoi Peppol : clé API Recommand (gardée sur le serveur), clé de test ou réelle, société trouvée chez Recommand. */
import { useEffect, useState } from 'react';
import { useUser } from '../auth';
import { checkPeppol, forgetPeppolKey, peppolBlocker, peppolStatus, savePeppolKey, type PeppolStatus } from '../peppol';
import { serverOn } from '../serverAuth';
import { Field } from './ui';

export function PeppolCard() {
  const admin = useUser()?.role === 'admin';
  return (
    <div className="card">
      <h2>Envoi Peppol</h2>
      <p className="muted" style={{ marginTop: 0 }}>
        FabEvent envoie tes factures sur le réseau Peppol par ton compte Recommand. Tes achats continuent d'arriver là où tu les reçois aujourd'hui.
      </p>
      <p><a href="https://app.recommand.eu" target="_blank" rel="noreferrer">Ouvrir Recommand</a></p>
      {!serverOn() ? <p className="info">L'envoi Peppol passe par ton serveur FabEvent (Paramètres › Synchro et sauvegardes).</p>
        : !admin ? <p className="info">Réservé aux administrateurs de la base.</p> : <KeyForm />}
    </div>
  );
}

function KeyForm() {
  const [st, setSt] = useState<PeppolStatus | null>(null);
  const [key, setKey] = useState('');
  const [secret, setSecret] = useState('');
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  useEffect(() => { peppolStatus().then(setSt).catch((e) => setErr((e as Error).message)); }, []);
  const run = async (f: () => Promise<PeppolStatus>) => {
    setErr(''); setBusy(true);
    try { setSt(await f()); setEditing(false); setKey(''); setSecret(''); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  if (!st) return <p className={err ? 'avail ko' : 'muted'} role={err ? 'alert' : undefined}>{err || 'Vérification de la clé…'}</p>;
  const blocker = peppolBlocker(st);
  return (
    <>
      {st.configured && (
        <div className="peppol-state">
          <p>{st.test
            ? <><span className="avail warn">Clé de test</span> : tout est simulé, rien ne part chez tes clients.</>
            : <><span className="avail ok">Clé réelle</span> : les factures partent vraiment chez tes clients.</>}
          </p>
          {st.company && <p>{st.company.name} ({st.company.number}){st.company.verified ? <>, <span className="avail ok">identité vérifiée</span></> : ''}</p>}
          {blocker ? <p className="info">{blocker}</p> : <p><span className="avail ok">Connexion prête.</span></p>}
          {st.company?.receives && !st.test && <p className="info"><b>Attention :</b> chez Recommand, ta société est aussi inscrite pour <b>recevoir</b>. Si tu reçois tes achats ailleurs (Billy), décoche la réception dans Recommand › Companies.</p>}
        </div>
      )}
      {(!st.configured || editing) ? (
        <form onSubmit={(e) => { e.preventDefault(); void run(() => savePeppolKey(key.trim(), secret.trim())); }}>
          <div className="form">
            <Field label="Clé API"><input type="password" autoComplete="off" spellCheck={false} value={key} onChange={(e) => setKey(e.target.value)} placeholder="key_…" /></Field>
            <Field label="Secret"><input type="password" autoComplete="off" spellCheck={false} value={secret} onChange={(e) => setSecret(e.target.value)} placeholder="secret_…" /></Field>
          </div>
          <div className="toolbar" style={{ margin: '12px 0' }}>
            <button disabled={busy || !key.trim() || !secret.trim()}>{busy ? 'Vérification…' : 'Vérifier et enregistrer'}</button>
            {editing && <button type="button" className="secondary" disabled={busy} onClick={() => { setEditing(false); setKey(''); setSecret(''); setErr(''); }}>Annuler</button>}
          </div>
          <p className="muted" style={{ margin: 0 }}>Dans Recommand : API keys, avec les droits « Send documents », « Read documents » et « Read companies ». La clé est gardée sur ton serveur : elle n'est plus jamais affichée ni envoyée aux appareils.</p>
        </form>
      ) : (
        <div className="toolbar" style={{ margin: '12px 0 0' }}>
          <button className="secondary" disabled={busy} onClick={() => run(checkPeppol)}>{busy ? 'Vérification…' : 'Vérifier à nouveau'}</button>
          <button className="secondary" disabled={busy} onClick={() => { setErr(''); setEditing(true); }}>Remplacer la clé (…{st.keyHint})</button>
          <button className="secondary" disabled={busy} onClick={() => { if (confirm('Oublier la clé Recommand enregistrée sur le serveur ? Tu ne pourras plus envoyer par Peppol.')) void run(forgetPeppolKey); }}>Oublier la clé</button>
        </div>
      )}
      {err && <p className="avail ko" role="alert" style={{ marginBottom: 0 }}>{err}</p>}
    </>
  );
}
