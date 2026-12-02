import { describe, expect, it } from 'vitest';
import { applySelection, collectionsFor, withNeeds } from '../../src/rentmanSelect';

const data = {
  contacts: [{ id: 'rm-c-1', company: 'Client A', type: 'client' }, { id: 'rm-c-2', company: 'Salle B', type: 'lieu' }],
  categories: [{ id: 'rm-f-1', name: 'Son' }],
  equipment: [{ id: 'rm-e-1', name: 'SM58', quantity: 10, categoryId: 'rm-f-1' }, { id: 'rm-e-2', name: 'X12', quantity: 0, trackSerials: true }],
  units: [{ id: 'rm-u-1', equipmentId: 'rm-e-2', serial: 'A' }],
  people: [{ id: 'rm-p-1', name: 'Hugo' }],
  projects: [{ id: 'rm-p-10', name: 'Festival', clientId: 'rm-c-1', venueId: 'rm-c-2' }, { id: 'rm-p-11', name: 'Vieux' }],
  subprojects: [{ id: 'rm-s-1', projectId: 'rm-p-10' }, { id: 'rm-s-2', projectId: 'rm-p-11' }],
  lines: [{ id: 'rm-l-1', subprojectId: 'rm-s-1', equipmentId: 'rm-e-1' }, { id: 'rm-l-2', subprojectId: 'rm-s-2', equipmentId: 'rm-e-1' }],
  crew: [{ id: 'rm-pc-1', subprojectId: 'rm-s-1', personId: 'rm-p-1' }],
  docs: [{ id: 'rm-d-1', projectId: 'rm-p-10' }, { id: 'rm-d-2', projectId: 'rm-p-11' }],
  files: [{ id: 'f1', name: 'photo', photoOf: 'rm-e-1' }, { id: 'f2', name: 'plan', projectId: 'rm-p-11' }],
};

describe('import Rentman : choisir et attribuer', () => {
  it('un projet demande ses contacts, son matériel, son équipe et ses véhicules', () => {
    expect(withNeeds(['projets'])).toEqual(['contacts', 'materiel', 'equipe', 'vehicules', 'projets']);
    const c = collectionsFor(['contacts']).map((x) => [x].flat().join('|'));
    expect(c).toContain('projects'); // pour savoir qui est client ou lieu
    expect(new Set(c).size).toBe(c.length);
  });
  it('un projet décoché emporte ses sous-projets, lignes, documents et fichiers', () => {
    const out = applySelection(data, { projects: new Set(['rm-p-10']) });
    expect(out.subprojects!.map((x) => x.id)).toEqual(['rm-s-1']);
    expect(out.lines!.map((x) => x.id)).toEqual(['rm-l-1']);
    expect(out.docs!.map((x) => x.id)).toEqual(['rm-d-1']);
    expect(out.files!.map((x) => x.id)).toEqual(['f1']);
  });
  it('article, client ou technicien non importé (et absent de la base) : le lien est retiré, la ligne reste', () => {
    const out = applySelection(data, { equipment: new Set(), contacts: new Set(['rm-c-1']), people: new Set() });
    expect(out.lines!.find((l) => l.id === 'rm-l-1')!.equipmentId).toBeUndefined();
    expect(out.projects![0]).toMatchObject({ clientId: 'rm-c-1', venueId: undefined });
    expect(out.crew![0].personId).toBeUndefined();
    expect(out.units).toEqual([]);
    // déjà dans la base : le lien est gardé
    const kept = applySelection(data, { equipment: new Set() }, {}, new Set(['rm-e-1']));
    expect(kept.lines!.find((l) => l.id === 'rm-l-1')!.equipmentId).toBe('rm-e-1');
  });
  it('propriétaire et dépôt attribués : lot du matériel en vrac, unités du matériel numéroté', () => {
    const out = applySelection(data, {}, { owner: { 'rm-e-1': 'paul', 'rm-e-2': 'paul' }, depot: { 'rm-e-1': 'namur', 'rm-e-2': 'namur' }, contactType: { 'rm-c-1': 'fournisseur' } }, new Set(), 'liege');
    expect(out.equipment![0]).toMatchObject({ stock: { namur: 10 }, lots: [{ depotId: 'namur', ownerId: 'paul', qty: 10 }] });
    expect(out.units![0]).toMatchObject({ ownerId: 'paul', depotId: 'namur' });
    expect(out.contacts![0].type).toBe('fournisseur');
  });
});

import { mapRentman } from '../../tools/rentman-import/map.mjs';
import { crewAmount } from '../../src/utils';

describe('import Rentman : prix et coût de l’équipe (repris dans les devis)', () => {
  const rm = {
    projects: [{ id: 1, name: 'P' }],
    subprojects: [{ id: 1, project: '/projects/1', planperiod_start: '2027-01-10T08:00:00+01:00', planperiod_end: '2027-01-12T20:00:00+01:00' }],
    projectfunctions: [
      { id: 1, subproject: '/subprojects/1', project: '/projects/1', name: 'Technicien', quantity: 2, price_total: 1200, cost_total: 600 },
      { id: 2, subproject: '/subprojects/1', project: '/projects/1', name: 'Régisseur', quantity: 1, price_variable: 45, planperiod_start: '2027-01-10T08:00:00+01:00', planperiod_end: '2027-01-10T18:00:00+01:00' },
      { id: 3, subproject: '/subprojects/1', project: '/projects/1', name: 'Rigger', quantity: 1, price: 300, discount: 10 },
    ],
    projectcrew: [{ id: 1, function: '/projectfunctions/1', crewmember: '/crew/5', cost_variable: 30 }],
  };
  const crew = mapRentman(rm).data.crew as unknown as Parameters<typeof crewAmount>[0][] & { function: string; billable: boolean }[];
  const s = { overtimeAfter: 10, overtimeRate: 50 };
  it('total du poste : même montant que dans Rentman (2 techniciens × 3 jours = 1 200 €)', () => {
    const tech = crew.filter((c) => c.function === 'Technicien');
    expect(tech.reduce((a, c) => a + crewAmount(c, s).billed, 0)).toBeCloseTo(1200, 2);
    expect(tech.every((c) => c.billable)).toBe(true);
  });
  it('prix à l’heure et remise', () => {
    const reg = crew.find((c) => c.function === 'Régisseur')!;
    expect(reg).toMatchObject({ rate: 45, rateUnit: 'heure' });
    expect(crewAmount(reg, s).billed).toBeCloseTo(450, 2); // 10 h
    expect(crew.find((c) => c.function === 'Rigger')!.rate).toBe(270);
  });
  it('coût : celui du technicien affecté, sinon celui du poste', () => {
    const tech = crew.filter((c) => c.function === 'Technicien');
    expect(tech.map((c) => [c.cost, c.costUnit])).toEqual([[30, 'heure'], [100, 'jour']]);
  });
});
