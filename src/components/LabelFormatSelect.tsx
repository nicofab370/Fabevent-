import { BUILTIN_TEMPLATES, labelSheetHtml, type LabelTemplate, type SheetLabel } from '../labelTemplates';

/** liste des modèles d'étiquette (les miens, standard par support) ; « ptouch » = PT-P750W réglages simples */
export function LabelFormatSelect({ value, onChange, mine, hidden }: { value: string; onChange: (id: string) => void; mine: LabelTemplate[]; hidden?: string[] }) {
  const h = new Set(hidden || []);
  const shown = (l: LabelTemplate[]) => l.filter((t) => !h.has(t.id) || t.id === value);
  const std = shown(BUILTIN_TEMPLATES.filter((t) => !t.device));
  const dymo = shown(BUILTIN_TEMPLATES.filter((t) => t.device === 'dymo-lm' || t.device === 'dymo-lw'));
  return (
    <select aria-label="Format d'étiquette" value={value} onChange={(e) => onChange(e.target.value)} style={{ width: 'auto', maxWidth: '100%' }}>
      {mine.length > 0 && <optgroup label="Mes modèles">{mine.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</optgroup>}
      {std.length > 0 && <optgroup label="Planches A4 et rouleaux">{std.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</optgroup>}
      <optgroup label="Brother PT-P750W (ruban TZe)">{shown(BUILTIN_TEMPLATES.filter((t) => t.device === 'ptouch')).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
        <option value="ptouch">PT-P750W — réglages simples (ancien mode)</option></optgroup>
      {dymo.length > 0 && <optgroup label="Dymo">{dymo.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</optgroup>}
    </select>
  );
}

/** ouvre la page d'impression d'un modèle (planche, rouleau ou pilote d'étiqueteuse) */
export function printLabelSheet(tpl: LabelTemplate, labels: SheetLabel[], company: string, payload?: (c: string) => string, skip = 0, logo?: string) {
  const w = window.open('', '_blank');
  if (!w) { alert('Autorise les fenêtres pop-up pour imprimer.'); return; }
  w.document.write(labelSheetHtml(tpl, labels, company, payload, tpl.sheet === 'a4' ? skip : 0, logo));
  w.document.close();
  setTimeout(() => w.print(), 300);
}
