/**
 * Double authentification (MFA, TOTP) d'un utilisateur : activer (QR code + code de confirmation), réinitialiser, désactiver.
 * Utilisée dans Paramètres → Utilisateurs et dans le menu de l'avatar (« Double authentification »).
 */
import { useState } from 'react';
import { db } from '../db';
import { qrSvg } from '../payment';
import { newTotpSecret, otpauthUri, verifyTotp } from '../totp';
import type { User } from '../types';
import { Field, Modal } from './ui';

export function MfaModal({ user, onClose }: { user: User; onClose: () => void }) {
  const [mfa, setState] = useState({ user, secret: user.totpOn ? '' : user.totpSecret || '', code: '', err: '' });
  const setMfa = (x: typeof mfa | null) => (x ? setState(x) : onClose());
  return (
      <Modal title={`MFA (double authentification) — ${mfa.user.name}`} onClose={() => setMfa(null)}>
        {mfa.user.totpOn && !mfa.secret ? (
          <div className="form">
            <p className="muted">MFA active : à chaque connexion, un code à 6 chiffres est demandé après le mot de passe.</p>
            <div className="form-actions">
              <button type="button" className="secondary" onClick={async () => {
                if (!confirm(`Réinitialiser le MFA de ${mfa.user.name} ? L'ancien code ne fonctionnera plus.`)) return;
                const secret = newTotpSecret();
                await db.users.update(mfa.user.id, { totpSecret: secret, updatedAt: new Date().toISOString() });
                setMfa({ ...mfa, secret });
              }}>Réinitialiser</button>
              <button type="button" className="danger" onClick={async () => {
                if (!confirm(`Désactiver le MFA de ${mfa.user.name} ?`)) return;
                await db.users.update(mfa.user.id, { totpSecret: undefined, totpOn: undefined, updatedAt: new Date().toISOString() });
                setMfa(null);
              }}>Désactiver</button>
              <button type="button" className="secondary" onClick={() => setMfa(null)}>Fermer</button>
            </div>
          </div>
        ) : (
          <form className="form" onSubmit={async (e) => {
            e.preventDefault();
            const err = await (async () => {
              if (!mfa.secret) return 'Génère d’abord un secret.';
              if (!(await verifyTotp(mfa.secret, mfa.code))) return 'Code incorrect.';
              await db.users.update(mfa.user.id, { totpSecret: mfa.secret, totpOn: true, updatedAt: new Date().toISOString() });
              return '';
            })();
            if (err) setMfa({ ...mfa, err });
            else setMfa(null);
          }}>
            <p className="muted">Scanne ce QR code avec ton application d’authentification (Google Authenticator, Microsoft Authenticator, Authy…), puis entre le code affiché pour activer.</p>
            {!mfa.secret && <button type="button" className="secondary" onClick={() => setMfa({ ...mfa, secret: newTotpSecret() })}>Générer un secret</button>}
            {mfa.secret && (
              <>
                <div style={{ display: 'flex', justifyContent: 'center', margin: '8px 0' }} dangerouslySetInnerHTML={{ __html: qrSvg(otpauthUri('FabEvent', mfa.user.email, mfa.secret), 150) }} />
                <p className="muted" style={{ textAlign: 'center' }}>Secret manuel : <code className="mfa-secret">{mfa.secret}</code></p>
                <Field label="Code à 6 chiffres" full><input inputMode="numeric" pattern="[0-9]{6}" maxLength={6} required value={mfa.code} onChange={(e) => setMfa({ ...mfa, code: e.target.value, err: '' })} aria-label="Code de confirmation MFA" /></Field>
              </>
            )}
            {mfa.err && <p className="avail ko field full" style={{ margin: 0 }}>{mfa.err}</p>}
            <div className="form-actions">
              <button type="button" className="secondary" onClick={() => setMfa(null)}>Annuler</button>
              {mfa.secret && <button type="submit">Activer le MFA</button>}
            </div>
          </form>
        )}
      </Modal>
  );
}
