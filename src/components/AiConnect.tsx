import { useEffect, useState } from 'react';
import { currentWorkspace } from '../db';
import { serverScript } from '../mailer';
import { serverOn } from '../serverAuth';

/*
 * Connecter une IA (Claude, ChatGPT, tout client MCP) à cette base : le serveur FabEvent expose api/mcp.php.
 * Un jeton par IA (lecture seule ou lecture et écriture), créé ici, affiché une seule fois, supprimable.
 */

interface McpToken { id: string; label: string; write: boolean; created: string; by?: string; used?: string | null }

async function call(action: string, body?: Record<string, unknown>): Promise<Record<string, unknown>> {
  const url = serverScript('mcp.php');
  if (!url) throw new Error('Pas de serveur FabEvent configuré (Paramètres › Synchronisation).');
  let r: Response;
  try {
    r = await fetch(`${url}?action=${action}&ws=${encodeURIComponent(currentWorkspace())}`, {
      method: body ? 'POST' : 'GET', credentials: 'include', cache: 'no-store',
      headers: body ? { 'Content-Type': 'application/json' } : undefined, body: body ? JSON.stringify({ ws: currentWorkspace(), ...body }) : undefined,
    });
  } catch { throw new Error('Serveur FabEvent injoignable.'); }
  const j = await r.json().catch(() => ({} as Record<string, unknown>));
  if (r.ok && j.ok) return j;
  if (r.status === 401) throw new Error('Reconnecte-toi au serveur FabEvent.');
  if (j.error === 'role') throw new Error('Réservé aux administrateurs de la base.');
  if (r.status === 404) throw new Error('Le serveur n\'a pas encore le fichier api/mcp.php : dépose-le avec les autres fichiers du serveur.');
  throw new Error(String(j.detail || j.error || `Erreur du serveur (${r.status})`));
}

const when = (s?: string | null) => (s ? new Date(s).toLocaleString('fr-BE', { dateStyle: 'short', timeStyle: 'short' }) : 'jamais');

export function AiConnectCard() {
  const [tokens, setTokens] = useState<McpToken[] | null>(null);
  const [err, setErr] = useState('');
  const [label, setLabel] = useState('Claude');
  const [write, setWrite] = useState(false);
  const [fresh, setFresh] = useState<{ token: string; label: string } | null>(null);
  const [copied, setCopied] = useState('');
  const url = serverScript('mcp.php');

  const load = () => call('tokens').then((j) => { setTokens(j.tokens as McpToken[]); setErr(''); }).catch((e) => setErr((e as Error).message));
  useEffect(() => { if (serverOn()) load(); }, []);

  const copy = (what: string, text: string) => {
    navigator.clipboard?.writeText(text).then(() => { setCopied(what); setTimeout(() => setCopied(''), 2000); }).catch(() => setCopied(''));
  };

  return (
    <div className="card ai-connect">
      <h2>Connecter une IA</h2>
      <p className="muted" style={{ marginTop: 0 }}>
        Une IA (Claude, ChatGPT ou tout outil compatible MCP) peut consulter cette base ({currentWorkspace()}) : projets, matériel et disponibilités,
        planning de l'équipe. Avec un jeton « lecture et écriture », elle peut aussi créer des contacts et des projets, y ajouter du matériel et des postes,
        changer un statut. Ce qu'elle écrit arrive sur tous tes appareils comme une modification de plus. Elle ne voit jamais les mots de passe ni les liens privés.
      </p>
      {!serverOn() ? <p className="info">Il faut ton serveur FabEvent (Paramètres › Synchronisation) : l'IA s'y connecte.</p> : <>
        {fresh && (
          <div className="info ai-fresh">
            <p style={{ marginTop: 0 }}><strong>Jeton « {fresh.label} » créé.</strong> Copie-le maintenant : il ne sera plus jamais affiché.</p>
            <div className="ai-copy">
              <code aria-label="Jeton créé">{fresh.token}</code>
              <button className="secondary small" onClick={() => copy('token', fresh.token)}>{copied === 'token' ? 'Copié' : 'Copier le jeton'}</button>
            </div>
            <p><strong>Claude (claude.ai ou l'app)</strong> : Paramètres › Connecteurs › Ajouter un connecteur personnalisé, nom « FabEvent », adresse :</p>
            <div className="ai-copy">
              <code aria-label="Adresse pour Claude">{`${url}?key=${fresh.token}`}</code>
              <button className="secondary small" onClick={() => copy('url', `${url}?key=${fresh.token}`)}>{copied === 'url' ? 'Copié' : 'Copier l\'adresse'}</button>
            </div>
            <p><strong>Claude Code</strong> (dans un terminal) :</p>
            <div className="ai-copy">
              <code aria-label="Commande Claude Code">{`claude mcp add --transport http fabevent ${url} --header "Authorization: Bearer ${fresh.token}"`}</code>
              <button className="secondary small" onClick={() => copy('cli', `claude mcp add --transport http fabevent ${url} --header "Authorization: Bearer ${fresh.token}"`)}>{copied === 'cli' ? 'Copié' : 'Copier'}</button>
            </div>
            <p className="muted">Autre outil : adresse du serveur MCP <code>{url}</code>, en-tête <code>Authorization: Bearer</code> suivi du jeton (ou l'adresse avec <code>?key=</code>).
              L'adresse avec le jeton donne accès à la base : ne la partage pas.</p>
            <button className="small" onClick={() => setFresh(null)}>J'ai copié, fermer</button>
          </div>
        )}
        <form className="toolbar" onSubmit={async (e) => {
          e.preventDefault();
          setErr('');
          try {
            const j = await call('create', { label, write });
            setFresh({ token: String(j.token), label });
            setLabel('Claude'); setWrite(false);
            load();
          } catch (x) { setErr((x as Error).message); }
        }}>
          <input value={label} onChange={(e) => setLabel(e.target.value)} maxLength={60} required aria-label="Nom du jeton" placeholder="ex. Claude de Nico" />
          <label style={{ display: "inline-flex", alignItems: "center", gap: 6 }}><input type="checkbox" checked={write} onChange={(e) => setWrite(e.target.checked)} /> Lecture et écriture</label>
          <button type="submit">Créer un jeton</button>
        </form>
        {err && <p className="avail ko">{err}</p>}
        {tokens && (tokens.length ? (
          <table className="list ai-tokens">
            <thead><tr><th>Jeton</th><th>Accès</th><th>Créé</th><th>Dernière utilisation</th><th className="no-sort"></th></tr></thead>
            <tbody>
              {tokens.map((t) => (
                <tr key={t.id}>
                  <td>{t.label}{t.by && <div className="muted small">par {t.by}</div>}</td>
                  <td>{t.write ? 'lecture et écriture' : 'lecture seule'}</td>
                  <td>{when(t.created)}</td>
                  <td>{when(t.used)}</td>
                  <td><button className="secondary small danger" aria-label={`Supprimer le jeton ${t.label}`} onClick={async () => {
                    if (!confirm(`Supprimer le jeton « ${t.label} » ? L'IA qui l'utilise n'aura plus accès.`)) return;
                    try { await call('revoke', { id: t.id }); load(); } catch (x) { setErr((x as Error).message); }
                  }}>Supprimer</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : <p className="muted">Aucun jeton : aucune IA n'a accès à cette base.</p>)}
      </>}
    </div>
  );
}
