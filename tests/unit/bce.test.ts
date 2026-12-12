import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { applyBce, bceNumber, bceSummary, fmtBce, legalAbbr, type BceEntity } from '../../src/lookup';

/*
 * Fiches clients et fournisseurs remplies depuis la Banque-Carrefour des Entreprises (recherche publique) :
 * lecture des pages (server/_bce.php, balisage repris des vraies pages de kbopub.economie.fgov.be) et remplissage.
 */

const hasPhp = spawnSync('php', ['-v']).status === 0;
const lib = resolve(__dirname, '../../server/_bce.php');
const dir = mkdtempSync(join(tmpdir(), 'fe-bce-'));
function php(code: string): unknown {
  const f = join(dir, `t${Math.random().toString(36).slice(2)}.php`);
  writeFileSync(f, `<?php\n$_SERVER['SCRIPT_FILENAME'] = 'test';\nrequire ${JSON.stringify(lib)};\n${code}`);
  const r = spawnSync('php', [f], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(r.stderr || r.stdout);
  return JSON.parse(r.stdout);
}
const phpStr = (s: string) => `'${s.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;

const ENTITY = `<html><body><table>
<tr><td class="I" colspan="4"><h2>Généralités</h2></td></tr>
<tr><td class="QL">Numéro d'entreprise:</td><td class="QL" colspan="3">0417.497.106 <span class="upd">(Ce numéro d'entreprise remplace 0649.641.563)</span></td></tr>
<tr><td class="RL">Statut:</td><td class="RL" colspan="3"><strong><span class="pageactief">Actif</span></strong></td></tr>
<tr><td class="QL">Situation juridique:
	</td><td class="QL" colspan="3"><strong><span class="pageactief">Situation normale</span></strong><br/><span class="upd">Depuis le 10 octobre 2016</span><br/></td></tr>
<tr><td class="RL">Date de début:</td><td class="RL" colspan="3">2 août 1977<br/></td></tr>
<tr><td class="QL">Dénomination:</td><td class="QL" colspan="3">Fabri Événements<br/><span class="upd">Dénomination en français, depuis le 11 octobre 2016</span><br/>FABRI<br/><span class="upd">Langue non spécifiée</span><br/></td></tr>
<tr><td class="QL">Adresse du siège:</td><td class="QL" colspan="3">
		Grand-Place&nbsp;1
	<br/>1000&nbsp;Bruxelles
	<span class="upd"><br/>Depuis le 11 octobre 2016</span></td></tr>
<tr><td class="RL">Numéro de téléphone:
	</td><td class="RL" colspan="3">02 123 45 67</td></tr>
<tr><td class="RL">E-mail:
	</td><td class="RL" colspan="3">Pas de données reprises dans la BCE.</td></tr>
<tr><td class="QL">Adresse web:
	</td><td class="QL" colspan="3">www.fabri.example</td><td class="QL">Depuis le 1 mars 1996</td></tr>
<tr><td class="RL">Type d'entité:
	</td><td class="RL" colspan="3">Personne morale</td></tr>
<tr><td class="QL">Forme légale:
	</td><td class="QL" colspan="3">
		Société à responsabilité limitée (3)
		<br/><span class="upd">Depuis le 11 octobre 2016</span></td></tr>
<tr><td class="RL">Nombre d'unités d'établissement (UE):
	</td><td class="RL" colspan="2"><strong>2</strong>&nbsp;<a href="vestiginglijst.html?ondernemingsnummer=417497106">Liste UE</a></td></tr>
<tr><td class="QL" colspan="3">Assujettie à la TVA <span class="upd">Depuis le 1 novembre 1977</span></td></tr>
<tr><td class="I" colspan="3"><h2>Activités TVA Code Nacebel version 2025<sup>(1)</sup></h2></td></tr>
<tr><td class="QL" colspan="3">TVA 2025&nbsp;
	<a href="naceToelichting.html?nace.code=90020">90.020</a>
	&nbsp;-&nbsp;
	Activités de soutien au spectacle vivant<br/><span class="upd">Depuis le 1 janvier 2025</span></td></tr>
</table></body></html>`;

const STRUCK = `<table><tr><td>Numéro d'entreprise:</td><td>0402.586.226</td></tr><tr><td>Statut:</td><td>Actif</td></tr>
<tr><td>Dénomination:</td><td>A.R.T.O.<br/><span class="upd">Langue non spécifiée</span></td></tr>
<tr><td>Radiation d'office:</td><td>Radiation suite au non-dépôt des comptes annuels</td></tr>
<tr><td>Type d'entité:</td><td>Personne morale</td></tr></table>`;

const SEARCH = `<table><tbody>
<tr><td>1</td><td>ENT PM&nbsp;<br/> Actif</td><td><a href="toonondernemingps.html?ondernemingsnummer=402586226"> 0402.586.226</a><br/><span class="upd">26 janvier 1967<br/></span><span class="updboldred">Entité radiée d'office</span></td>
<td class="nowrap">-</td><td class="benaming">A.R.T.O.</td><td class="">Rue Jennart&nbsp;42<br/>1080&nbsp;Molenbeek-Saint-Jean<br/></td></tr>
<tr><td>2</td><td>ENT PM&nbsp;<br/> Actif</td><td><a href="toonondernemingps.html?ondernemingsnummer=473449575"> 0473.449.575</a><br/></td>
<td class="nowrap">-</td><td class="benaming">A.R.T.O. CREATIEF 2</td><td class="">Innovatie&nbsp;1<br/>6921 RN&nbsp;Duiven<br/></td></tr>
<tr><td>3</td><td>ENT PP&nbsp;<br/> Actif</td><td><a href="toonondernemingps.html?ondernemingsnummer=1035635841"> 1035.635.841</a><br/></td>
<td class="nowrap">-</td><td class="benaming">Indépendant</td><td class=""></td></tr>
</tbody></table>`;

const UNITS = `<table class="table" id="vestiginglist"><thead><tr><th>n</th></tr></thead><tbody>
<tr class="odd"><td>1</td><td> Actif </td><td><a href="toonvestigingps.html?vestigingsnummer=2386403403">2.386.403.403</a><br/></td><td>1 mars 2026</td><td>Atelier</td>
<td>Rue de l&#039;Église&nbsp;3<br/>1410&nbsp;Waterloo<br/>Depuis le 1 mars 2026</td></tr></tbody></table>`;

describe.skipIf(!hasPhp)('lecture des pages de la BCE (server/_bce.php)', () => {
  it('fiche : nom officiel, forme légale, statut, adresse du siège, contact, TVA, activité', () => {
    expect(php(`echo json_encode(fe_bce_parse_entity(${phpStr(ENTITY)}));`)).toEqual({
      number: '0417497106', name: 'Fabri Événements', abbreviation: '', status: 'Actif', situation: 'Situation normale', struck: false, person: false,
      legalForm: 'Société à responsabilité limitée', start: '2 août 1977', address: 'Grand-Place 1', postalCode: '1000', city: 'Bruxelles',
      phone: '02 123 45 67', email: '', website: 'https://www.fabri.example', vat: true, activity: '90.020 – Activités de soutien au spectacle vivant', units: 2,
    });
  });
  it('entreprise radiée d\'office, pas assujettie ; page sans entreprise → null', () => {
    expect(php(`echo json_encode(fe_bce_parse_entity(${phpStr(STRUCK)}));`)).toMatchObject({ number: '0402586226', name: 'A.R.T.O.', struck: true, vat: false, address: '' });
    expect(php(`echo json_encode(fe_bce_parse_entity('<html><body>Aucun résultat</body></html>'));`)).toBeNull();
  });
  it('recherche par nom : numéro, nom, adresse (code postal belge ou néerlandais), radiée, indépendant', () => {
    expect(php(`echo json_encode(fe_bce_parse_search(${phpStr(SEARCH)}));`)).toEqual([
      { number: '0402586226', person: false, status: 'Actif', struck: true, name: 'A.R.T.O.', address: 'Rue Jennart 42', postalCode: '1080', city: 'Molenbeek-Saint-Jean' },
      { number: '0473449575', person: false, status: 'Actif', struck: false, name: 'A.R.T.O. CREATIEF 2', address: 'Innovatie 1', postalCode: '6921 RN', city: 'Duiven' },
      { number: '1035635841', person: true, status: 'Actif', struck: false, name: 'Indépendant', address: '', postalCode: '', city: '' },
    ]);
  });
  it('établissements d\'un indépendant : adresse reprise', () => {
    expect(php(`echo json_encode(fe_bce_parse_units(${phpStr(UNITS)}));`)).toEqual([
      { number: '2386403403', status: 'Actif', name: 'Atelier', address: "Rue de l'Église 3", postalCode: '1410', city: 'Waterloo' },
    ]);
  });
  it('n° d\'entreprise : formats acceptés et contrôle modulo 97', () => {
    expect(php(`echo json_encode([fe_bce_number('BE 0417.497.106'), fe_bce_number('417497106'), fe_bce_number('0417497107'), fe_bce_number('12')]);`))
      .toEqual(['0417497106', '0417497106', null, null]);
  });
});

describe('remplissage d\'une fiche depuis la BCE', () => {
  const e: BceEntity = {
    number: '0417497106', name: 'Fabri Événements', status: 'Actif', struck: false, person: false, legalForm: 'Société à responsabilité limitée',
    address: 'Grand-Place 1', postalCode: '1000', city: 'Bruxelles', phone: '02 123 45 67', email: '', website: 'https://www.fabri.example', vat: true,
    activity: '90.020 – Activités de soutien au spectacle vivant',
  };
  it('numéro, format, forme légale abrégée', () => {
    expect(bceNumber('BE0417.497.106')).toBe('0417497106');
    expect(bceNumber('0417 497 107')).toBeNull();
    expect(fmtBce('0417497106')).toBe('0417.497.106');
    expect(legalAbbr('Société à responsabilité limitée')).toBe('SRL');
    expect(legalAbbr('Naamloze vennootschap')).toBe('NV');
    expect(legalAbbr('Personne physique')).toBe('');
  });
  it('nouvelle fiche : tout rempli, nom officiel avec la forme légale', () => {
    expect(applyBce({ type: 'client', company: '' }, e)).toEqual({
      type: 'client', company: 'Fabri Événements SRL', address: 'Grand-Place 1', postalCode: '1000', city: 'Bruxelles', country: 'BE',
      siret: '0417.497.106', vatNumber: 'BE0417497106', peppolId: '0208:0417497106', phone: '02 123 45 67', email: undefined, website: 'https://www.fabri.example',
    });
  });
  it('fiche existante : nom, téléphone et Peppol saisis gardés ; pas de n° de TVA si non assujettie', () => {
    const r = applyBce({ type: 'fournisseur', company: 'Fabri', phone: '0470 00 00 00', peppolId: '9925:BE0417497106', vatNumber: '' }, { ...e, vat: false });
    expect(r).toMatchObject({ company: 'Fabri', phone: '0470 00 00 00', peppolId: '9925:BE0417497106', vatNumber: '', siret: '0417.497.106', city: 'Bruxelles' });
    expect(bceSummary({ ...e, vat: false, struck: true })).toMatchObject({ ok: false });
    expect(bceSummary({ ...e, vat: false, struck: true }).text).toContain('radiée d’office, pas assujettie à la TVA');
    expect(bceSummary(e).ok).toBe(true);
  });
});
