import { useLiveQuery } from 'dexie-react-hooks';
import { reassignOwner } from '../ownerAssign';
import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAvailability } from '../data';
import { db, getSettings } from '../db';
import { ownedQty, stockLots, lotsText } from '../lots';
import type { Equipment, EquipmentOwner, OwnerBlock } from '../types';
import { newToken, serverScript } from '../mailer';
import { publishOwnerPortals } from '../ownerPortal';
import { fmtRange, lineDays, lineTotal, money, save, toLocalInput } from '../utils';
import { Empty, Field, Modal, PageHead, useSettings } from '../components/ui';
import { Icon } from '../components/Icon';
import { useFilter } from '../filterMemory';

/**
 * Matériel des propriétaires : ce qui est à eux (et où), leurs dates bloquées (ils utilisent leur
 * matériel : indisponible pour mes projets), et quand mes projets ont besoin de leur matériel.
 * Mon matériel est toujours pris en premier ; un propriétaire ne bloque que son propre matériel.
 */
export default function Owners() {
  const settings = useSettings();
  const av = useAvailability();
  const owners = settings.owners || [];
  const [sel, setSel] = useFilter('proprietaires.owner', '');
  const owner = owners.find((o) => o.id === sel) || owners[0];
  const blocks = (useLiveQuery(() => db.ownerBlocks.toArray(), []) || []).filter((b) => b.ownerId === owner?.id).sort((a, b) => b.start.localeCompare(a.start));
  const projects = useLiveQuery(() => db.projects.toArray(), []) || [];
  const [blocking, setBlocking] = useState<Partial<OwnerBlock> | null>(null);
  const [period, setPeriod] = useFilter<'avenir' | 'annee' | 'tout'>('proprietaires.period', 'avenir');
  // changer de propriétaire en une fois
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [target, setTarget] = useState('');
  const [done, setDone] = useState('');
  useEffect(() => { setPicked(new Set()); setTarget(''); setDone(''); }, [owner?.id]);

  // son matériel : articles dont il possède des pièces / unités
  const gear = useMemo(() => {
    if (!owner) return [];
    return av.equipment.filter((e) => !e.archived).map((e) => {
      const lots = stockLots(e, av.units, av.depots);
      return { e, lots, his: ownedQty(lots, owner.id), mine: ownedQty(lots) };
    }).filter((x) => x.his > 0).sort((a, b) => a.e.name.localeCompare(b.e.name, 'fr'));
  }, [owner, av.equipment, av.units, av.depots]);

  // mes projets qui ont besoin de son matériel : au-delà de mon stock (et de celui des propriétaires avant lui)
  const uses = useMemo(() => {
    if (!owner) return [];
    const idx = owners.findIndex((o) => o.id === owner.id);
    const byEq = new Map(gear.map((g) => [g.e.id, g]));
    const subMap = new Map(av.subs.map((s) => [s.id, s]));
    const pMap = new Map(projects.map((p) => [p.id, p]));
    const now = toLocalInput(new Date());
    const yearAgo = toLocalInput(new Date(Date.now() - 365 * 86400000));
    const out: { projectId: string; name: string; when: string; start: string; e: Equipment; qty: number; his: number; share: number }[] = [];
    for (const l of av.lines) {
      const g = l.equipmentId ? byEq.get(l.equipmentId) : undefined;
      const sp = subMap.get(l.subprojectId);
      if (!g || !sp || l.optional || sp.status === 'annule') continue;
      if (period === 'avenir' && sp.end < now) continue;
      if (period === 'annee' && sp.end < yearAgo) continue;
      const before = g.mine + owners.slice(0, idx).reduce((a, o) => a + ownedQty(g.lots, o.id), 0);
      const his = Math.min(g.his, Math.max(0, l.qty - before));
      if (!his) continue;
      const p = pMap.get(sp.projectId);
      const perPiece = g.e.kind === 'vente';
      const total = lineTotal(l, lineDays(l, sp), settings, perPiece, g.e.factorGroupId);
      out.push({ projectId: sp.projectId, name: p ? `${p.number} ${p.name}` : '?', when: fmtRange(sp.start, sp.end), start: sp.start, e: g.e, qty: l.qty, his, share: l.qty ? (total * his) / l.qty : 0 });
    }
    return out.sort((a, b) => a.start.localeCompare(b.start));
  }, [owner, owners, gear, av.lines, av.subs, projects, period, settings]);

  if (!owners.length) return (
    <>
      <PageHead title="Matériel des propriétaires" />
      <div className="card"><Empty>Aucun propriétaire pour l'instant. Ajoute dans <Link to="/parametres">Paramètres › Propriétaires du matériel</Link> les personnes ou sociétés dont tu gères le matériel, puis indique sur la fiche de chaque article combien sont à eux.</Empty></div>
    </>
  );

  return (
    <>
      <PageHead title="Matériel des propriétaires">
        <button onClick={() => setBlocking({ ownerId: owner.id, start: toLocalInput(new Date()), end: toLocalInput(new Date(Date.now() + 86400000)), lines: [] })} disabled={!gear.length}><Icon name="calendar" />Bloquer son matériel</button>
      </PageHead>
      {owners.length > 1 && (
        <div className="seg" role="tablist" aria-label="Propriétaire" style={{ marginBottom: 12 }}>
          {owners.map((o) => <button key={o.id} type="button" aria-pressed={o.id === owner.id} onClick={() => setSel(o.id)}>{o.name}</button>)}
        </div>
      )}
      <OwnerLink owner={owner} owners={owners} />
      <div className="grid">
        <div className="card">
          <h2>Matériel de {owner.name}</h2>
          {!gear.length ? <Empty>Aucun article n'est encore à {owner.name}. Sur la fiche d'un article, ajoute un lot « à {owner.name} » (ou choisis le propriétaire de chaque unité).</Empty> : (
            <>
            <table className="list no-sort">
              <thead><tr>
                <th style={{ width: 28 }}><input type="checkbox" aria-label="Tout sélectionner" checked={picked.size > 0 && picked.size === gear.length} onChange={(e) => setPicked(e.target.checked ? new Set(gear.map((g) => g.e.id)) : new Set())} /></th>
                <th>Article</th><th className="n">À lui</th><th>Où</th></tr></thead>
              <tbody>{gear.map((g) => (
                <tr key={g.e.id}><td><input type="checkbox" aria-label={`Sélectionner ${g.e.name}`} checked={picked.has(g.e.id)} onChange={(e) => setPicked((x) => { const n = new Set(x); if (e.target.checked) n.add(g.e.id); else n.delete(g.e.id); return n; })} /></td>
                  <td><Link to={'/materiel/' + g.e.id}>{g.e.name}</Link></td><td className="n">{g.his}</td>
                  <td className="muted">{lotsText(g.lots.filter((l) => l.ownerId === owner.id).map((l) => ({ ...l, ownerId: undefined })), av.depots)}</td></tr>
              ))}</tbody>
            </table>
            {picked.size > 0 && (
              <div className="toolbar owner-batch" style={{ marginTop: 8 }}>
                <span>{picked.size} article(s) : tout ce qui est à {owner.name} passe à</span>
                <select value={target} onChange={(e) => setTarget(e.target.value)} aria-label="Nouveau propriétaire">
                  <option value="">— choisir —</option>
                  <option value="moi">Moi (je le reprends)</option>
                  {owners.filter((o) => o.id !== owner.id).map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
                </select>
                <button disabled={!target} onClick={async () => {
                  const to = target === 'moi' ? undefined : target;
                  const n = await reassignOwner([...picked], owner.id, to);
                  setDone(`${n} pièce(s) passée(s) à ${to ? owners.find((o) => o.id === to)?.name : 'toi'}.`);
                  setPicked(new Set()); setTarget('');
                }}>Changer de propriétaire</button>
              </div>
            )}
            </>
          )}
          {done && <p className="avail ok" role="status">{done}</p>}
          {gear.length > 0 && <p className="muted" style={{ marginBottom: 0 }}>Valeur de remplacement : {money(gear.reduce((a, g) => a + (g.e.replacementValue || 0) * g.his, 0))} (exclue de la valeur de ton parc).</p>}
        </div>

        <div className="card">
          <h2>Dates où {owner.name} utilise son matériel</h2>
          {!blocks.length ? <Empty>Aucune date bloquée.</Empty> : (
            <table className="list">
              <thead><tr><th>Quand</th><th>Matériel</th><th /></tr></thead>
              <tbody>{blocks.map((b) => (
                <tr key={b.id}>
                  <td>{fmtRange(b.start, b.end)}{b.by === 'proprietaire' && <span className="badge" style={{ marginLeft: 6 }}>par lui, depuis son lien</span>}{b.note && <div className="muted">{b.note}</div>}</td>
                  <td>{b.lines.map((l) => `${l.qty} ${av.equipment.find((e) => e.id === l.equipmentId)?.name || '?'}`).join(', ')}</td>
                  <td style={{ whiteSpace: 'nowrap' }}>
                    <button className="secondary small" onClick={() => setBlocking(b)}><Icon name="edit" />Modifier</button>{' '}
                    <button className="ghost small" aria-label="Supprimer ces dates" onClick={() => confirm('Supprimer ces dates ?') && db.ownerBlocks.delete(b.id)}><Icon name="trash" /></button>
                  </td>
                </tr>
              ))}</tbody>
            </table>
          )}
        </div>
      </div>

      <div className="card">
        <div className="page-head" style={{ marginBottom: 8 }}>
          <h2 style={{ margin: 0 }}>Quand mes projets utilisent son matériel</h2>
          <select value={period} onChange={(e) => setPeriod(e.target.value as typeof period)} aria-label="Période" style={{ width: 'auto' }}>
            <option value="avenir">En cours et à venir</option><option value="annee">12 derniers mois</option><option value="tout">Tout</option>
          </select>
        </div>
        <p className="muted" style={{ marginTop: 0 }}>Ton matériel passe en premier : son matériel n'est compté que pour ce qui dépasse ton stock. Le montant est une estimation (part du prix de la ligne).</p>
        {!uses.length ? <Empty>Aucun projet n'a besoin de son matériel sur cette période.</Empty> : (
          <table className="list">
            <thead><tr><th>Projet</th><th>Quand</th><th>Article</th><th className="n">Dont à lui</th><th className="n">Montant estimé HT</th></tr></thead>
            <tbody>{uses.map((u, i) => (
              <tr key={i}><td><Link to={'/projets/' + u.projectId}>{u.name}</Link></td><td>{u.when}</td><td>{u.e.name}</td><td className="n">{u.his} / {u.qty}</td><td className="n">{money(u.share)}</td></tr>
            ))}</tbody>
            <tfoot><tr><td colSpan={4}><strong>Total</strong></td><td className="n"><strong>{money(uses.reduce((a, u) => a + u.share, 0))}</strong></td></tr></tfoot>
          </table>
        )}
      </div>

      {blocking && <BlockModal block={blocking} gear={gear.map((g) => ({ e: g.e, his: g.his }))} ownerName={owner.name} onClose={() => setBlocking(null)} />}
    </>
  );
}

/** bloquer des dates : le propriétaire utilise son matériel (au plus ce qui est à lui) */
function BlockModal({ block, gear, ownerName, onClose }: { block: Partial<OwnerBlock>; gear: { e: Equipment; his: number }[]; ownerName: string; onClose: () => void }) {
  const [b, setB] = useState(block);
  const [q, setQ] = useState('');
  const qty = (id: string) => b.lines?.find((l) => l.equipmentId === id)?.qty || 0;
  const setQty = (id: string, n: number) => setB({ ...b, lines: [...(b.lines || []).filter((l) => l.equipmentId !== id), ...(n > 0 ? [{ equipmentId: id, qty: n }] : [])] });
  const list = gear.filter((g) => !q.trim() || g.e.name.toLowerCase().includes(q.trim().toLowerCase()));
  const ok = !!b.start && !!b.end && b.start < b.end && (b.lines || []).length > 0;
  return (
    <Modal title={`${ownerName} utilise son matériel`} onClose={onClose} wide>
      <div className="form">
        <Field label="Du"><input type="datetime-local" value={b.start || ''} onChange={(e) => setB({ ...b, start: e.target.value })} /></Field>
        <Field label="Au"><input type="datetime-local" value={b.end || ''} onChange={(e) => setB({ ...b, end: e.target.value })} /></Field>
        <Field label="Note (facultatif)" full><input value={b.note || ''} onChange={(e) => setB({ ...b, note: e.target.value })} placeholder="ex. son mariage, sa tournée" /></Field>
      </div>
      <div className="toolbar" style={{ marginTop: 8 }}>
        <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Chercher dans son matériel" aria-label="Chercher dans son matériel" style={{ maxWidth: 300 }} />
        <button type="button" className="secondary small" onClick={() => setB({ ...b, lines: gear.map((g) => ({ equipmentId: g.e.id, qty: g.his })) })}>Tout son matériel</button>
      </div>
      <table className="list">
        <thead><tr><th>Article</th><th className="n">Quantité (au plus ce qui est à lui)</th></tr></thead>
        <tbody>{list.map((g) => (
          <tr key={g.e.id}><td>{g.e.name}</td>
            <td className="n"><input type="number" className="w-qty" min={0} max={g.his} step={1} value={qty(g.e.id)} aria-label={`Quantité de ${g.e.name}`}
              onChange={(x) => setQty(g.e.id, Math.max(0, Math.min(g.his, Math.round(+x.target.value || 0))))} /> / {g.his}</td></tr>
        ))}</tbody>
      </table>
      <div className="form-actions">
        <button type="button" className="secondary" onClick={onClose}>Annuler</button>
        <button type="button" disabled={!ok} onClick={async () => { await save(db.ownerBlocks, b as OwnerBlock); onClose(); }}>Enregistrer</button>
      </div>
      {b.start && b.end && b.start >= b.end && <p className="danger-txt">La fin doit être après le début.</p>}
      <p className="muted">Pendant ces dates, ce matériel n'est pas disponible pour tes projets. Ton propre matériel n'est jamais bloqué ici.</p>
    </Modal>
  );
}

/** lien privé du propriétaire : il voit son matériel et mes réservations dessus, et bloque ses dates */
function OwnerLink({ owner, owners }: { owner: EquipmentOwner; owners: EquipmentOwner[] }) {
  const base = serverScript('public.php');
  const company = useSettings().company?.name;
  const [copied, setCopied] = useState(false);
  const link = owner.token && base ? `${base}?o=${owner.token}` : '';
  const setToken = async (token?: string) => {
    const cur = await getSettings();
    await db.settings.put({ ...cur, owners: (cur.owners || owners).map((o) => (o.id === owner.id ? { ...o, token } : o)) });
    await publishOwnerPortals();
  };
  return (
    <div className="card">
      <h2 style={{ marginTop: 0 }}>Lien de {owner.name}</h2>
      {!base ? <p className="muted" style={{ margin: 0 }}>Le lien passe par ton serveur FabEvent : connecte FabEvent à ton serveur (Paramètres › Synchronisation) pour pouvoir le créer.</p>
        : !link ? (
          <>
            <p className="muted" style={{ marginTop: 0 }}>Avec ce lien, {owner.name} voit son matériel et les dates où tes projets l'utilisent (sans noms de clients ni de projets), et bloque lui-même les dates où il s'en sert. Il ne voit et ne bloque que son matériel.</p>
            <button onClick={() => setToken(newToken(24))}><Icon name="send" />Créer son lien</button>
          </>
        ) : (
          <>
            <div className="toolbar" style={{ marginBottom: 6 }}>
              <input readOnly value={link} aria-label={`Lien de ${owner.name}`} onFocus={(e) => e.target.select()} style={{ flex: '1 1 320px' }} />
              <button className="secondary" onClick={async () => { try { await navigator.clipboard.writeText(link); setCopied(true); setTimeout(() => setCopied(false), 2000); } catch { /* copie impossible : le champ reste sélectionnable */ } }}><Icon name="copy" />{copied ? 'Copié' : 'Copier'}</button>
              <a className="btn secondary" href={`mailto:?subject=${encodeURIComponent('Ton matériel géré par ' + (company || 'nous'))}&body=${encodeURIComponent(`Bonjour ${owner.name.split(' ')[0]},\n\nVoici ton lien pour voir ton matériel, les dates où je l'utilise, et bloquer les dates où tu t'en sers :\n${link}\n\nÀ bientôt`)}`}><Icon name="mail" />Envoyer par mail</a>
              <button className="danger" onClick={() => confirm(`Couper le lien de ${owner.name} ? Il ne fonctionnera plus (tu pourras en créer un nouveau).`) && setToken(undefined)}>Couper le lien</button>
            </div>
            <p className="muted" style={{ margin: 0 }}>La page de son lien est mise à jour toutes les 10 minutes. Ses blocages arrivent ici et dans les notifications.</p>
          </>
        )}
    </div>
  );
}
