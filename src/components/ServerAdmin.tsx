import { useEffect, useState } from 'react';
import { adminBases, adminCreateBase, deleteBaseOnServer, refreshAccount, type AdminBase } from '../serverAuth';
import { Icon } from './Icon';
import { Field, Modal } from './ui';

/**
 * Administration du serveur (comptes v2) : le nom des bases (rien de leur contenu ni de leurs utilisateurs),
 * création d'une base attribuée à un email (son administrateur), suppression définitive d'une base du serveur.
 */
export function ServerAdmin(_: { me: string }) {
  const [bases, setBases] = useState<AdminBase[] | null>(null);
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');
  const [creating, setCreating] = useState(false);
  const load = () => adminBases().then((b) => { setBases(b); setErr(''); }).catch((e) => setErr((e as Error).message));
  useEffect(() => { void load(); }, []);
  const run = async (f: () => Promise<unknown>, ok: string) => {
    setMsg(''); setErr('');
    try { await f(); setMsg(ok); await load(); await refreshAccount(); } catch (e) { setErr((e as Error).message); }
  };
  return (
    <div className="server-admin">
      <div className="toolbar">
        <button onClick={() => setCreating(true)}><Icon name="plus" />Nouvelle base</button>
      </div>
      {msg && <p className="avail ok" role="status">{msg}</p>}
      {err && <p className="avail ko" role="alert">{err}</p>}
      <p className="muted" style={{ margin: '4px 0 10px' }}>
        Tu vois seulement le nom des bases : ni leur contenu, ni leurs utilisateurs. Chaque société gère ses propres utilisateurs (son administrateur les ajoute par email).
        Si l'administrateur d'une base n'a pas reçu son invitation, il utilise « Mot de passe oublié » avec l'email que tu lui as attribué.
      </p>
      {!bases ? <p className="muted">Chargement…</p> : (
        <table className="list"><tbody>
          {bases.map((b) => (
            <tr key={b.ws}>
              <td><strong>{b.name}</strong> <span className="muted">({b.ws})</span>{b.mine && <span className="muted"> · une de tes bases</span>}
                {b.created && <div className="muted" style={{ fontSize: 12 }}>créée le {new Date(b.created).toLocaleDateString('fr-BE')}</div>}</td>
              <td style={{ textAlign: 'right' }}>
                {b.ws !== 'principal' && <button className="danger small" onClick={() => {
                  const typed = prompt(`Supprimer DÉFINITIVEMENT la base « ${b.name} » du serveur, avec toutes ses données et ses utilisateurs ?\nCe n'est pas récupérable. Tape l'identifiant de la base (${b.ws}) pour confirmer :`);
                  if (typed === null) return;
                  if (typed.trim() !== b.ws) { setErr('Identifiant incorrect : rien n\'a été supprimé.'); return; }
                  void run(() => deleteBaseOnServer(b.ws, typed.trim()), `Base « ${b.name} » supprimée du serveur.`);
                }}><Icon name="trash" />Supprimer du serveur</button>}
              </td>
            </tr>
          ))}
        </tbody></table>
      )}
      {creating && <CreateBase onClose={() => setCreating(false)} onDone={(name) => { setCreating(false); void run(async () => undefined, `Base « ${name} » créée : une invitation a été envoyée.`); }} />}
    </div>
  );
}

const slug = (s: string) => s.trim().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);

function CreateBase({ onClose, onDone }: { onClose: () => void; onDone: (name: string) => void }) {
  const [name, setName] = useState('');
  const [ws, setWs] = useState('');
  const [email, setEmail] = useState('');
  const [userName, setUserName] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const id = ws || slug(name);
  return (
    <Modal title="Nouvelle base" onClose={onClose}>
      <form className="form" onSubmit={async (e) => {
        e.preventDefault(); setErr(''); setBusy(true);
        try { await adminCreateBase(id, name.trim(), email.trim(), userName.trim()); onDone(name.trim() || id); } catch (e2) { setErr((e2 as Error).message); } finally { setBusy(false); }
      }}>
        <p className="muted full" style={{ margin: 0 }}>Une base séparée (sa société, ses clients, son matériel, ses utilisateurs). Elle est attribuée à un email, qui en devient l'administrateur et pourra y ajouter ses propres utilisateurs.</p>
        <Field label="Nom (société)" full><input autoFocus required value={name} onChange={(e) => setName(e.target.value)} placeholder="ex. Paul Lambert SPRL" /></Field>
        <Field label="Identifiant" full><input value={id} onChange={(e) => setWs(slug(e.target.value))} placeholder="lettres, chiffres, tirets" aria-label="Identifiant de la base" /></Field>
        <Field label="Email de son administrateur"><input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
        <Field label="Nom de cette personne"><input value={userName} onChange={(e) => setUserName(e.target.value)} /></Field>
        {err && <p className="avail ko full" style={{ margin: 0 }}>{err}</p>}
        <div className="form-actions"><button type="button" className="secondary" onClick={onClose}>Annuler</button><button disabled={busy || !id || !email}>{busy ? '…' : 'Créer et inviter'}</button></div>
      </form>
    </Modal>
  );
}
