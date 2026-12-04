import { useLiveQuery } from 'dexie-react-hooks';
import { useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { db, mainDepotId } from '../db';
import { resizeImage } from '../image';
import { DEFAULT_PLAN, depotFloors, floorName, newShelf, placeText, SHELF_COLORS, shelfContents, shelfRoute } from '../plans';
import type { Equipment, Shelf, StoragePlan } from '../types';
import { patch, save, uid } from '../utils';
import { Field, NumInput, useSettings } from '../components/ui';
import { Icon } from '../components/Icon';
import { DepotPlan, ShelfFront } from '../components/StoragePlanView';
import { EquipmentChooser } from '../components/EquipmentChooser';
import { useFilter } from '../filterMemory';

/** place un article dans une case (texte d'emplacement mis à jour) */
async function placeEquipment(e: Equipment, plan: StoragePlan, shelf: Shelf, level: number, col: number) {
  const place = { planId: plan.id, shelfId: shelf.id, level, col };
  await patch(db.equipment, e.id, { place, location: placeText(await db.plans.toArray(), plan, shelf, place) });
}
/**
 * étagère ou étage modifié (nom, niveaux, cases, étage ajouté / renommé / supprimé) : les articles rangés
 * dans le dépôt suivent (case gardée dans l'étagère, nom de l'étage en tête s'il y a plusieurs étages)
 */
async function refreshDepotItems(depotId: string) {
  const plans = await db.plans.toArray();
  const mine = new Map(plans.filter((p) => p.depotId === depotId).map((p) => [p.id, p]));
  const items = await db.equipment.filter((e) => !!e.place && mine.has(e.place.planId)).toArray();
  for (const e of items) {
    const plan = mine.get(e.place!.planId)!;
    const s = plan.shelves.find((x) => x.id === e.place!.shelfId);
    if (!s) { await patch(db.equipment, e.id, { place: undefined }); continue; }
    const place = { ...e.place!, level: Math.min(e.place!.level || 1, s.levels), col: Math.min(e.place!.col || 1, s.cols) };
    const location = placeText(plans, plan, s, place);
    if (location !== e.location || place.level !== e.place!.level || place.col !== e.place!.col) await patch(db.equipment, e.id, { place, location });
  }
}

/** Plans des dépôts : étagères vues de dessus, et chaque étagère vue de face avec ses articles. */
export default function Plans() {
  const settings = useSettings();
  const nav = useNavigate();
  const depots = settings.depots?.length ? settings.depots : [{ id: mainDepotId(settings), name: 'Dépôt' }];
  const [depotSel, setDepotId] = useFilter('plans.depot', '');
  // dépôt retenu qui n'existe plus (ou paramètres pas encore chargés) : le premier dépôt
  const depotId = depots.some((d) => d.id === depotSel) ? depotSel : depots[0].id;
  const plans = useLiveQuery(() => db.plans.toArray(), []) || [];
  const equipment = useLiveQuery(() => db.equipment.toArray(), []) || [];
  // étages du dépôt (un plan par étage), du plus bas au plus haut
  const floors = depotFloors(plans, depotId);
  const [floorSel, setFloor] = useFilter('plans.floor', '');
  const plan = floors.find((p) => p.id === floorSel) || floors[0];
  const [editing, setEditing] = useState(false);
  const [sel, setSel] = useState('');
  const [q, setQ] = useState('');
  const [placing, setPlacing] = useState<{ level: number; col: number } | null>(null);
  const shelf = plan?.shelves.find((s) => s.id === sel);
  /** téléphone : l'étagère touchée s'ouvre sous le plan, on y descend */
  const shelfJustOpened = useRef(false);
  const pick = (id: string) => { if (id !== sel) shelfJustOpened.current = true; setSel(id); };

  const counts = useMemo(() => {
    const m = new Map<string, number>();
    for (const e of equipment) if (plan && !e.archived && e.place && e.place.planId === plan.id) m.set(e.place.shelfId, (m.get(e.place.shelfId) || 0) + 1);
    return m;
  }, [equipment, plan?.id]);
  // article cherché : étagères où il est rangé
  const found = useMemo(() => {
    const qn = q.trim().toLowerCase();
    if (qn.length < 2 || !floors.length) return [] as Equipment[];
    const ids = new Set(floors.map((f) => f.id));
    return equipment.filter((e) => !e.archived && !!e.place && ids.has(e.place.planId) && [e.name, e.code, e.barcode, ...(e.extraCodes || [])].join(' ').toLowerCase().includes(qn));
  }, [q, equipment, floors]);
  const highlight = new Set(found.filter((e) => e.place!.planId === plan?.id).map((e) => e.place!.shelfId));

  const savePlan = (p: StoragePlan) => save(db.plans, p);
  /** article glissé dans une case (même étagère ou autre étagère de cet étage) */
  const moveItem = async (id: string, to: Shelf, level: number, col: number) => {
    const e = equipment.find((x) => x.id === id);
    if (!e || !plan) return;
    if (e.place?.planId === plan.id && e.place.shelfId === to.id && (e.place.level || 1) === level && (e.place.col || 1) === col) return;
    await placeEquipment(e, plan, to, level, col);
  };
  const setShelf = async (s: Shelf, refresh = false) => {
    if (!plan) return;
    await savePlan({ ...plan, shelves: plan.shelves.map((x) => (x.id === s.id ? s : x)) });
    if (refresh) await refreshDepotItems(plan.depotId);
  };
  const depotName = depots.find((d) => d.id === depotId)?.name || 'Dépôt';
  const unplaced = equipment.filter((e) => !e.archived && !e.accessoryOnly && !e.place).length;

  return (
    <>
      <div className="page-head">
        <h1>Plans des dépôts</h1>
        {plan && <div className="toolbar" style={{ marginBottom: 0 }}>
          <button className={editing ? '' : 'secondary'} onClick={() => setEditing(!editing)}><Icon name={editing ? 'check' : 'edit'} />{editing ? 'Terminer' : 'Modifier le plan'}</button>
        </div>}
      </div>
      <div className="toolbar">
        {depots.length > 1 && (
          <select value={depotId} onChange={(e) => { setDepotId(e.target.value); setFloor(''); setSel(''); }} aria-label="Dépôt" style={{ width: 'auto' }}>
            {depots.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
          </select>
        )}
        {plan && <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Trouver un article sur le plan (nom, code)" aria-label="Trouver un article sur le plan" style={{ maxWidth: 340 }} />}
      </div>
      {plan && (floors.length > 1 || editing) && (
        <div className="floor-bar">
          <div className="seg floor-tabs" role="tablist" aria-label="Étages">
            {[...floors].reverse().map((f) => {
              const n = found.filter((e) => e.place!.planId === f.id).length;
              return <button key={f.id} type="button" role="tab" aria-selected={f.id === plan.id} aria-pressed={f.id === plan.id} onClick={() => { setFloor(f.id); setSel(''); }}>
                {floorName(f)}{n > 0 && <span className="nav-badge" title={`${n} article(s) trouvé(s) à cet étage`}>{n}</span>}
              </button>;
            })}
          </div>
          {editing && <>
            <button type="button" className="secondary small" onClick={async () => {
              const name = prompt('Nom du nouvel étage (ex. Mezzanine, 1er étage, Sous-sol) :', floors.length === 1 ? 'Mezzanine' : `${floors.length}e étage`)?.trim();
              if (!name) return;
              const top = Math.max(...floors.map((f) => f.floorOrder ?? 0));
              const p = await savePlan({ depotId, name: depotName, floor: name, floorOrder: top + 1, width: plan.width, height: plan.height, shelves: [] } as unknown as StoragePlan);
              await savePlan({ ...p, shelves: [newShelf(p, uid())] });
              await refreshDepotItems(depotId);
              setFloor(p.id); setSel('');
            }}><Icon name="plus" />Étage</button>
            <button type="button" className="secondary small" onClick={async () => {
              const name = prompt("Nom de l'étage :", floorName(plan))?.trim();
              if (!name || name === floorName(plan)) return;
              await savePlan({ ...plan, floor: name });
              await refreshDepotItems(depotId);
            }}><Icon name="edit" />Renommer l'étage</button>
            {floors.length > 1 && <>
              {(['up', 'down'] as const).map((dir) => {
                const i = floors.indexOf(plan), j = dir === 'up' ? i + 1 : i - 1;
                return <button key={dir} type="button" className="secondary small" disabled={j < 0 || j >= floors.length} title={dir === 'up' ? 'Placer cet étage au-dessus du suivant' : 'Placer cet étage en dessous du précédent'}
                  onClick={async () => { const list = [...floors]; [list[i], list[j]] = [list[j], list[i]]; for (const [k, f] of list.entries()) if ((f.floorOrder ?? 0) !== k) await savePlan({ ...f, floorOrder: k }); }}>
                  <Icon name={dir === 'up' ? 'arrow-up' : 'arrow-down'} />{dir === 'up' ? 'Monter' : 'Descendre'}
                </button>;
              })}
              <button type="button" className="danger small" onClick={async () => {
                const n = equipment.filter((e) => e.place?.planId === plan.id).length;
                if (!confirm(`Supprimer l'étage « ${floorName(plan)} » et ses ${plan.shelves.length} étagère(s) ?${n ? ` Les ${n} article(s) rangés perdront leur place.` : ''}`)) return;
                for (const e of equipment.filter((x) => x.place?.planId === plan.id)) await patch(db.equipment, e.id, { place: undefined, location: undefined });
                await db.plans.delete(plan.id);
                await refreshDepotItems(depotId);
                setFloor(''); setSel('');
              }}><Icon name="trash" />Supprimer l'étage</button>
            </>}
          </>}
        </div>
      )}
      {q.trim().length >= 2 && plan && (
        <p className="muted" role="status">{found.length ? found.map((e) => `${e.name} : ${e.location}`).join(' — ') : 'Aucun article rangé sur ce plan ne correspond.'}</p>
      )}

      {!plan ? (
        <div className="card">
          <h2>{depotName} : pas encore de plan</h2>
          <p className="muted">Dessinez les étagères (racks, palettes, zones au sol) du dépôt vues de dessus, puis rangez les articles à place fixe dans leurs niveaux et leurs cases. L'emplacement s'affiche sur la fiche, les étiquettes, la liste de sortie et l'inventaire.</p>
          <button onClick={async () => {
            const p = await savePlan({ depotId, name: depotName, floorOrder: 0, ...DEFAULT_PLAN, shelves: [] } as unknown as StoragePlan);
            await savePlan({ ...p, shelves: [newShelf(p, uid())] });
            setEditing(true);
          }}><Icon name="plus" />Créer le plan de {depotName}</button>
        </div>
      ) : (
        <div className="plans-layout">
          <div className="card plan-card">
            {editing && (
              <div className="toolbar plan-tools">
                <button className="secondary small" onClick={async () => { const s = newShelf(plan, uid()); await savePlan({ ...plan, shelves: [...plan.shelves, s] }); setSel(s.id); }}><Icon name="plus" />Étagère</button>
                <label className="btn secondary small file-btn"><Icon name="upload" />Fond de plan (image)
                  <input type="file" accept="image/*" hidden onChange={async (e) => { const f = e.target.files?.[0]; if (f) await savePlan({ ...plan, background: await resizeImage(f, 1600) }); e.target.value = ''; }} />
                </label>
                {plan.background && <button className="secondary small" onClick={() => savePlan({ ...plan, background: undefined })}>Retirer le fond</button>}
                <label className="check-row">Largeur <NumInput className="w-qty" value={plan.width / 100} min={2} onChange={(n) => n >= 2 && savePlan({ ...plan, width: Math.round(n * 100) })} aria-label="Largeur du dépôt en mètres" /> m</label>
                <label className="check-row">Profondeur <NumInput className="w-qty" value={plan.height / 100} min={2} onChange={(n) => n >= 2 && savePlan({ ...plan, height: Math.round(n * 100) })} aria-label="Profondeur du dépôt en mètres" /> m</label>
              </div>
            )}
            <DepotPlan plan={plan} editable={editing} selected={sel} highlight={highlight} counts={counts} onSelect={pick} onShelfChange={(s) => setShelf(s)}
              onDropItem={(id, shelfId) => { const to = plan.shelves.find((x) => x.id === shelfId); const e = equipment.find((x) => x.id === id); if (!to || !e) return;
                // lâché sur l'étagère du plan : même niveau et même case si elle les a, sinon la plus proche ; l'étagère s'ouvre pour ajuster
                void moveItem(id, to, Math.min(e.place?.level || 1, to.levels), Math.min(e.place?.col || 1, to.cols)); setSel(shelfId); }} />
            <p className="muted plan-hint">
              {editing ? 'Glissez une étagère pour la déplacer, la poignée de son coin pour la redimensionner (grille de 1 m, aligné sur 10 cm).' : 'Touchez une étagère pour voir ce qu\'elle contient et y ranger des articles.'}
              {unplaced > 0 && ` ${unplaced} article(s) sans place sur un plan.`}
            </p>
            {!editing && plan.shelves.length > 1 && <p className="muted plan-hint">Ordre de passage (liste de sortie) : {shelfRoute(plan).map((s) => s.name).join(' → ')}</p>}
          </div>

          {shelf && (
            <div className="card shelf-card" ref={(el) => { if (el && shelfJustOpened.current) { shelfJustOpened.current = false; if (window.innerWidth <= 1000) el.scrollIntoView({ behavior: 'smooth', block: 'start' }); } }}>
              <div className="shelf-head">
                <h2 style={{ margin: 0 }}>Étagère {shelf.name}</h2>
                <button className="ghost" onClick={() => setSel('')} aria-label="Fermer l'étagère"><Icon name="x" /></button>
              </div>
              {editing && (
                <div className="form shelf-form">
                  <Field label="Nom"><input defaultValue={shelf.name} key={shelf.id + 'n'} onBlur={(e) => { const v = e.target.value.trim(); if (v && v !== shelf.name) void setShelf({ ...shelf, name: v }, true); }} /></Field>
                  <Field label="Niveaux (tablettes)"><NumInput value={shelf.levels} min={1} step="1" onChange={(n) => n >= 1 && n <= 20 && setShelf({ ...shelf, levels: Math.round(n) }, true)} /></Field>
                  <Field label="Cases par niveau"><NumInput value={shelf.cols} min={1} step="1" onChange={(n) => n >= 1 && n <= 20 && setShelf({ ...shelf, cols: Math.round(n) }, true)} /></Field>
                  <Field label="Ordre de passage"><NumInput value={shelf.order ?? 0} placeholder="auto" min={0} step="1" onChange={(n) => setShelf({ ...shelf, order: n > 0 ? Math.round(n) : undefined })} /></Field>
                  <Field label="Couleur" full>
                    <div className="swatches">{SHELF_COLORS.map((c) => <button key={c} type="button" className={'swatch' + (shelf.color === c ? ' on' : '')} style={{ background: c }} aria-label={`Couleur ${c}`} onClick={() => setShelf({ ...shelf, color: c })} />)}</div>
                  </Field>
                  <div className="toolbar" style={{ gridColumn: '1 / -1', marginBottom: 0 }}>
                    <button className="secondary small" onClick={() => setShelf({ ...shelf, w: shelf.h, h: shelf.w, rot: ((shelf.rot || 0) + 90) % 360 })}>Tourner d'un quart</button>
                    <button className="secondary small" onClick={async () => { const c = { ...shelf, id: uid(), name: shelf.name + ' bis', x: shelf.x + 40, y: shelf.y + 40 }; await savePlan({ ...plan, shelves: [...plan.shelves, c] }); setSel(c.id); }}><Icon name="copy" />Dupliquer</button>
                    <button className="danger small" onClick={async () => {
                      const n = counts.get(shelf.id) || 0;
                      if (!confirm(`Supprimer l'étagère ${shelf.name} ?${n ? ` Les ${n} article(s) rangés perdront leur place.` : ''}`)) return;
                      for (const e of equipment.filter((x) => x.place?.planId === plan.id && x.place.shelfId === shelf.id)) await patch(db.equipment, e.id, { place: undefined, location: undefined });
                      await savePlan({ ...plan, shelves: plan.shelves.filter((x) => x.id !== shelf.id) });
                      setSel('');
                    }}><Icon name="trash" />Supprimer</button>
                  </div>
                </div>
              )}
              <ShelfFront shelf={shelf} contents={shelfContents(equipment, plan.id, shelf.id)} onCell={(level, col) => setPlacing({ level, col })} onItem={(e) => nav('/materiel/' + e.id)}
                onMove={(id, level, col) => moveItem(id, shelf, level, col)}
                mark={found.find((e) => e.place?.shelfId === shelf.id)?.place} />
              <p className="muted plan-hint">Touchez une case pour y ranger des articles ; touchez un article pour ouvrir sa fiche. Glissez un article dans une autre case, ou sur une autre étagère du plan (gardez-le un instant dessus pour l'ouvrir et choisir la case).</p>
            </div>
          )}
          {!shelf && (
            <div className="card shelf-card shelf-empty">
              <p className="muted" style={{ margin: 0 }}>{editing ? 'Touchez une étagère pour la régler (nom, niveaux, cases, couleur) ou ajoutez-en une.' : 'Touchez une étagère sur le plan pour voir sa vue de face, niveau par niveau, et y ranger des articles.'}</p>
            </div>
          )}
        </div>
      )}

      {placing && plan && shelf && (
        <EquipmentChooser title={`Ranger dans ${placeText(plans, plan, shelf, placing)}`} equipment={equipment.filter((e) => !e.archived)}
          info={(e) => (e.location ? `actuellement : ${e.location}` : 'sans place')}
          onConfirm={async (picked) => { for (const p of picked) { const e = equipment.find((x) => x.id === p.equipmentId); if (e) await placeEquipment(e, plan, shelf, placing.level, placing.col); } setPlacing(null); }}
          onClose={() => setPlacing(null)} />
      )}
    </>
  );
}
