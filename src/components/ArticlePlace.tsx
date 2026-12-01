import { useLiveQuery } from 'dexie-react-hooks';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { db } from '../db';
import { findShelf, floorName, placeText, shelfContents, sortPlans } from '../plans';
import type { Equipment, Shelf, ShelfPlace, StoragePlan } from '../types';
import { patch } from '../utils';
import { Icon } from './Icon';
import { DepotPlan, ShelfFront } from './StoragePlanView';
import { Modal, useSettings } from './ui';

/** Choisir une case sur le plan d'un dépôt : étagère (vue de dessus) puis niveau et case (vue de face). */
export function PlaceChooser({ value, onChoose, onClose }: { value?: ShelfPlace; onChoose: (place: ShelfPlace, label: string) => void; onClose: () => void }) {
  const settings = useSettings();
  const plans = sortPlans(useLiveQuery(() => db.plans.toArray(), []) || []);
  const equipment = useLiveQuery(() => db.equipment.toArray(), []) || [];
  const [planId, setPlanId] = useState(value?.planId || '');
  const [shelfId, setShelfId] = useState(value?.shelfId || '');
  const plan = plans.find((p) => p.id === planId) || plans[0];
  const shelf = plan?.shelves.find((s) => s.id === shelfId);
  const depotName = (p: StoragePlan) => settings.depots?.find((d) => d.id === p.depotId)?.name || p.name || 'Dépôt';
  /** « Dépôt Liège · Mezzanine » (l'étage seulement si le dépôt en a plusieurs) */
  const planName = (p: StoragePlan) => depotName(p) + (plans.filter((x) => x.depotId === p.depotId).length > 1 ? ` · ${floorName(p)}` : '');
  return (
    <Modal title="Place sur le plan du dépôt" onClose={onClose} wide>
      {!plans.length ? (
        <p>Aucun plan de dépôt pour l'instant. <Link to="/plans" onClick={onClose}>Créer le plan d'un dépôt</Link></p>
      ) : (
        <>
          {plans.length > 1 && (
            <select value={plan?.id} onChange={(e) => { setPlanId(e.target.value); setShelfId(''); }} aria-label="Dépôt et étage" style={{ width: 'auto', marginBottom: 8 }}>
              {plans.map((p) => <option key={p.id} value={p.id}>{planName(p)}</option>)}
            </select>
          )}
          {plan && (
            <div className="place-box">
              <div>
                <DepotPlan plan={plan} selected={shelf?.id} highlight={value?.planId === plan.id ? new Set([value.shelfId]) : undefined} onSelect={setShelfId} />
                <p className="muted plan-hint">1. Touchez l'étagère.</p>
              </div>
              <div>
                {shelf ? (
                  <>
                    <h3 style={{ margin: '0 0 6px' }}>Étagère {shelf.name}</h3>
                    <ShelfFront shelf={shelf} contents={shelfContents(equipment, plan.id, shelf.id)} mark={value?.shelfId === shelf.id ? value : undefined}
                      onCell={(level, col) => { const p = { planId: plan.id, shelfId: shelf.id, level, col }; onChoose(p, placeText(plans, plan, shelf, p)); }} />
                    <p className="muted plan-hint">2. Touchez le niveau et la case.</p>
                  </>
                ) : <p className="muted">Choisissez une étagère sur le plan.</p>}
              </div>
            </div>
          )}
        </>
      )}
    </Modal>
  );
}

/** Où est rangé l'article : plan du dépôt (étagère qui clignote) et vue de face (case surlignée). */
export function ArticlePlace({ e, editable = true }: { e: Equipment; editable?: boolean }) {
  const plans = useLiveQuery(() => db.plans.toArray(), []) || [];
  const [choosing, setChoosing] = useState(false);
  if (!plans.length && !e.place) return null;
  const f = findShelf(plans, e.place);
  const set = (place: ShelfPlace | undefined, location: string | undefined) => patch(db.equipment, e.id, { place, location });
  return (
    <div className="card">
      <div className="shelf-head">
        <h2 style={{ margin: 0 }}><Icon name="pin" />Emplacement{f ? ` : ${placeText(plans, f.plan, f.shelf, e.place!)}` : ''}</h2>
        {editable && <div className="toolbar" style={{ marginBottom: 0 }}>
          <button className="secondary small" onClick={() => setChoosing(true)}>{f ? 'Changer de place' : 'Placer sur le plan'}</button>
          {f && <button className="secondary small" onClick={() => set(undefined, undefined)}>Retirer</button>}
        </div>}
      </div>
      {f ? <PlaceView plan={f.plan} shelf={f.shelf} place={e.place!} /> : <p className="muted" style={{ margin: 0 }}>{e.location ? `Emplacement noté : ${e.location} (pas encore sur le plan).` : 'Pas de place fixe sur le plan du dépôt.'}</p>}
      {choosing && <PlaceChooser value={e.place} onClose={() => setChoosing(false)} onChoose={async (p, label) => { await set(p, label); setChoosing(false); }} />}
    </div>
  );
}

export function PlaceView({ plan, shelf, place }: { plan: StoragePlan; shelf: Shelf; place: ShelfPlace }) {
  return (
    <div className="place-box">
      <DepotPlan plan={plan} highlight={new Set([shelf.id])} compact />
      <ShelfFront shelf={shelf} mark={place} compact />
    </div>
  );
}
