import { useState, type ReactNode } from 'react';
import { recordVersions, type RecordVersion } from '../sync';
import { Icon } from './Icon';

/*
 * Historique des versions d'un enregistrement (gardé par le serveur, voir server/_fabevent.php fe_versions_schema) :
 * chaque version remplacée, et chaque version qu'un appareil a envoyée sans qu'elle soit appliquée, se restaure ici.
 */
export function VersionHistory<T>({ table, id, describe, onRestore }: {
  table: string;
  id: string;
  /** résumé d'une version (statut, heures…) */
  describe: (v: T) => ReactNode;
  onRestore: (v: T) => Promise<void> | void;
}) {
  const [list, setList] = useState<RecordVersion<T>[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const load = async () => {
    setBusy(true); setErr('');
    try { setList((await recordVersions<T>(table, id)).versions.filter((v) => v.data)); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  const when = (s: string) => new Date(s).toLocaleString('fr-BE', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  return (
    <div className="versions">
      {list === null ? (
        <button type="button" className="ghost small" disabled={busy} onClick={() => void load()}><Icon name="clock" />{busy ? 'Chargement…' : 'Versions précédentes'}</button>
      ) : !list.length ? <p className="muted" style={{ margin: 0, fontSize: 13 }}>Aucune version précédente.</p> : (
        <>
          <h3 style={{ margin: '0 0 6px' }}>Versions précédentes</h3>
          <ul className="versions-list">
            {list.map((v) => (
              <li key={v.vid}>
                <div className="versions-main">
                  <strong>{v.kind === 'refusee' ? `Envoyée le ${when(v.at)}, pas appliquée` : `Remplacée le ${when(v.at)}`}</strong>
                  <span className="muted">{describe(v.data)}</span>
                  {v.kind === 'refusee' && <span className="muted">Version d’un appareil en retard : gardée au cas où.</span>}
                </div>
                <button type="button" className="secondary small" disabled={busy} onClick={async () => {
                  if (!confirm('Remettre cette version ? La version actuelle reste dans l’historique.')) return;
                  setBusy(true);
                  try { await onRestore(v.data); setList(null); } finally { setBusy(false); }
                }}>Restaurer</button>
              </li>
            ))}
          </ul>
        </>
      )}
      {err && <p className="error" style={{ margin: '4px 0 0' }}>{err}</p>}
    </div>
  );
}
