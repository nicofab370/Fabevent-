import { describe, expect, it } from 'vitest';
import { roomOrderOf } from '../../src/components/DocRender';
import { kitsTogether } from '../../src/documents';

describe('documents : contenu des kits sous le kit, ordre des éléments des sous-projets', () => {
  it('le contenu d’un kit suit sa ligne, même avec un numéro d’ordre plus loin', () => {
    const l = (id: string, parentLineId?: string) => ({ id, parentLineId });
    const out = kitsTogether([l('kit'), l('a'), l('b'), l('p1', 'kit'), l('acc', 'a'), l('p2', 'kit'), l('orphelin', 'absent')]).map((x) => x.id);
    expect(out).toEqual(['kit', 'p1', 'p2', 'a', 'acc', 'b', 'orphelin']);
  });
  it('aucune ligne perdue, même avec une boucle parent ↔ enfant', () => {
    expect(kitsTogether([{ id: 'x', parentLineId: 'y' }, { id: 'y', parentLineId: 'x' }]).map((x) => x.id).sort()).toEqual(['x', 'y']);
  });
  it('ordre des éléments : réglé par type, feuille de route = personnel avant le matériel', () => {
    expect(roomOrderOf('devis')).toEqual(['horaires', 'materiel', 'personnel', 'transport']);
    expect(roomOrderOf('feuille_route')).toEqual(['horaires', 'personnel', 'materiel', 'transport']);
    expect(roomOrderOf('bon_sortie', ['transport', 'inconnu'])).toEqual(['transport', 'horaires', 'materiel', 'personnel']);
  });
});
