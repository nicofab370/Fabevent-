import { useState } from 'react';
import { logout } from '../auth';
import { goToAccountBase, refreshAccount, serverLogout, type Account } from '../serverAuth';
import { Icon } from './Icon';
import { ServerAdmin } from './ServerAdmin';
import { reloadApp, showLoading } from '../splash';

/**
 * Accueil d'un compte sans aucune base attribuée : rien à ouvrir pour l'instant. Dès qu'un administrateur
 * l'ajoute à une base (avec son email), elle s'ouvre d'elle-même. L'administrateur du serveur y gère les bases.
 */
export function AccountHome({ account }: { account: Account | null }) {
  const [checking, setChecking] = useState(false);
  const [none, setNone] = useState(false);
  const who = account?.name || '';
  return (
    <div className="login-bg account-home">
      <div className="card login-card" style={{ maxWidth: account?.superAdmin ? 760 : 460 }}>
        <h1 style={{ margin: '0 0 4px' }}>Fab<span style={{ color: 'var(--accent, #d97706)' }}>Event</span></h1>
        <p style={{ marginTop: 0 }}>Bonjour{who ? ` ${who.split(' ')[0]}` : ''},</p>
        {account?.superAdmin ? <p className="muted">
          Tu es le super admin de ce serveur. Aucune base ne t'est attribuée pour l'instant : crée une base ci-dessous
          en l'attribuant à ton adresse <strong>{account.email}</strong>, puis « Vérifier à nouveau » pour l'ouvrir.
        </p> : <p className="muted">
          Aucune base ne t'est encore attribuée. Demande à l'administrateur de t'ajouter avec ton adresse
          {account?.email ? <> <strong>{account.email}</strong></> : null} : la base apparaîtra ici d'elle-même.
        </p>}
        {none && <p className="avail ko" role="status">Toujours aucune base pour ce compte.</p>}
        <div className="form-actions" style={{ justifyContent: 'flex-start' }}>
          <button disabled={checking} onClick={async () => { setChecking(true); setNone(false); await refreshAccount(); if (!goToAccountBase()) setNone(true); setChecking(false); }}><Icon name="reset" />{checking ? '…' : 'Vérifier à nouveau'}</button>
          <button className="secondary" onClick={async () => { showLoading(); await serverLogout(); logout(); reloadApp(); }}>Se déconnecter</button>
        </div>
        {account?.superAdmin && (
          <>
            <h2 style={{ marginTop: 20 }}>Bases du serveur</h2>
            <ServerAdmin me={account.email} />
          </>
        )}
      </div>
    </div>
  );
}
