import { useEffect, useState } from 'react';
import { createUser, hasUsers, sessionUserId, setSession, verifyUser } from '../auth';
import { db } from '../db';
import { baseDeletedOnServer, clearLoginRequest, goToAccountBase, knownAccount, serverLogin, serverRecover, serverResume, serverOn, serverSetup, serverStatus, type AuthError, type ServerStatus } from '../serverAuth';
import { AccountHome } from './AccountHome';
import { Field } from './ui';
import { oauthAvailable, oauthLogin, OAUTH_PROVIDERS } from '../oauth';
import { verifyTotp } from '../totp';
import { serverScript } from '../mailer';
import type { User } from '../types';
import { reloadApp, Splash } from '../splash';

/**
 * Écran de verrouillage : si la base a des comptes (sur l'appareil ou sur le serveur FabEvent), il faut se connecter ;
 * sinon (premier lancement), on crée le compte administrateur.
 * Avec un serveur, la connexion passe par lui (api/auth.php : session de 60 jours) ; hors ligne, par les comptes gardés sur l'appareil.
 * Avec MFA activé, un code TOTP (application d'authentification) est demandé après le mot de passe.
 * Les boutons Google / Microsoft / Apple n'apparaissent que si un serveur oauth.php est configuré.
 */
export function Login() {
  const anyLocal = hasUsers();
  /** état du serveur FabEvent pour cette base (undefined = vérification, null = pas de serveur / injoignable) */
  const [srv, setSrv] = useState<ServerStatus | null | undefined>(serverOn() ? undefined : null);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [pass, setPass] = useState('');
  const [pass2, setPass2] = useState('');
  const [setupCode, setSetupCode] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  /** étape MFA : par le serveur (email + mot de passe renvoyés avec le code) ou sur l'appareil (compte local) */
  const [mfa, setMfa] = useState<{ server: boolean; email: string; pass: string; local?: User; setup?: boolean } | null>(null);
  const [code, setCode] = useState('');
  const [forgot, setForgot] = useState(false);
  /** secours sans email : code d'installation + nouveau mot de passe */
  const [byCode, setByCode] = useState(false);
  const [rCode, setRCode] = useState('');
  const [rPass, setRPass] = useState('');
  const [rPass2, setRPass2] = useState('');
  const [fEmail, setFEmail] = useState('');
  const [fMsg, setFMsg] = useState('');
  const [fErr, setFErr] = useState('');
  const [fBusy, setFBusy] = useState(false);
  /** compte connecté au serveur, sans aucune base attribuée : accueil simple */
  const [noBase, setNoBase] = useState(false);
  /** serveur avec des comptes mais base sans utilisateur : créer quand même son premier compte (code d'installation) */
  const [create, setCreate] = useState(false);
  /** connexion faite : l'application se recharge (écran de chargement, pas de formulaire entrevu) */
  const [leaving, setLeaving] = useState(false);

  useEffect(() => {
    let resumeTimer = 0;
    // déjà connecté au serveur dans ce navigateur (ex. base ouverte depuis le sélecteur) : on entre directement
    if (serverOn()) serverStatus().then(async (s) => {
      if (s?.deleted) {
        if (await baseDeletedOnServer()) return;
        // plus aucune base : le compte connecté voit l'accueil (super admin : créer une base), sinon on se connecte
        if (s.account) { setNoBase(true); return; }
        setSrv({ ...s, users: false, setup: null, accounts: true });
        return;
      }
      const u = await serverResume(s).catch(() => null);
      if (u?.active) {
        // session déjà valable : le compte est maintenant sur l'appareil, l'application s'ouvre d'elle-même
        // (sans rechargement) ; rechargement seulement si elle ne s'est pas ouverte
        setLeaving(true); setSession(u.id); clearLoginRequest();
        resumeTimer = window.setTimeout(reloadApp, 2000);
        return;
      }
      // compte déjà connecté, mais pas dans cette base : une de ses bases, ou l'accueil s'il n'en a aucune
      if (s?.account) { if (goToAccountBase()) setLeaving(true); else setNoBase(true); return; }
      setSrv(s);
    });
    // reconnexion : l'email du compte ouvert sur cet appareil est déjà rempli
    const id = sessionUserId();
    if (id) db.users.get(id).then((u) => { if (u) setEmail((e) => e || u.email); });
    return () => clearTimeout(resumeTimer);
  }, []);

  /** la base a des comptes (sur l'appareil ou sur le serveur) : on se connecte ; sinon on crée l'administrateur */
  const any = anyLocal === true || !!srv?.users || (!!srv?.accounts && !create);
  /** cette base n'a encore aucun compte sur le serveur, mais le serveur en a (ex. super admin, toutes les bases supprimées) */
  const accountOnly = !!srv?.accounts && !srv?.users && anyLocal !== true;
  const needCode = srv?.setup === 'code';
  const reachable = !!srv;
  /** le code d'installation est demandé : création du premier compte de la base */
  const showCode = reachable && needCode && !srv?.users && (!any || anyLocal === true);

  const open = (u: User) => { setLeaving(true); setSession(u.id); clearLoginRequest(); reloadApp(); };
  /** connecté au compte : la base ouverte s'il y a un compte, sinon une de ses bases, sinon l'accueil */
  const enter = (u: User | null) => { if (u) return open(u); clearLoginRequest(); if (goToAccountBase()) setLeaving(true); else setNoBase(true); };

  /** Demande un lien de réinitialisation par email (serveur public.php à côté de sync.php). */
  const requestReset = async () => {
    setFMsg(''); setFErr(''); setFBusy(true);
    try {
      const url = serverScript('public.php');
      if (!url) {
        setFErr('Pas de serveur FabEvent sur cet appareil : demande à un administrateur de redéfinir ton mot de passe (Paramètres → Utilisateurs → « Mot de passe… »).');
        return;
      }
      let r: Response;
      try {
        r = await fetch(url + '?action=reset_request', { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: fEmail }) });
      } catch {
        setFErr('Serveur injoignable (hors ligne ?). Réessaie plus tard, ou demande à un administrateur de redéfinir ton mot de passe.');
        return;
      }
      const j = await r.json().catch(() => ({} as Record<string, unknown>));
      if (r.ok && j.ok) setFMsg('Si un compte existe avec cet email, un lien de réinitialisation vient d’être envoyé (valable 2 h, une seule fois). Pense aux spams.');
      else if (j.error === 'mail_failed') setFErr('Le serveur n’a pas pu envoyer l’email (' + String(j.detail || 'envoi indisponible') + '). Contacte ton administrateur.');
      else setFErr('Demande impossible pour l’instant (' + String(j.detail || j.error || r.status) + ').');
    } finally { setFBusy(false); }
  };

  /** Nouveau mot de passe avec le code d'installation, puis connexion directe. */
  const recoverByCode = async () => {
    setFMsg(''); setFErr('');
    if (rPass.length < 8) return setFErr('Mot de passe : 8 caractères minimum.');
    if (rPass !== rPass2) return setFErr('Les deux mots de passe ne correspondent pas.');
    setFBusy(true);
    try {
      await serverRecover(fEmail, rCode, rPass);
      try { enter(await serverLogin(fEmail, rPass)); }
      catch (e2) {
        if ((e2 as AuthError).kind === 'mfa') { setForgot(false); setEmail(fEmail); setPass(rPass); setMfa({ server: true, email: fEmail, pass: rPass }); setCode(''); }
        else setFMsg('Mot de passe changé : connecte-toi avec lui.');
      }
    } catch (e2) { setFErr((e2 as Error).message); } finally { setFBusy(false); }
  };

  /** Compte vérifié sur l'appareil : s'il n'existe pas encore sur le serveur, il y devient le premier administrateur. */
  const finishLocal = async (u: User, setup: boolean) => {
    if (setup) {
      if (u.role !== 'admin') throw new Error('Cette base n’a pas encore de compte sur le serveur : un administrateur doit se connecter en premier sur cet appareil.');
      await serverSetup(u, setupCode);
    }
    open(u);
  };

  /** Connexion avec le mot de passe sur l'appareil seulement (hors ligne, ou base sans serveur). */
  const loginLocal = async (setup: boolean) => {
    const u = await verifyUser(email, pass);
    if (!u) return setErr('Email ou mot de passe incorrect.');
    if (u.totpOn && u.totpSecret) { setMfa({ server: false, email, pass, local: u, setup }); setCode(''); return; }
    await finishLocal(u, setup);
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr('');
    setBusy(true);
    try {
      if (any) {
        if (!reachable) return await loginLocal(false);
        const firstHere = async () => { // comptes sur l'appareil, pas encore sur le serveur : ce compte y devient le premier
          if (needCode && !setupCode.trim()) return setErr('Indique le code d’installation (voir ci-dessous).');
          return await loginLocal(true);
        };
        if (!srv?.users && !srv?.accounts) return await firstHere();
        try { enter(await serverLogin(email, pass)); }
        catch (e2) {
          const k = (e2 as AuthError).kind;
          if (k === 'mfa') { setMfa({ server: true, email, pass }); setCode(''); }
          else if (k === 'offline') await loginLocal(false);
          else if (k === 'bad' && !srv?.users && anyLocal === true) await firstHere();
          else setErr((e2 as Error).message);
        }
      } else {
        if (!name.trim()) return setErr('Indique ton nom.');
        if (pass.length < 8) return setErr('Mot de passe : 8 caractères minimum.');
        if (pass !== pass2) return setErr('Les deux mots de passe ne correspondent pas.');
        if (reachable && needCode && !setupCode.trim()) return setErr('Indique le code d’installation (voir ci-dessous).');
        const u = await createUser(name, email, pass, 'admin');
        await finishLocal(u, reachable);
      }
    } catch (e2) { setErr((e2 as Error).message); } finally { setBusy(false); }
  };

  const submitMfa = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!mfa) return;
    setErr('');
    setBusy(true);
    try {
      if (mfa.server) enter(await serverLogin(mfa.email, mfa.pass, code));
      else if (mfa.local?.totpSecret && await verifyTotp(mfa.local.totpSecret, code)) await finishLocal(mfa.local, !!mfa.setup);
      else setErr('Code incorrect : vérifie l’heure de ton téléphone.');
    } catch (e2) { setErr((e2 as Error).message); } finally { setBusy(false); }
  };

  const withProvider = async (provider: typeof OAUTH_PROVIDERS[number]['id']) => {
    setErr('');
    setBusy(true);
    try {
      const u = await oauthLogin(provider);
      if (u.totpOn && u.totpSecret) { setMfa({ server: false, email: u.email, pass: '', local: u }); setCode(''); setBusy(false); } // MFA aussi après OAuth
      else open(u);
    } catch (e2) { setErr((e2 as Error).message); setBusy(false); }
  };

  // compte connecté sans aucune base : son accueil (super admin : créer une base), avant tout écran de chargement
  if (noBase && !leaving) return <AccountHome account={knownAccount()} />;
  if (leaving || srv === undefined) return <Splash />;

  return (
    <div className="login-bg">
      <form className="card login-card" onSubmit={mfa ? submitMfa : submit}>
        <h1 style={{ margin: '0 0 4px' }}>Fab<span style={{ color: 'var(--accent, #d97706)' }}>Event</span></h1>
        <p className="muted" style={{ marginTop: 0 }}>
          {srv === undefined ? 'Vérification du serveur FabEvent…'
            : mfa ? `Saisis le code à 6 chiffres de ton application d’authentification (${mfa.email}).`
            : accountOnly && any ? 'Aucun compte dans cette base : connecte-toi avec ton compte FabEvent (super admin : celui défini dans api/fabevent-config.php) pour ouvrir ou créer une base.'
            : any ? 'Connecte-toi avec ton compte FabEvent.'
            : 'Première utilisation : crée le compte administrateur de cette base.'}
        </p>
        <div className="form">
          {!any && !mfa && <Field label="Nom" full><input autoFocus value={name} onChange={(e) => setName(e.target.value)} aria-label="Nom" /></Field>}
          {!mfa && <Field label="Email" full><input type="email" required autoFocus={!!any} value={email} onChange={(e) => setEmail(e.target.value)} aria-label="Email" readOnly={busy && !!mfa} /></Field>}
          {!mfa && <Field label="Mot de passe" full><input type="password" required value={pass} onChange={(e) => setPass(e.target.value)} aria-label="Mot de passe" /></Field>}
          {!any && !mfa && <Field label="Répéter le mot de passe" full><input type="password" required value={pass2} onChange={(e) => setPass2(e.target.value)} aria-label="Répéter le mot de passe" /></Field>}
          {mfa && <Field label="Code à 6 chiffres" full><input inputMode="numeric" autoFocus pattern="[0-9]{6}" maxLength={6} required value={code} onChange={(e) => setCode(e.target.value)} aria-label="Code MFA à 6 chiffres" style={{ fontSize: 22, letterSpacing: 4, textAlign: 'center' }} /></Field>}
          {!mfa && showCode && (
            <Field label="Code d’installation" full>
              <input value={setupCode} onChange={(e) => setSetupCode(e.target.value.toUpperCase())} aria-label="Code d’installation" placeholder="10 lettres et chiffres" autoComplete="off" />
            </Field>
          )}
          {!mfa && showCode && <p className="muted field full" style={{ margin: 0, fontSize: 12 }}>Le serveur contient déjà des données : pour créer le premier compte, il faut le code d’installation. Soit celui du fichier <code>code-installation.txt</code> (dossier de données de FabEvent, voir <code>api/diag.php</code>), soit celui que tu choisis dans <code>api/fabevent-config.php</code> (<code>'setup_code' =&gt; '…'</code>, déposé par FTP).</p>}
          {serverOn() && srv === null && <p className="muted field full" style={{ margin: 0, fontSize: 12 }}>Serveur FabEvent injoignable : connexion sur cet appareil uniquement ; la synchronisation reprendra après une connexion en ligne.</p>}
          {err && <p className="avail ko field full" style={{ margin: 0 }}>{err}</p>}
          <div className="form-actions">
            <button type="submit" disabled={busy || srv === undefined}>{busy ? '…' : mfa ? 'Vérifier le code' : any ? 'Se connecter' : 'Créer le compte administrateur'}</button>
            {mfa && <button type="button" className="secondary" onClick={() => { setMfa(null); setCode(''); setErr(''); }}>Retour</button>}
          </div>
          {accountOnly && !mfa && !srv?.deleted && (
            <p style={{ textAlign: 'center', margin: '12px 0 0' }}>
              <button type="button" className="ghost small" onClick={() => { setCreate(!create); setErr(''); }}>{create ? 'J’ai déjà un compte : me connecter' : 'Créer le premier compte de cette base (code d’installation)'}</button>
            </p>
          )}
          {any && !mfa && !forgot && (
            <p style={{ textAlign: 'center', margin: '12px 0 0' }}>
              <button type="button" className="secondary small" title="Un lien de réinitialisation (valable 2 h) est envoyé par email si un serveur FabEvent est configuré" onClick={() => { setForgot(true); setFEmail(email); setFMsg(''); setFErr(''); }}>Mot de passe oublié ?</button>
            </p>
          )}
          {any && !mfa && forgot && (
            <div className="info" style={{ marginTop: 12 }}>
              <p className="muted" style={{ margin: '0 0 8px' }}>Indique l’email de ton compte : un lien de réinitialisation (valable 2 h, une seule fois) est envoyé par le serveur FabEvent, s’il est configuré.</p>
              <Field label="Email du compte" full><input type="email" required value={fEmail} onChange={(e) => setFEmail(e.target.value)} aria-label="Email du compte pour la réinitialisation" /></Field>
              {byCode && <>
                <p className="muted" style={{ margin: '8px 0' }}>Sans email : saisis le <b>code d’installation</b> (<code>'setup_code'</code> du fichier <code>api/fabevent-config.php</code>, lisible par FTP) et ton nouveau mot de passe. Il s’applique à ce compte dans toutes les bases.</p>
                <Field label="Code d’installation" full><input value={rCode} onChange={(e) => setRCode(e.target.value.toUpperCase())} autoComplete="off" aria-label="Code d’installation pour la réinitialisation" /></Field>
                <Field label="Nouveau mot de passe" full><input type="password" value={rPass} onChange={(e) => setRPass(e.target.value)} autoComplete="new-password" aria-label="Nouveau mot de passe" /></Field>
                <Field label="Répéter le nouveau mot de passe" full><input type="password" value={rPass2} onChange={(e) => setRPass2(e.target.value)} autoComplete="new-password" aria-label="Répéter le nouveau mot de passe" /></Field>
              </>}
              {fMsg && <p className="avail ok" style={{ margin: '8px 0' }}>{fMsg}</p>}
              {fErr && <p className="avail ko" style={{ margin: '8px 0' }}>{fErr}</p>}
              <div className="form-actions">
                {byCode
                  ? <button type="button" disabled={fBusy} onClick={recoverByCode}>{fBusy ? '…' : 'Changer le mot de passe'}</button>
                  : <button type="button" disabled={fBusy} onClick={requestReset}>{fBusy ? '…' : 'Envoyer le lien de réinitialisation'}</button>}
                <button type="button" className="secondary" onClick={() => { setForgot(false); setByCode(false); }}>Retour</button>
              </div>
              {serverOn() && <p style={{ margin: '8px 0 0', fontSize: 13 }}><button type="button" className="ghost small" onClick={() => { setByCode(!byCode); setFMsg(''); setFErr(''); }}>{byCode ? 'Recevoir plutôt un lien par email' : 'Pas reçu l’email ? Utiliser le code d’installation'}</button></p>}
            </div>
          )}
          {any && !mfa && oauthAvailable() && (
            <>
              <div className="muted" style={{ textAlign: 'center', margin: '10px 0 4px', fontSize: 11 }}>ou</div>
              <div className="oauth-btns">
                {OAUTH_PROVIDERS.map((p) => (
                  <button key={p.id} type="button" className="secondary oauth-btn" disabled={busy} onClick={() => withProvider(p.id)} aria-label={`Se connecter avec ${p.label}`}>
                    {p.label}
                  </button>
                ))}
              </div>
            </>
          )}
        </div>
      </form>
    </div>
  );
}
