import { useEffect, useState } from 'react';
import {
  adminAccounts, adminAddMember, adminBases, adminCreateBase, adminRemoveMember, adminSetRole, deleteBaseOnServer, inviteUser, refreshAccount,
  type AdminAccount, type AdminBase, type AdminMember,
} from '../serverAuth';
import { ROLE_LABELS, type Role } from '../types';
import { Icon } from './Icon';
import { Field, Modal } from './ui';

const ROLES = Object.keys(ROLE_LABELS) as Role[];
const roleShort = (r: Role) => ROLE_LABELS[r]?.split(' (')[0] || r;

/**
 * Super admin (réservé à l'administrateur du serveur) : toutes les bases du serveur et tous les comptes.
 * Créer, supprimer une base ; attribuer une base à un compte (par email) ; changer les pouvoirs (rôle) d'un compte
 * dans chaque base ; retirer un compte d'une base. Le contenu des bases (projets, clients, matériel…) reste invisible.
 */
export function ServerAdmin({ me }: { me: string }) {
  const [view, setView] = useState<'bases' | 'comptes'>('bases');
  const [bases, setBases] = useState<AdminBase[] | null>(null);
  const [accounts, setAccounts] = useState<AdminAccount[] | null>(null);
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');
  const [creating, setCreating] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const load = () => Promise.all([adminBases(), adminAccounts()]).then(([b, a]) => { setBases(b); setAccounts(a); setErr(''); }).catch((e) => setErr((e as Error).message));
  useEffect(() => { void load(); }, []);
  const run = async (f: () => Promise<unknown>, ok: string) => {
    setMsg(''); setErr('');
    try { await f(); setMsg(ok); await load(); await refreshAccount(); } catch (e) { setErr((e as Error).message); }
  };
  const del = (b: { ws: string; name: string }) => {
    const typed = prompt(`Supprimer DÉFINITIVEMENT la base « ${b.name} » du serveur, avec toutes ses données et ses utilisateurs ?\nCe n'est pas récupérable. Tape l'identifiant de la base (${b.ws}) pour confirmer :`);
    if (typed === null) return;
    if (typed.trim() !== b.ws) { setErr('Identifiant incorrect : rien n\'a été supprimé.'); return; }
    void run(() => deleteBaseOnServer(b.ws, typed.trim()), `Base « ${b.name} » supprimée du serveur.`);
  };
  const setRole = (ws: string, m: { email: string; name: string }, role: Role, baseName: string) =>
    run(() => adminSetRole(ws, m.email, m.name, role), `${m.email} : ${roleShort(role)} dans « ${baseName} ».`);
  const remove = (ws: string, userId: string, email: string, baseName: string) => {
    if (!confirm(`Retirer ${email} de la base « ${baseName} » ? Son compte reste, il n'a simplement plus accès à cette base.`)) return;
    void run(() => adminRemoveMember(ws, userId), `${email} retiré de « ${baseName} ».`);
  };
  const ql = q.trim().toLowerCase();

  return (
    <div className="server-admin">
      <div className="toolbar">
        <div className="seg">
          <button type="button" aria-pressed={view === 'bases'} onClick={() => setView('bases')}>Bases ({bases?.length ?? '…'})</button>
          <button type="button" aria-pressed={view === 'comptes'} onClick={() => setView('comptes')}>Comptes ({accounts?.length ?? '…'})</button>
        </div>
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={view === 'bases' ? 'Rechercher une base ou un email' : 'Rechercher un compte'} aria-label="Rechercher (super admin)" />
        <button onClick={() => setCreating(true)}><Icon name="plus" />Nouvelle base</button>
      </div>
      {msg && <p className="avail ok" role="status">{msg}</p>}
      {err && <p className="avail ko" role="alert">{err}</p>}
      <p className="muted" style={{ margin: '4px 0 10px' }}>
        Tu gères les bases du serveur et qui y a accès, avec quels pouvoirs. Le contenu des bases (projets, clients, matériel…) reste invisible ici.
      </p>

      {view === 'bases' && (!bases ? <p className="muted">Chargement…</p> : (
        <table className="list no-sort"><tbody>
          {bases.filter((b) => !ql || b.name.toLowerCase().includes(ql) || b.ws.includes(ql) || (b.members || []).some((m) => m.email.includes(ql))).map((b) => {
            const members = b.members || [];
            const active = members.filter((m) => m.active);
            return [
              <tr key={b.ws} className="click" onClick={() => setOpen(open === b.ws ? null : b.ws)}>
                <td><Icon name={open === b.ws ? 'chevron-down' : 'chevron-right'} /> <strong>{b.name}</strong> <span className="muted">({b.ws})</span>{b.mine && <span className="muted"> · une de tes bases</span>}
                  {b.created && <div className="muted" style={{ fontSize: 12 }}>créée le {new Date(b.created).toLocaleDateString('fr-BE')}</div>}</td>
                <td className="muted">{active.length} compte(s) · {active.filter((m) => m.role === 'admin').map((m) => m.email).join(', ') || 'aucun administrateur'}</td>
                <td style={{ textAlign: 'right' }} onClick={(e) => e.stopPropagation()}>
                  {b.ws !== 'principal' && <button className="danger small" onClick={() => del(b)}><Icon name="trash" />Supprimer du serveur</button>}
                </td>
              </tr>,
              open === b.ws && (
                <tr key={b.ws + '-m'}><td colSpan={3} style={{ background: 'var(--bg-soft, transparent)' }}>
                  <Members base={b} me={me} onRole={(m, r) => setRole(b.ws, m, r, b.name)} onRemove={(m) => remove(b.ws, m.userId, m.email, b.name)}
                    onInvite={(m) => run(() => inviteUser(m.email, b.ws), `Invitation envoyée à ${m.email}.`)}
                    onAdd={(email, name, role) => run(() => adminAddMember(b.ws, email, name, role), `${email} ajouté à « ${b.name} » (${roleShort(role)}) : invitation envoyée.`)} />
                </td></tr>
              ),
            ];
          })}
        </tbody></table>
      ))}

      {view === 'comptes' && (!accounts ? <p className="muted">Chargement…</p> : (
        <table className="list no-sort">
          <thead><tr><th>Compte</th><th>Bases et pouvoirs</th><th></th></tr></thead>
          <tbody>
            {accounts.filter((a) => !ql || a.email.includes(ql) || a.name.toLowerCase().includes(ql)).map((a) => (
              <tr key={a.email}>
                <td><strong>{a.name || a.email}</strong>{a.name && a.name !== a.email && <div className="muted">{a.email}</div>}
                  <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', marginTop: 2 }}>
                    {a.superAdmin && <span className="tag">super admin</span>}
                    {a.mfa && <span className="tag">MFA</span>}
                    {!a.hasAccount && <span className="tag warn">invitation en attente</span>}
                  </div></td>
                <td>
                  {a.bases.length === 0 && <span className="muted">aucune base (page d'accueil seule)</span>}
                  {a.bases.filter((x) => x.active).map((x) => (
                    <div key={x.ws} className="acct-base" style={{ display: 'flex', gap: 6, alignItems: 'center', margin: '2px 0', flexWrap: 'wrap' }}>
                      <span style={{ minWidth: 140 }}>{x.name}</span>
                      <select value={x.role} aria-label={`Rôle de ${a.email} dans ${x.name}`} onChange={(e) => void setRole(x.ws, a, e.target.value as Role, x.name)}>
                        {ROLES.map((r) => <option key={r} value={r}>{roleShort(r)}</option>)}
                      </select>
                      {!(a.superAdmin && x.ws === 'principal') && <button className="ghost small" aria-label={`Retirer ${a.email} de ${x.name}`} title="Retirer de cette base" onClick={() => remove(x.ws, x.userId, a.email, x.name)}><Icon name="x" /></button>}
                    </div>
                  ))}
                </td>
                <td style={{ textAlign: 'right' }}>
                  <AssignBase account={a} bases={bases || []} onAssign={(ws, role) => { const b = bases?.find((x) => x.ws === ws); void run(() => adminAddMember(ws, a.email, a.name, role), `${a.email} ajouté à « ${b?.name || ws} » (${roleShort(role)}).`); }} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ))}

      {creating && <CreateBase onClose={() => setCreating(false)} onDone={(name) => { setCreating(false); void run(async () => undefined, `Base « ${name} » créée : une invitation a été envoyée.`); }} />}
    </div>
  );
}

/** utilisateurs d'une base : rôle, invitation, retrait, ajout par email */
function Members({ base, me, onRole, onRemove, onInvite, onAdd }: {
  base: AdminBase; me: string;
  onRole: (m: AdminMember, r: Role) => void; onRemove: (m: AdminMember) => void; onInvite: (m: AdminMember) => void; onAdd: (email: string, name: string, role: Role) => void;
}) {
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [role, setRole] = useState<Role>('warehouse');
  const members = (base.members || []).filter((m) => m.active);
  return (
    <div>
      {members.length === 0 && <p className="muted">Aucun compte dans cette base.</p>}
      {members.map((m) => (
        <div key={m.userId} className="sa-member">
          <span><strong>{m.name || m.email}</strong>{m.name && m.name !== m.email && <span className="muted"> {m.email}</span>}{m.email === me.toLowerCase() && <span className="muted"> (toi)</span>}
            {!m.hasAccount && <span className="tag warn" style={{ marginLeft: 6 }}>invitation en attente</span>}</span>
          <select value={m.role} onChange={(e) => onRole(m, e.target.value as Role)} aria-label={`Rôle de ${m.email}`}>
            {ROLES.map((r) => <option key={r} value={r}>{roleShort(r)}</option>)}
          </select>
          {!m.hasAccount && <button className="secondary small" onClick={() => onInvite(m)}>Renvoyer l'invitation</button>}
          {!(m.email === me.toLowerCase() && base.ws === 'principal') && <button className="ghost small" aria-label={`Retirer ${m.email}`} title="Retirer de cette base" onClick={() => onRemove(m)}><Icon name="x" /></button>}
        </div>
      ))}
      <form style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 8 }} onSubmit={(e) => { e.preventDefault(); if (!email.trim()) return; onAdd(email.trim(), name.trim(), role); setEmail(''); setName(''); }}>
        <input type="email" required placeholder="Email du compte" value={email} onChange={(e) => setEmail(e.target.value)} aria-label={`Email à ajouter à ${base.name}`} />
        <input placeholder="Nom (facultatif)" value={name} onChange={(e) => setName(e.target.value)} aria-label="Nom" />
        <select value={role} onChange={(e) => setRole(e.target.value as Role)} aria-label="Rôle du nouveau compte">{ROLES.map((r) => <option key={r} value={r}>{roleShort(r)}</option>)}</select>
        <button><Icon name="plus" />Ajouter et inviter</button>
      </form>
    </div>
  );
}

/** attribuer une base (où il n'est pas encore) à un compte */
function AssignBase({ account, bases, onAssign }: { account: AdminAccount; bases: AdminBase[]; onAssign: (ws: string, role: Role) => void }) {
  const has = new Set(account.bases.filter((b) => b.active).map((b) => b.ws));
  const free = bases.filter((b) => !has.has(b.ws));
  const [ws, setWs] = useState('');
  const [role, setRole] = useState<Role>('warehouse');
  if (!free.length) return null;
  return (
    <div style={{ display: 'flex', gap: 4, justifyContent: 'flex-end', flexWrap: 'wrap' }}>
      <select value={ws} onChange={(e) => setWs(e.target.value)} aria-label={`Attribuer une base à ${account.email}`}>
        <option value="">Attribuer une base…</option>
        {free.map((b) => <option key={b.ws} value={b.ws}>{b.name}</option>)}
      </select>
      {ws && <>
        <select value={role} onChange={(e) => setRole(e.target.value as Role)} aria-label="Rôle dans cette base">{ROLES.map((r) => <option key={r} value={r}>{roleShort(r)}</option>)}</select>
        <button className="small" onClick={() => { onAssign(ws, role); setWs(''); }}>Attribuer</button>
      </>}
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
