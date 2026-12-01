import { useEffect, useState } from 'react';
import { adminAddMember, adminBases, adminCreateBase, adminRemoveMember, deleteBaseOnServer, inviteUser, refreshAccount, type AdminBase } from '../serverAuth';
import { ROLE_LABELS, type Role } from '../types';
import { Icon } from './Icon';
import { Field, Modal } from './ui';

/**
 * Administration du serveur (comptes v2) : toutes les bases, leurs utilisateurs (par email), création d'une
 * base attribuée à un email, suppression définitive d'une base du serveur. Réservé à l'administrateur du serveur.
 */
export function ServerAdmin({ me }: { me: string }) {
  const [bases, setBases] = useState<AdminBase[] | null>(null);
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');
  const [creating, setCreating] = useState(false);
  const [adding, setAdding] = useState<AdminBase | null>(null);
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
      {!bases ? <p className="muted">Chargement…</p> : (
        <div className="sa-list">
          {bases.map((b) => (
            <div key={b.ws} className="sa-base">
              <div className="sa-head">
                <div><strong>{b.name}</strong> <span className="muted">({b.ws})</span>{b.updated && <div className="muted" style={{ fontSize: 12 }}>dernière modification : {new Date(b.updated).toLocaleString('fr-BE')}</div>}</div>
                <div className="toolbar" style={{ marginBottom: 0 }}>
                  <button className="secondary small" onClick={() => setAdding(b)}><Icon name="plus" />Utilisateur</button>
                  {b.ws !== 'principal' && <button className="danger small" onClick={() => {
                    const typed = prompt(`Supprimer DÉFINITIVEMENT la base « ${b.name} » du serveur, avec toutes ses données et ses utilisateurs ?\nCe n'est pas récupérable : fais d'abord une sauvegarde (Paramètres › Sauvegarde, depuis cette base).\nTape l'identifiant de la base (${b.ws}) pour confirmer :`);
                    if (typed === null) return;
                    if (typed.trim() !== b.ws) { setErr('Identifiant incorrect : rien n\'a été supprimé.'); return; }
                    void run(() => deleteBaseOnServer(b.ws, typed.trim()), `Base « ${b.name} » supprimée du serveur.`);
                  }}><Icon name="trash" />Supprimer du serveur</button>}
                </div>
              </div>
              <table className="list"><tbody>
                {b.members.map((m) => (
                  <tr key={m.id}>
                    <td>{m.name || m.email}<div className="muted">{m.email}</div></td>
                    <td>{ROLE_LABELS[m.role]?.split(' (')[0] || m.role}{!m.active && <span className="badge st-annule" style={{ marginLeft: 6 }}>désactivé</span>}</td>
                    <td style={{ whiteSpace: 'nowrap', textAlign: 'right' }}>
                      <button className="secondary small" onClick={() => run(() => inviteUser(m.email, b.ws), `Invitation renvoyée à ${m.email}.`)}><Icon name="mail" />Inviter</button>{' '}
                      {m.email !== me && <button className="ghost small" aria-label={`Retirer ${m.email} de ${b.name}`} onClick={() => confirm(`Retirer ${m.email} de la base « ${b.name} » ?`) && run(() => adminRemoveMember(b.ws, m.id), `${m.email} retiré de ${b.name}.`)}><Icon name="x" /></button>}
                    </td>
                  </tr>
                ))}
                {!b.members.length && <tr><td className="muted">Aucun utilisateur.</td></tr>}
              </tbody></table>
            </div>
          ))}
        </div>
      )}
      {creating && <CreateBase onClose={() => setCreating(false)} onDone={(name) => { setCreating(false); void run(async () => undefined, `Base « ${name} » créée : une invitation a été envoyée.`); }} />}
      {adding && <AddMember base={adding} onClose={() => setAdding(null)} onDone={(email) => { const b = adding; setAdding(null); void run(async () => undefined, `${email} ajouté à ${b.name} : une invitation a été envoyée.`); }} />}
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

function AddMember({ base, onClose, onDone }: { base: AdminBase; onClose: () => void; onDone: (email: string) => void }) {
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [role, setRole] = useState<Role>('warehouse');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <Modal title={`Ajouter un utilisateur à « ${base.name} »`} onClose={onClose}>
      <form className="form" onSubmit={async (e) => {
        e.preventDefault(); setErr(''); setBusy(true);
        try { await adminAddMember(base.ws, email.trim(), name.trim(), role); onDone(email.trim()); } catch (e2) { setErr((e2 as Error).message); } finally { setBusy(false); }
      }}>
        <Field label="Email"><input type="email" autoFocus required value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
        <Field label="Nom"><input value={name} onChange={(e) => setName(e.target.value)} /></Field>
        <Field label="Rôle" full><select value={role} onChange={(e) => setRole(e.target.value as Role)}>{(Object.keys(ROLE_LABELS) as Role[]).map((r) => <option key={r} value={r}>{ROLE_LABELS[r]}</option>)}</select></Field>
        <p className="muted full" style={{ margin: 0 }}>S'il n'a pas encore de compte, il reçoit un lien pour créer son mot de passe ; sinon, la base apparaît dans son compte à sa prochaine connexion.</p>
        {err && <p className="avail ko full" style={{ margin: 0 }}>{err}</p>}
        <div className="form-actions"><button type="button" className="secondary" onClick={onClose}>Annuler</button><button disabled={busy}>{busy ? '…' : 'Ajouter et inviter'}</button></div>
      </form>
    </Modal>
  );
}
