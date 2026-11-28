import { useLiveQuery } from 'dexie-react-hooks';
import { unitNo } from '../unitNumbers';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { contentsText, labelCode } from '../codes';
import { appBaseUrl, db } from '../db';
import { save } from '../utils';
import { categoryLabel } from '../categories';
import { BUILTIN_TEMPLATES, perSheet, type SheetLabel } from '../labelTemplates';
import { equipmentLabelVars } from '../labelVars';
import PtouchPanel, { type LabelData } from './PtouchPanel';
import LabelDevicePanel from './LabelDevicePanel';
import { LabelPreview } from './LabelTemplateEditor';
import { LabelFormatSelect, printLabelSheet } from './LabelFormatSelect';
import { Modal, NumInput, useSettings } from './ui';

const FORMAT_KEY = 'fab.labels.format';

/**
 * Impression rapide de l'étiquette d'un article (ou de ses unités) depuis la fiche ou la modification de l'article,
 * avec le modèle choisi (mes modèles, planches, rouleaux, PT-P750W, Dymo) : même choix que la page Étiquettes.
 */
export default function PrintLabelModal({ equipmentId, unitIds, onClose }: { equipmentId: string; unitIds?: string[]; onClose: () => void }) {
  const settings = useSettings();
  const eq = useLiveQuery(() => db.equipment.get(equipmentId), [equipmentId]);
  const units = useLiveQuery(() => db.units.where({ equipmentId }).toArray(), [equipmentId]) || [];
  const [picked, setPicked] = useState<Set<string> | null>(unitIds ? new Set(unitIds) : null);
  const [copies, setCopies] = useState(1);
  /** article sérialisé : étiquettes générales (code de l'article) en plus de celles des unités */
  const [general, setGeneral] = useState(0);
  const [skip, setSkip] = useState(0);
  const cats = useLiveQuery(() => db.categories.toArray(), []) || [];
  const [chosen, setChosen] = useState<string | null>(() => { try { return localStorage.getItem(FORMAT_KEY); } catch { return null; } });
  const format = chosen || settings.labelDefault || 'a4-24';
  const pick = (f: string) => { setChosen(f); try { localStorage.setItem(FORMAT_KEY, f); } catch { /* stockage indisponible */ } };
  const mine = settings.labelTemplates || [];
  const tpl = format === 'ptouch' ? undefined : [...BUILTIN_TEMPLATES, ...mine].find((t) => t.id === format) || BUILTIN_TEMPLATES[0];
  if (!eq) return null;

  const serial = !!eq.trackSerials;
  const sorted = [...units].sort((a, b) => (a.number || 1e9) - (b.number || 1e9) || (a.barcode || a.serial).localeCompare(b.barcode || b.serial));
  // par défaut : toutes les unités en service
  const sel = picked || new Set(sorted.filter((u) => u.status === 'ok').map((u) => u.id));
  const total = serial ? sorted.filter((u) => sel.has(u.id)).length * copies + general : copies;
  const linkFor = settings.qrLink ? (code: string) => `${appBaseUrl(settings)}#/q/${encodeURIComponent(code)}` : undefined;
  const category = categoryLabel(cats, eq.categoryId) || undefined;

  const collect = async (persist: boolean): Promise<(LabelData & SheetLabel)[]> => {
    const out: (LabelData & SheetLabel)[] = [];
    const contents = contentsText(eq) || undefined;
    const extra = (u?: typeof units[number]) => ({ category, location: eq.location, vars: equipmentLabelVars(eq, u, settings) });
    if (serial) {
      for (const u of sorted.filter((x) => sel.has(x.id))) {
        const code = u.barcode || u.serial;
        if (persist && !u.barcode) await save(db.units, { ...u, barcode: code });
        for (let i = 0; i < copies; i++) out.push({ code, title: [eq.name, unitNo(u)].filter(Boolean).join(' '), sub: code, serial: u.serial === code ? undefined : u.serial, contents, ...extra(u) });
      }
      if (general) {
        const code = labelCode(eq);
        if (persist && !eq.barcode) await save(db.equipment, { ...eq, barcode: code });
        for (let i = 0; i < general; i++) out.push({ code, title: eq.name, sub: eq.code || code, contents, ...extra() });
      }
    } else {
      const code = labelCode(eq);
      if (persist && !eq.barcode) await save(db.equipment, { ...eq, barcode: code });
      for (let i = 0; i < copies; i++) out.push({ code, title: eq.name, sub: eq.code || code, contents, ...extra() });
    }
    return out;
  };

  /** aperçu : la première unité choisie, sinon l'article */
  const u0 = serial ? sorted.find((u) => sel.has(u.id)) : undefined;
  const sample: SheetLabel | undefined = u0
    ? { code: u0.barcode || u0.serial, title: [eq.name, unitNo(u0)].filter(Boolean).join(' '), serial: u0.serial === (u0.barcode || u0.serial) ? undefined : u0.serial, contents: contentsText(eq) || undefined, category, location: eq.location, vars: equipmentLabelVars(eq, u0, settings) }
    : { code: labelCode(eq), title: eq.name, contents: contentsText(eq) || undefined, category, location: eq.location, vars: equipmentLabelVars(eq, undefined, settings) };
  const toggle = (id: string) => { const n = new Set(sel); if (n.has(id)) n.delete(id); else n.add(id); setPicked(n); };

  return (
    <Modal title={`Étiquette — ${eq.name}`} onClose={onClose} wide>
      <div className="card print-label-pick">
        {serial ? (
          sorted.length === 0 ? <p className="muted">Aucune unité : ajoute d'abord les unités de cet article.</p> : (
            <>
              <div className="toolbar">
                <strong>Unités à étiqueter</strong>
                <button type="button" className="ghost small" onClick={() => setPicked(new Set(sorted.map((u) => u.id)))}>Toutes</button>
                <button type="button" className="ghost small" onClick={() => setPicked(new Set())}>Aucune</button>
              </div>
              <div className="unit-picks">
                {sorted.map((u) => (
                  <label key={u.id} className="check-row">
                    <input type="checkbox" checked={sel.has(u.id)} onChange={() => toggle(u.id)} />
                    {u.number ? <strong className="unit-no">#{u.number}</strong> : null}<code>{u.barcode || u.serial}</code>{u.serial && u.serial !== (u.barcode || u.serial) && <span className="muted">n° {u.serial}</span>}
                    {u.status !== 'ok' && <span className="badge">{u.status === 'hs' ? 'hors service' : 'perdue'}</span>}
                  </label>
                ))}
              </div>
            </>
          )
        ) : null}
        {serial && (
          <label className="check-row label-general" style={{ marginTop: 8 }}>
            Étiquettes générales de l'article <NumInput className="w-qty" step="1" min={0} value={general} onChange={(n) => setGeneral(Math.max(0, Math.min(99, Math.round(n) || 0)))} aria-label="Étiquettes générales de l'article" />
            <span className="muted">code <code>{labelCode(eq)}</code>, sans numéro d'unité (bac, étagère, flight case)</span>
          </label>
        )}
        {!serial && <div>Code imprimé : <code>{labelCode(eq)}</code>{!eq.barcode && <span className="muted"> (enregistré sur l'article à l'impression)</span>}</div>}
        <label className="check-row" style={{ marginTop: 8 }}>
          Exemplaires {serial ? 'par unité' : ''} <NumInput className="w-qty" step="1" min={1} value={copies} onChange={(n) => setCopies(Math.max(1, Math.min(99, Math.round(n) || 1)))} aria-label="Nombre d'exemplaires" />
        </label>
      </div>
      <div className="card label-template">
        <div className="toolbar" style={{ marginBottom: 6 }}>
          <strong>Modèle</strong>
          <LabelFormatSelect value={tpl ? tpl.id : 'ptouch'} onChange={pick} mine={mine} hidden={settings.labelHidden} />
          {tpl && <button type="button" disabled={!total} onClick={async () => printLabelSheet(tpl, await collect(true), settings.company.name, linkFor, skip, settings.company.logo)}>
            Imprimer {total || ''} étiquette(s){tpl.device ? ' via le pilote' : ''}
          </button>}
        </div>
        {tpl && sample && <LabelPreview t={tpl} label={sample} company={settings.company.name} qrPayload={linkFor} logo={settings.company.logo} />}
        {tpl?.sheet === 'a4' && (
          <label className="check-row">Commencer à l'étiquette n°
            <NumInput className="w-qty" step="1" min={1} value={skip + 1} onChange={(n) => setSkip(Math.max(0, Math.min(perSheet(tpl) - 1, Math.round(n) - 1)))} aria-label="Commencer à l'étiquette n°" />
          </label>
        )}
      </div>
      {tpl?.device && sample && <LabelDevicePanel t={tpl} total={total} collect={collect} sample={sample} company={settings.company.name} logo={settings.company.logo} qrPayload={linkFor} />}
      {!tpl && <PtouchPanel total={total} sig={[...sel].join(',') + '|' + general + (eq.barcode || '') + (eq.code || '')} collect={collect} linkFor={linkFor} company={settings.company.name} />}
      <p className="muted">Plusieurs articles à la fois : <Link to="/etiquettes" onClick={onClose}>page Étiquettes</Link> · modèles : <Link to="/modeles?onglet=etiquettes" onClick={onClose}>Modèles de documents → Étiquettes</Link>.</p>
    </Modal>
  );
}
