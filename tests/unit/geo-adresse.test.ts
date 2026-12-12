import { describe, expect, it } from 'vitest';
import { addressVariants } from '../../src/geo';

describe('addressVariants', () => {
  it('retire le nom du lieu devant la rue', () => {
    const v = addressVariants('Tour & Taxis - Sheds Rue Picard 3 1000 Bruxelles');
    expect(v[0]).toBe('Tour & Taxis - Sheds Rue Picard 3 1000 Bruxelles');
    expect(v).toContain('Rue Picard 3 1000 Bruxelles');
    expect(v[v.length - 1]).toBe('1000 Bruxelles');
  });
  it('lieu séparé par une virgule, rues en néerlandais', () => {
    expect(addressVariants('Forest National, Avenue Victor Rousseau 208, 1190 Forest')).toContain('Avenue Victor Rousseau 208, 1190 Forest');
    expect(addressVariants('Kortrijk Xpo Doorniksesteenweg 216 8500 Kortrijk')).toContain('8500 Kortrijk');
  });
  it('une adresse simple reste seule ou presque', () => {
    expect(addressVariants('Rue Picard 3, 1000 Bruxelles')[0]).toBe('Rue Picard 3, 1000 Bruxelles');
  });
});

import { knownPlaceAddress, pastKm } from '../../src/prestations';

describe('lieux connus', () => {
  const lieux = [
    { type: 'lieu' as const, company: 'La Sucrerie', address: 'Chaussée de la Sucrerie 1', postalCode: '1300', city: 'Wavre' },
    { type: 'client' as const, company: 'Sucrerie SA', address: 'Rue X 1' },
  ];
  it('retrouve l’adresse d’un lieu donné par son nom', () => {
    expect(knownPlaceAddress('la sucrerie', lieux)?.address).toBe('Chaussée de la Sucrerie 1, 1300 Wavre');
    expect(knownPlaceAddress('Concert à La Sucrerie', lieux)?.name).toBe('La Sucrerie');
    expect(knownPlaceAddress('Sucrerie', lieux)).toBeUndefined();
  });
  it('reprend les km de la dernière presta au même lieu', () => {
    const ps = [
      { id: 'a', location: 'La Sucrerie', oneWayKm: 30, start: '2026-10-01T08:00' },
      { id: 'b', location: 'la  sucrerie', oneWayKm: 32, start: '2026-11-01T08:00' },
      { id: 'c', location: 'La Sucrerie', oneWayKm: 80, start: '2026-12-01T08:00', companyVehicle: true },
    ];
    expect(pastKm('La Sucrerie', ps, 'x')).toEqual({ km: 32, start: '2026-11-01T08:00' });
    expect(pastKm('Ailleurs', ps)).toBeUndefined();
  });
});

import { parsePlace } from '../../src/geo';
describe('parsePlace', () => {
  it('nom + adresse', () => {
    expect(parsePlace('Tour & Taxis - Sheds Rue Picard 3 1000 Bruxelles')).toEqual({ name: 'Tour & Taxis - Sheds', address: 'Rue Picard 3', postalCode: '1000', city: 'Bruxelles' });
    expect(parsePlace('Forest National, Avenue Victor Rousseau 208, 1190 Forest')).toEqual({ name: 'Forest National', address: 'Avenue Victor Rousseau 208', postalCode: '1190', city: 'Forest' });
    expect(parsePlace('Kortrijk Xpo, Doorniksesteenweg 216, 8500 Kortrijk')).toEqual({ name: 'Kortrijk Xpo', address: 'Doorniksesteenweg 216', postalCode: '8500', city: 'Kortrijk' });
  });
  it('nom seul, adresse seule', () => {
    expect(parsePlace('La Sucrerie')).toEqual({ name: 'La Sucrerie' });
    expect(parsePlace('Rue Picard 3, 1000 Bruxelles')).toEqual({ address: 'Rue Picard 3', postalCode: '1000', city: 'Bruxelles' });
  });
});
