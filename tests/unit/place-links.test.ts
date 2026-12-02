import { describe, expect, it } from 'vitest';
import { mapsUrl, placeLinks, placeLinksText } from '../../src/places';
import type { Contact } from '../../src/types';

const fields = [
  { id: 'park', label: 'Parking', entity: 'projet', type: 'lieu' },
  { id: 'art', label: 'Entrée artistes', entity: 'contact', type: 'lieu' },
  { id: 'park2', label: 'parking', entity: 'contact', type: 'lieu' },
  { id: 'note', label: 'Repas', entity: 'projet', type: 'texte' },
];
const venue = { id: 'v', type: 'lieu', company: 'Salle Y', address: 'Rue X 1', postalCode: '4000', city: 'Liège', custom: { art: '50.6, 5.5', park2: 'Parking du lieu' } } as unknown as Contact;

describe('liens Google Maps des lieux', () => {
  it('garde un lien, cherche une adresse ou des coordonnées, ignore le vide', () => {
    expect(mapsUrl('https://maps.app.goo.gl/xyz')).toBe('https://maps.app.goo.gl/xyz');
    expect(mapsUrl(' Rue X 1, Liège ')).toBe('https://www.google.com/maps/search/?api=1&query=Rue%20X%201%2C%20Li%C3%A8ge');
    expect(mapsUrl('50.6, 5.5')).toContain('query=50.6%2C%205.5');
    expect(mapsUrl('')).toBe('');
    expect(mapsUrl(true)).toBe('');
  });
  it('lieu du projet, puis champs « Lieu » du projet puis du lieu, sans doublon de nom', () => {
    const l = placeLinks({ custom: { park: 'https://maps.app.goo.gl/p', 'park:note': ' Barrière : code 1234 ', note: 'oui' } }, venue, undefined, fields);
    expect(l.map((x) => x.label)).toEqual(['Lieu', 'Parking', 'Entrée artistes']);
    expect(l[0].text).toBe('Salle Y, Rue X 1, 4000, Liège');
    expect(l[1].url).toBe('https://maps.app.goo.gl/p');
    expect(l[1].note).toBe('Barrière : code 1234');
    expect(l[2].note).toBeUndefined();
    // sans valeur sur le projet : le parking de la fiche du lieu est repris
    expect(placeLinks({}, venue, undefined, fields).map((x) => x.text)).toEqual(['Salle Y, Rue X 1, 4000, Liège', '50.6, 5.5', 'Parking du lieu']);
  });
  it('lieu en texte libre sans fiche, et texte du mail', () => {
    const l = placeLinks({ venue: 'Hall 3, Namur' }, undefined, undefined, fields);
    expect(l).toEqual([{ label: 'Lieu', text: 'Hall 3, Namur', url: mapsUrl('Hall 3, Namur') }]);
    const t = placeLinksText([...l, { label: 'Parking', text: 'https://maps.app.goo.gl/p', url: 'https://maps.app.goo.gl/p', note: 'Code 1234\nHauteur 2,10 m' }]);
    expect(t).toBe(`Plans d'accès :\n- Lieu (Hall 3, Namur) : ${mapsUrl('Hall 3, Namur')}\n- Parking : https://maps.app.goo.gl/p\n  Code 1234\n  Hauteur 2,10 m`);
    expect(placeLinksText([])).toBe('');
  });
});
