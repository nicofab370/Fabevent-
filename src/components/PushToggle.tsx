import { useEffect, useState } from 'react';
import { cleanDeadSubscriptions, currentSubscription, disablePush, enablePush, pushInfo, pushSupport, removeSubscription, sendTestPush } from '../push';
import { useSettings } from './ui';

/**
 * Notifications sur cet appareil (rappels « prestation à compléter », même FabEvent fermé) :
 * activer / désactiver, envoyer un test, liste des appareils abonnés.
 * Les rappels sont envoyés par la tâche planifiée du serveur (api/prestations-cron.php, voir docs/deploiement-fabri.md).
 */
export default function PushToggle() {
  const settings = useSettings();
  const subs = settings.presta?.pushSubscriptions || [];
  const [mine, setMine] = useState<string | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [cronAt, setCronAt] = useState<string | null>(null);
  const [mailError, setMailError] = useState<{ at: string; to?: string; error: string }>();
  const support = pushSupport();

  useEffect(() => {
    let off = false;
    void currentSubscription().then((s) => { if (!off) setMine(s?.endpoint ?? null); }).catch(() => { if (!off) setMine(null); });
    // abonnements expirés (vus par le serveur) retirés des réglages ; état de la tâche planifiée
    void pushInfo().then((i) => { if (off || !i) return; setCronAt(i.cronAt); setMailError(i.mailError); void cleanDeadSubscriptions(i.dead); });
    return () => { off = true; };
  }, []);

  const run = async (f: () => Promise<string>) => {
    setBusy(true); setMsg(null);
    try { setMsg({ ok: true, text: await f() }); } catch (e) { setMsg({ ok: false, text: (e as Error).message }); }
    setBusy(false);
  };
  const on = !!mine && subs.some((s) => s.endpoint === mine);

  return (
    <div className="push-toggle">
      {!support.ok ? <p className="info">{support.reason}</p> : <>
        <p style={{ marginTop: 0 }}>
          {on ? <><strong>Notifications activées sur cet appareil.</strong> Tu seras prévenu à la fin de chaque presta, même FabEvent fermé.</>
            : 'Reçois un rappel sur cet appareil à la fin de chaque presta (même FabEvent fermé), avec un lien direct vers le formulaire.'}
        </p>
        <div className="toolbar">
          {!on && <button disabled={busy || mine === undefined} onClick={() => run(async () => {
            await enablePush();
            setMine((await currentSubscription())?.endpoint ?? null);
            return 'Notifications activées sur cet appareil.';
          })}>Activer les notifications sur cet appareil</button>}
          {on && <button className="secondary" disabled={busy} onClick={() => run(async () => {
            await disablePush(); setMine(null);
            return 'Notifications désactivées sur cet appareil.';
          })}>Désactiver</button>}
          {subs.length > 0 && <button className="secondary" disabled={busy} onClick={() => run(async () => {
            const r = await sendTestPush();
            if (!r.total) return 'Aucun appareil abonné sur le serveur pour l’instant (synchronisation en attente ?).';
            return `Test envoyé à ${r.sent} appareil${r.sent > 1 ? 's' : ''} sur ${r.total}${r.dead ? ` (${r.dead} abonnement expiré retiré)` : ''}${r.failed ? ` — ${r.failed} échec${r.failed > 1 ? 's' : ''}` : ''}.`;
          })}>Envoyer un test</button>}
        </div>
      </>}
      {msg && <p className={msg.ok ? 'avail ok' : 'avail ko'} role="status">{msg.text}</p>}
      {subs.length > 0 && (
        <ul className="muted small" style={{ margin: '8px 0 0', paddingLeft: 18 }}>
          {subs.map((s) => (
            <li key={s.endpoint}>
              {s.device || 'Appareil'}{s.endpoint === mine ? ' (cet appareil)' : ''} — depuis le {new Date(s.createdAt).toLocaleDateString('fr-BE')}
              {s.endpoint !== mine && <> · <button type="button" className="link-btn" onClick={() => void removeSubscription(s.endpoint)}>retirer</button></>}
            </li>
          ))}
        </ul>
      )}
      {cronAt === '' && support.ok && (
        <p className="muted small">La tâche planifiée du serveur (api/cron-ovh.php chez OVH, ou api/prestations-cron.php) n’a encore jamais tourné :
          sans elle, les rappels n’arrivent que quand FabEvent est ouvert. Voir docs/deploiement-fabri.md.</p>
      )}
      {!!cronAt && <p className="muted small">Rappels envoyés par le serveur, même FabEvent fermé. Dernier passage : {new Date(cronAt).toLocaleString('fr-BE', { dateStyle: 'short', timeStyle: 'short' })}.</p>}
      {mailError && (
        <p className="fc-warn small" role="alert">
          Les rappels par mail ne partent pas depuis le serveur{mailError.to ? ` (vers ${mailError.to})` : ''}, dernier essai le {new Date(mailError.at).toLocaleString('fr-BE', { dateStyle: 'short', timeStyle: 'short' })} :
          « {mailError.error} ». Les notifications sur les appareils partent quand même. Vérifie l’envoi des mails du serveur (api/mail-config.php, SMTP).
        </p>
      )}
    </div>
  );
}
