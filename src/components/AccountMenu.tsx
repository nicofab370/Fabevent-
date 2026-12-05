/**
 * Menu de l'avatar (barre du haut) : le compte connecté et ses réglages personnels.
 * Mon profil · Changer le mot de passe · Double authentification · Déconnecter mes autres appareils · Se déconnecter.
 */
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { Link } from 'react-router-dom';
import { hashPass, logout, newSalt, verifyUser } from '../auth';
import { currentWorkspace, db, wsMeta } from '../db';
import { knownAccount, knownBases, serverChangePassword, serverLogout, serverLogoutOthers, serverMyPerson, serverOn, type MyPerson } from '../serverAuth';
import { reloadApp, showLoading } from '../splash';
import type { Person, User } from '../types';
import { ROLE_LABELS } from '../types';
import { Icon } from './Icon';
import { MfaModal } from './MfaModal';
import { Field, Modal } from './ui';

export const initials = (name = '') => name.trim().split(/\s+/).slice(0, 2).map((w) => w[0] || '').join('').toUpperCase() || '?';
const roleName = (u: User) => ROLE_LABELS[u.role].split(' (')[0];

export async function signOut() {
  showLoading();
  await serverLogout();
  logout();
  reloadApp();
}

function baseName() {
  const ws = currentWorkspace();
  return knownBases().find((b) => b.ws === ws)?.name || wsMeta(ws).label || ws;
}

/** champs de sa fiche technicien modifiables par lui-même (jamais tarifs ni coûts) */
const PERSON_FIELDS: { k: keyof MyPerson; label: string; type?: string; ph?: string; full?: boolean }[] = [
  { k: 'phone', label: 'Téléphone', type: 'tel' },
  { k: 'email', label: 'Email de contact', type: 'email' },
  { k: 'city', label: 'Ville' },
  { k: 'emergencyContact', label: "Contact d'urgence", ph: 'Nom et téléphone' },
  { k: 'birthDate', label: 'Date de naissance', type: 'date' },
  { k: 'drivingLicense', label: 'Permis', ph: 'B, C, BE…' },
  { k: 'status', label: 'Statut', ph: 'Indépendant, société, salarié…' },
  { k: 'company', label: 'Société' },
  { k: 'vatNumber', label: 'N° TVA / entreprise' },
  { k: 'iban', label: 'IBAN' },
];

function ProfileModal({ me, onClose }: { me: User; onClose: () => void }) {
  const pid = me.personId;
  // sans être administrateur, avec le serveur : sa fiche se lit et s'enregistre par le serveur (l'équipe est réservée à l'administrateur)
  const viaServer = !!pid && serverOn() && me.role !== 'admin';
  const local = useLiveQuery(() => (pid && !viaServer ? db.people.get(pid) : undefined), [pid, viaServer]);
  const [name, setName] = useState(me.name);
  const [person, setPerson] = useState<MyPerson | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!pid) return;
    if (viaServer) serverMyPerson().then((r) => setPerson(r.person)).catch((e) => setMsg({ ok: false, text: (e as Error).message }));
    else if (local && !person) setPerson(Object.fromEntries(PERSON_FIELDS.map(({ k }) => [k, String((local as unknown as Record<string, unknown>)[k] ?? '')]).concat([['name', local.name]])) as MyPerson);
  }, [pid, viaServer, local]); // eslint-disable-line react-hooks/exhaustive-deps
  const set = (k: keyof MyPerson, v: string) => { setPerson({ ...person, [k]: v }); setMsg(null); };
  return (
    <Modal title="Mon profil" onClose={onClose} wide={!!pid}>
      <form className="form profile-form" onSubmit={async (e) => {
        e.preventDefault();
        if (!name.trim()) return;
        setBusy(true);
        try {
          await db.users.update(me.id, { name: name.trim(), updatedAt: new Date().toISOString() });
          let review = false;
          if (pid && person) {
            const clean = Object.fromEntries(Object.entries(person).map(([k, v]) => [k, (v || '').trim()])) as MyPerson;
            if (viaServer) review = (await serverMyPerson(clean)).review;
            else {
              const upd: Record<string, unknown> = { updatedAt: new Date().toISOString() };
              for (const [k, v] of Object.entries(clean)) upd[k] = k === 'name' ? v || name.trim() : v || undefined;
              await db.people.update(pid, upd as Partial<Person>);
            }
          }
          setMsg({ ok: true, text: review ? 'Profil enregistré. Les changements de ta fiche technicien sont envoyés à l\'administrateur, qui les relit.' : 'Profil enregistré.' });
        } catch (err) { setMsg({ ok: false, text: (err as Error).message }); }
        setBusy(false);
      }}>
        <h4 className="field full profile-sec">Mon compte</h4>
        <Field label="Nom affiché"><input value={name} required onChange={(e) => { setName(e.target.value); setMsg(null); }} aria-label="Nom affiché" /></Field>
        <Field label="Email (identifiant de connexion)"><input value={me.email} readOnly disabled /></Field>
        <Field label="Rôle dans cette base" full><input value={`${roleName(me)} · ${baseName()}`} readOnly disabled /></Field>
        <p className="muted field full" style={{ margin: 0 }}>L'email de connexion et le rôle se changent par un administrateur (Paramètres → Bases et utilisateurs).</p>
        {pid && <>
          <h4 className="field full profile-sec">Ma fiche technicien</h4>
          {!person ? <p className="muted field full" style={{ margin: 0 }}>Chargement de ta fiche…</p> : <>
            <Field label="Nom sur les plannings" full><input value={person.name || ''} onChange={(e) => set('name', e.target.value)} aria-label="Nom sur les plannings" /></Field>
            {PERSON_FIELDS.map(({ k, label, type, ph }) => (
              <Field key={k} label={label}><input type={type || 'text'} value={person[k] || ''} placeholder={ph} onChange={(e) => set(k, e.target.value)} aria-label={label} /></Field>
            ))}
            <p className="muted field full" style={{ margin: 0 }}>
              {viaServer ? 'Tes tarifs restent gérés par l\'administrateur ; il relit les changements de ta fiche.' : 'Tes tarifs et le reste de ta fiche se règlent dans '}
              {!viaServer && me.role !== 'subcontractor' && <Link to={'/equipe?p=' + pid} onClick={onClose}>Équipe → ma fiche</Link>}
            </p>
          </>}
        </>}
        {msg && <p className={'avail field full ' + (msg.ok ? 'ok' : 'ko')} style={{ margin: 0 }} role="status">{msg.text}</p>}
        <div className="form-actions">
          <button type="button" className="secondary" onClick={onClose}>Fermer</button>
          <button type="submit" disabled={busy}>Enregistrer</button>
        </div>
      </form>
    </Modal>
  );
}

function PasswordModal({ me, onClose }: { me: User; onClose: () => void }) {
  const [f, setF] = useState({ current: '', next: '', again: '' });
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const server = serverOn();
  return (
    <Modal title="Changer le mot de passe" onClose={onClose}>
      <form className="form" onSubmit={async (e) => {
        e.preventDefault();
        if (f.next.length < 8) return setMsg({ ok: false, text: 'Le nouveau mot de passe doit faire au moins 8 caractères.' });
        if (f.next !== f.again) return setMsg({ ok: false, text: 'Les deux nouveaux mots de passe ne sont pas identiques.' });
        if (f.next === f.current) return setMsg({ ok: false, text: 'Le nouveau mot de passe est identique à l\'actuel.' });
        setBusy(true);
        try {
          if (server) await serverChangePassword(f.current, f.next);
          else {
            if (!(await verifyUser(me.email, f.current))) throw new Error('Mot de passe actuel incorrect.');
            const salt = newSalt();
            await db.users.update(me.id, { salt, passHash: await hashPass(f.next, salt), updatedAt: new Date().toISOString() });
          }
          setF({ current: '', next: '', again: '' });
          setMsg({ ok: true, text: server ? 'Mot de passe changé pour toutes tes bases. Tes autres appareils devront se reconnecter avec le nouveau.' : 'Mot de passe changé.' });
        } catch (err) { setMsg({ ok: false, text: (err as Error).message }); }
        setBusy(false);
      }}>
        <Field label="Mot de passe actuel" full><input type="password" autoComplete="current-password" required value={f.current} onChange={(e) => setF({ ...f, current: e.target.value })} aria-label="Mot de passe actuel" /></Field>
        <Field label="Nouveau mot de passe (8 caractères min.)" full><input type="password" autoComplete="new-password" required minLength={8} maxLength={72} value={f.next} onChange={(e) => setF({ ...f, next: e.target.value })} aria-label="Nouveau mot de passe" /></Field>
        <Field label="Nouveau mot de passe, encore une fois" full><input type="password" autoComplete="new-password" required value={f.again} onChange={(e) => setF({ ...f, again: e.target.value })} aria-label="Confirmer le nouveau mot de passe" /></Field>
        {msg && <p className={'avail field full ' + (msg.ok ? 'ok' : 'ko')} style={{ margin: 0 }} role="status">{msg.text}</p>}
        <div className="form-actions">
          <button type="button" className="secondary" onClick={onClose}>{msg?.ok ? 'Fermer' : 'Annuler'}</button>
          <button type="submit" disabled={busy}>Changer le mot de passe</button>
        </div>
      </form>
    </Modal>
  );
}

export function AccountMenu({ me }: { me: User }) {
  const [open, setOpen] = useState(false);
  const [modal, setModal] = useState<'' | 'profil' | 'mdp' | 'mfa'>('');
  const [note, setNote] = useState('');
  const box = useRef<HTMLDivElement>(null);
  const server = serverOn();
  const account = knownAccount();
  useEffect(() => {
    if (!open) return;
    const click = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', click);
    document.addEventListener('keydown', key);
    return () => { document.removeEventListener('mousedown', click); document.removeEventListener('keydown', key); };
  }, [open]);
  const pick = (m: typeof modal) => { setOpen(false); setNote(''); setModal(m); };
  return (
    <div className="acct" ref={box}>
      <button type="button" className="acct-btn" aria-haspopup="menu" aria-expanded={open} aria-label={`Mon compte : ${me.name}`} title={`${me.name} · ${roleName(me)}`} onClick={() => { setOpen(!open); setNote(''); }}>
        <span className="avatar tb-avatar" aria-hidden="true">{initials(me.name)}</span>
      </button>
      {open && (
        <div className="acct-menu" role="menu">
          <div className="acct-head">
            <span className="avatar" aria-hidden="true">{initials(me.name)}</span>
            <span className="acct-who">
              <strong>{me.name}</strong>
              <small>{me.email}</small>
              <small>{roleName(me)} · {baseName()}{account?.superAdmin ? ' · administrateur du serveur' : ''}</small>
            </span>
          </div>
          <button type="button" role="menuitem" onClick={() => pick('profil')}><Icon name="user" />Mon profil</button>
          <button type="button" role="menuitem" onClick={() => pick('mdp')}><Icon name="lock" />Changer le mot de passe</button>
          <button type="button" role="menuitem" onClick={() => pick('mfa')}><Icon name="shield" />Double authentification<span className="acct-state">{me.totpOn ? 'active' : 'non'}</span></button>
          {server && <button type="button" role="menuitem" onClick={async () => {
            if (!confirm('Déconnecter tes autres appareils (téléphone, autre ordinateur…) ? Celui-ci reste connecté.')) return;
            try { const n = await serverLogoutOthers(); setNote(n ? `${n} session(s) fermée(s) sur tes autres appareils.` : 'Aucun autre appareil connecté.'); }
            catch (e) { setNote((e as Error).message); }
          }}><Icon name="devices" />Déconnecter mes autres appareils</button>}
          {note && <p className="acct-note" role="status">{note}</p>}
          <hr />
          <button type="button" role="menuitem" className="acct-out" onClick={() => void signOut()}><Icon name="logout" />Se déconnecter</button>
        </div>
      )}
      {/* fenêtres ouvertes sur la page entière : la barre du haut (flou d'arrière-plan) les enfermerait sinon */}
      {modal && createPortal(<>
        {modal === 'profil' && <ProfileModal me={me} onClose={() => setModal('')} />}
        {modal === 'mdp' && <PasswordModal me={me} onClose={() => setModal('')} />}
        {modal === 'mfa' && <MfaModal user={me} onClose={() => setModal('')} />}
      </>, document.body)}
    </div>
  );
}
