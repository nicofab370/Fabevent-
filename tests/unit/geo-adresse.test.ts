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
