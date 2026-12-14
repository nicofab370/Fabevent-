import { useLiveQuery } from 'dexie-react-hooks';
import { unitNo } from '../unitNumbers';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Empty, NumInput, PageHead, useSettings } from '../components/ui';
import { useAvailability } from '../data';
import { db, getSettings } from '../db';
import { isVirtualKit, save, uid } from '../utils';
import { ensurePublicCardKey, publicCardUrl, qrLinkFor } from '../publicCard';
import { contentsText, labelCode } from '../codes';
import { newToken } from '../mailer';
import { categoryLabel, inCategory } from '../categories';
import { CategoryChips } from '../components/CategoryChips';
import { useEquipmentScope } from '../components/EquipmentScope';
import PtouchPanel, { type LabelData } from '../components/PtouchPanel';
import { LabelPreview, LabelTemplateEditor } from '../components/LabelTemplateEditor';
import LabelDevicePanel from '../components/LabelDevicePanel';
import { LabelFormatSelect, printLabelSheet } from '../components/LabelFormatSelect';
import { BUILTIN_TEMPLATES, DEVICE_LABELS, LAYOUT_LABELS, emptyTemplate, exampleVars, perSheet, type LabelTemplate, type SheetLabel } from '../labelTemplates';
import { equipmentLabelVars } from '../labelVars';

/** identifiant d'un modèle (standard ou personnel), ou l'étiqueteuse PT-P750W */
type Format = string;

/** Code imprimé : code-barres existant, sinon un code généré et enregistré sur l'article. */
const codeFor = labelCode;

/** Impression d'étiquettes QR pour le matériel (articles en vrac et unités numérotées). */
export default function Labels() {
  const av = useAvailability();
  const settings = useSettings();
  const [chosen, setFormat] = useState<Format | null>(() => { try { return (localStorage.getItem('fab.labels.format') as Format) || null; } catch { return null; } });
  // sans choix sur cet appareil : le modèle « par défaut » (Modèles de documents → Étiquettes)
  const format: Format = chosen || settings.labelDefault || 'a4-24';
  const pickFormat = (f: Format) => { setFormat(f); try { localStorage.setItem('fab.labels.format', f); } catch { /* stockage indisponible */ } };
  const [q, setQ] = useState('');
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [showContents, setShowContents] = useState(true);
  const [skip, setSkip] = useState(0);
  const [editing, setEditing] = useState<{ t: LabelTemplate; existing: boolean } | null>(null);
  const cats = useLiveQuery(() => db.categories.toArray(), []) || [];
  const mine = settings.labelTemplates || [];
  const templates = [...BUILTIN_TEMPLATES, ...mine];
  const tpl = format === 'ptouch' ? undefined : templates.find((t) => t.id === format) || BUILTIN_TEMPLATES[0];
  const saveTemplates = async (list: LabelTemplate[]) => { const s = await getSettings(); await db.settings.put({ ...s, labelTemplates: list }); };
  const qrLink = !!settings.qrLink;
  /** contenu du QR : le code seul, ou un lien vers la fiche publique (lisible par l'appareil photo de tout téléphone) */
  const linkFor = qrLinkFor(settings);
  const payload = (code: string) => (linkFor ? linkFor(code) : code);
  // case déjà cochée avant les fiches publiques : la clé est créée (base synchronisée)
  useEffect(() => { if (qrLink && !settings.publicCardKey) void ensurePublicCardKey(); }, [qrLink, settings.publicCardKey]);
  const isPublic = !!publicCardUrl(settings, 'x');
  const scope = useEquipmentScope();
  const [cat, setCat] = useState('');
  const base = av.equipment.filter((e) => !isVirtualKit(e) && !e.archived && !e.accessoryOnly && scope.keep(e) && [e.name, e.code, categoryLabel(cats, e.categoryId)].join(' ').toLowerCase().includes(q.toLowerCase()));
  const items = base.filter((e) => inCategory(cats, e.categoryId, cat)).sort((a, b) => a.name.localeCompare(b.name, 'fr'));
  /** unités numérotées listées (filtrées par propriétaire / dépôt) */
  const unitsOf = (id: string) => av.units.filter((u) => u.equipmentId === id && u.status === 'ok' && scope.keepUnit(u));
  const total = Object.values(counts).reduce((a, b) => a + (b || 0), 0);

  /** Étiquettes à imprimer ; `persist` enregistre le code sur les articles / unités qui n'en ont pas encore. */
  const collect = async (persist: boolean): Promise<(LabelData & SheetLabel)[]> => {
    const labels: (LabelData & SheetLabel)[] = [];
    for (const e of av.equipment) {
      if (e.trackSerials) {
        for (const u of av.units.filter((x) => x.equipmentId === e.id && x.status === 'ok')) {
          if (!counts['u:' + u.id]) continue;
          const code = u.barcode || u.serial;
          if (persist && !u.barcode) await save(db.units, { ...u, barcode: code });
          for (let i = 0; i < counts['u:' + u.id]; i++) labels.push({ code, title: [e.name, unitNo(u)].filter(Boolean).join(' '), sub: u.serial === code ? code : `${code} · n° ${u.serial}`, serial: u.serial === code ? undefined : u.serial, contents: showContents ? contentsText(e) : undefined, category: categoryLabel(cats, e.categoryId) || undefined, location: e.location, vars: equipmentLabelVars(e, u, settings) });
        }
      }
      // étiquette générale (code de l'article) : aussi pour un article sérialisé (bac, étagère, flight case)
      if (counts[e.id]) {
        const code = codeFor(e);
        if (persist && !e.barcode) { const raw = await db.equipment.get(e.id); if (raw) await save(db.equipment, { ...raw, barcode: code }); }
        for (let i = 0; i < counts[e.id]; i++) labels.push({ code, title: e.name, sub: e.code || code, contents: showContents ? contentsText(e) : undefined, category: categoryLabel(cats, e.categoryId) || undefined, location: e.location, vars: equipmentLabelVars(e, undefined, settings) });
      }
    }
    return labels;
  };

  const print = async () => {
    if (!tpl) return;
    const labels = await collect(true);
    printLabelSheet(tpl, labels, settings.company.name, payload, skip, settings.company.logo);
  };

  /** article pour l'aperçu : le premier coché, sinon un exemple */
  const sample: SheetLabel = (() => {
    const e = av.equipment.find((x) => counts[x.id] || av.units.some((u) => u.equipmentId === x.id && counts['u:' + u.id]));
    if (!e) return { code: 'F-S-0010-03', title: 'Table de mix (exemple)', serial: 'SN 4521', category: 'Son › Console', location: 'Flight F2', contents: showContents ? 'Alimentation, housse' : undefined, vars: exampleVars() };
    const u = e.trackSerials ? av.units.find((x) => x.equipmentId === e.id && counts['u:' + x.id]) : undefined;
    return { code: u ? u.barcode || u.serial : codeFor(e), title: u ? [e.name, unitNo(u)].filter(Boolean).join(' ') : e.name, serial: u && u.serial !== (u.barcode || u.serial) ? u.serial : undefined, category: categoryLabel(cats, e.categoryId) || undefined, location: e.location, contents: showContents ? contentsText(e) : undefined, vars: equipmentLabelVars(e, u, settings) };
  })();

  return (
    <>
      <PageHead title="Étiquettes QR">
        <Link className="btn secondary" to="/etiquettes-flight">Étiquettes flight case</Link>
        <LabelFormatSelect value={tpl ? tpl.id : 'ptouch'} onChange={pickFormat} mine={mine} hidden={settings.labelHidden} />
        {tpl && <button disabled={!total} onClick={print}>Imprimer {total || ''} étiquette(s)</button>}
      </PageHead>
      {tpl && (
        <div className="card label-template">
          <div className="lt-head">
            <div>
              <strong>{tpl.name}</strong>
              <div className="muted">{LAYOUT_LABELS[tpl.layout]} · {tpl.w} × {tpl.h} mm{tpl.sheet === 'a4' ? ` · ${perSheet(tpl)} par planche A4` : tpl.sheet === 'ruban' ? ' · ruban' : ' · rouleau'}{tpl.device ? ` · ${DEVICE_LABELS[tpl.device]}` : ''}</div>
            </div>
            <div className="toolbar" style={{ marginBottom: 0 }}>
              {tpl.builtin
                ? <button className="secondary small" onClick={() => setEditing({ t: { ...tpl, id: '', name: `${tpl.name} (copie)` }, existing: false })}>Dupliquer et modifier</button>
                : <button className="secondary small" onClick={() => setEditing({ t: tpl, existing: true })}>Modifier le modèle</button>}
              <button className="secondary small" onClick={() => setEditing({ t: emptyTemplate(), existing: false })}>+ Nouveau modèle</button>
            </div>
          </div>
          <LabelPreview t={tpl} label={sample} company={settings.company.name} qrPayload={payload} logo={settings.company.logo} />
          <p className="muted" style={{ margin: '0 0 6px' }}>Tous les réglages et les modèles par format : <Link to="/modeles?onglet=etiquettes">Modèles de documents → Étiquettes</Link>.</p>
          {tpl.sheet === 'a4' && (
            <label className="check-row">Commencer à l'étiquette n°
              <NumInput className="w-qty" step="1" min={1} value={skip + 1} onChange={(n) => setSkip(Math.max(0, Math.min(perSheet(tpl) - 1, Math.round(n) - 1)))} aria-label="Commencer à l'étiquette n°" />
              <span className="muted">(planche déjà entamée : les {skip || 'premières'} étiquette(s) restent vides)</span>
            </label>
          )}
        </div>
      )}
      {editing && (
        <LabelTemplateEditor initial={editing.t} sample={sample} company={settings.company.name} logo={settings.company.logo} onClose={() => setEditing(null)}
          onDelete={editing.existing ? async () => { await saveTemplates(mine.filter((x) => x.id !== editing.t.id)); pickFormat(BUILTIN_TEMPLATES[0].id); setEditing(null); } : undefined}
          onSave={async (t) => {
            const saved = { ...t, id: editing.existing ? t.id : uid(), builtin: undefined };
            await saveTemplates(editing.existing ? mine.map((x) => (x.id === saved.id ? saved : x)) : [...mine, saved]);
            pickFormat(saved.id); setEditing(null);
          }} />
      )}
      {tpl?.device && <LabelDevicePanel t={tpl} total={total} collect={collect} sample={sample} company={settings.company.name} logo={settings.company.logo} qrPayload={payload} />}
      {format === 'ptouch' && <PtouchPanel total={total} collect={collect} linkFor={qrLink ? payload : undefined} company={settings.company.name} />}
      <div className="info">
        Le QR code se scanne à la douchette ou à la caméra dans l'entrepôt. Les articles sans code-barres en reçoivent un automatiquement à l'impression.
        Kits et flight cases : leur étiquette (contenu et QR code du kit) s'imprime sur la page <Link to="/etiquettes-flight">Étiquettes flight case</Link>.
      </div>
      <div className="card label-options">
        <label className="check-row"><input type="checkbox" checked={qrLink} onChange={(e) => { const on = e.target.checked; /* lu tout de suite : après l'attente, React a déjà remis la case dans son état d'avant */ void getSettings().then((s) => db.settings.put({ ...s, qrLink: on, publicCardKey: s.publicCardKey || (on ? newToken(24) : undefined) })); }} />
          QR = lien vers la fiche publique : scanné avec l'appareil photo de n'importe quel téléphone, il ouvre la fiche de l'article sans connexion (photo, colisage, informations d'utilisation, documents). Le scanner FabEvent le lit toujours.</label>
        {qrLink && !isPublic && <small className="muted">Cette base n'est pas reliée à un serveur : le QR ouvre la fiche dans FabEvent (connexion demandée). La fiche publique sera disponible une fois la synchronisation activée.</small>}
        <label className="check-row"><input type="checkbox" checked={showContents} onChange={(e) => setShowContents(e.target.checked)} />
          Imprimer le contenu fourni sur l'étiquette (ex. « + Chargeur, Dock USB-C »)</label>
      </div>
      <div className="card">
        <div className="toolbar">
          <input placeholder="Rechercher…" value={q} onChange={(e) => setQ(e.target.value)} />
          <button className="secondary small" onClick={() => {
            const all: Record<string, number> = {};
            for (const e of items) {
              if (e.trackSerials) for (const u of unitsOf(e.id)) all['u:' + u.id] = 1;
              else all[e.id] = 1;
            }
            setCounts({ ...counts, ...all });
          }}>Tout cocher (1 par article / unité)</button>
          <button className="secondary small" onClick={() => setCounts({})}>Tout décocher</button>
          {scope.controls}
        </div>
        <CategoryChips cats={cats} items={base} cat={cat} setCat={setCat} />
        {items.length === 0 ? <Empty>Aucun article.</Empty> : (
          <table className="list">
            <thead><tr><th>Article</th><th>Code imprimé</th><th>Étiquettes</th></tr></thead>
            <tbody>
              {scope.groups(items).flatMap((g) => [
                ...(g.label ? [<tr key={'g:' + g.key} className="group-row"><td colSpan={3}><strong>{g.label}</strong> <span className="muted">({g.items.length})</span></td></tr>] : []),
                ...g.items.flatMap((e) => e.trackSerials
                ? [(
                  <tr key={e.id} className="label-general">
                    <td>{e.name} <span className="badge">étiquette générale</span> <span className="muted">(code de l'article, sans numéro d'unité)</span></td>
                    <td><code>{codeFor(e)}</code>{!e.barcode && <span className="muted"> (nouveau)</span>}</td>
                    <td><NumInput className="w-qty" step="1" min={0} value={counts[e.id] || 0} onChange={(n) => setCounts({ ...counts, [e.id]: n })} aria-label={`Étiquettes générales ${e.name}`} /></td>
                  </tr>
                ), ...unitsOf(e.id).map((u) => (
                  <tr key={u.id}>
                    <td>{e.name} {u.number ? <strong className="unit-no">#{u.number}</strong> : null} <span className="muted">n° {u.serial}</span></td>
                    <td><code>{u.barcode || u.serial}</code></td>
                    <td><NumInput className="w-qty" step="1" min={0} value={counts['u:' + u.id] || 0} aria-label={`Nombre d'exemplaires de l'unité ${u.barcode || u.serial}`} title="Nombre d'étiquettes à imprimer pour cette unité" onChange={(n) => setCounts({ ...counts, ['u:' + u.id]: n })} /></td>
                  </tr>
                ))]
                : [(
                  <tr key={e.id}>
                    <td>{e.name} <span className="muted">({e.quantity} en stock)</span></td>
                    <td><code>{codeFor(e)}</code>{!e.barcode && <span className="muted"> (nouveau)</span>}</td>
                    <td>
                      <NumInput className="w-qty" step="1" min={0} value={counts[e.id] || 0} aria-label={`Nombre d'exemplaires de ${e.name}`} title="Nombre d'étiquettes à imprimer" onChange={(n) => setCounts({ ...counts, [e.id]: n })} />
                      <button className="ghost small" title={`Remplir avec tout le stock (${e.quantity})`} aria-label={`Tout le stock de ${e.name} (${e.quantity})`} onClick={() => setCounts({ ...counts, [e.id]: e.quantity })}>= stock</button>
                    </td>
                  </tr>
                )])])}
            </tbody>
          </table>
        )}
      </div>
    </>
  );
}
