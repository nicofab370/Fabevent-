/**
 * Base de démonstration : données fictives pour tester l'application.
 * Elle vit dans sa propre base « demo », séparée des vraies données.
 */
import { clearUndo } from './undo';
import { db, defaultSettings, DEFAULT_PROJECT_TYPES, suppressLog, TABLES } from './db';
import { createDocument } from './documents';
import { DEFAULT_MOMENTS } from './invoicing';
import type { ContactType, Equipment, PeriodKind, ProjectStatus } from './types';
import { nowIso, syncPeriods, toLocalInput, uid } from './utils';
import { tripKm, vehiclePrice } from './geo';
import { copyProject } from './projectOps';
import { articleCode, unitSuffix } from './codegen';
import { placeText } from './plans';

export const DEMO_WORKSPACE = 'demo';

const t = nowIso();
const base = () => ({ id: uid(), createdAt: t, updatedAt: t });

/** Date relative à aujourd'hui (jours), à l'heure donnée. */
function at(days: number, hour = 8, minute = 0): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  d.setHours(hour, minute, 0, 0);
  return toLocalInput(d);
}
function dayOnly(days: number): string {
  return at(days).slice(0, 10);
}

export async function seedDemo() {
  suppressLog(true);
  try {
    await seedAll();
  } finally {
    suppressLog(false);
    clearUndo();
  }
}

const DEPOT_LIEGE = 'depot-liege';
const DEPOT_NAMUR = 'depot-namur';
const OWNER_PAUL = 'owner-paul';

async function seedAll() {
  await db.transaction('rw', TABLES.map((n) => db.table(n)), async () => {
    for (const n of TABLES) await db.table(n).clear();
  });

  await db.settings.put({
    ...defaultSettings,
    company: {
      name: 'FabEvent Démo SRL',
      address: 'Rue de l\'Exemple 12\n4000 Liège\nBelgique',
      street: 'Rue de l\'Exemple 12', postalCode: '4000', city: 'Liège', country: 'BE',
      email: 'contact@exemple.be', phone: '+32 4 000 00 00',
      vatNumber: 'BE0000000097', siret: '0000.000.097', iban: 'BE00 0000 0000 0000', bic: 'GEBABEBB', rpm: 'SRL · RPM Liège, division Liège',
      peppolId: '0208:0000000097',
    },
    vatRate: 21,
    pricePerKm: 1.1,
    customFields: [
      { id: 'cf-repas', label: 'Repas fourni', entity: 'projet', type: 'oui_non' }, { id: 'cf-acces', label: 'Accès livraison', entity: 'projet', type: 'texte' },
      { id: 'cf-proba', label: 'Probabilité', entity: 'projet', type: 'liste', choices: ['Faible', 'Moyenne', 'Forte'], inList: true },
      { id: 'cf-parking', label: 'Parking', entity: 'projet', type: 'lieu' }, { id: 'cf-artistes', label: 'Entrée artistes', entity: 'contact', type: 'lieu' },
    ],
    invoiceMoments: DEFAULT_MOMENTS,
    insurancePct: 0,
    terms: 'Le matériel reste la propriété du loueur. Toute casse ou perte est facturée à sa valeur de remplacement.\nAnnulation moins de 7 jours avant la prestation : 50 % du montant est dû.',
    crewFunctions: [
      { name: 'Technicien', dayRate: 280, hourRate: 35 },
      { name: 'Régisseur son', dayRate: 380, hourRate: 45 },
      { name: 'Éclairagiste', dayRate: 360, hourRate: 42 },
      { name: 'Technicienne vidéo', dayRate: 340 },
      { name: 'Rigger', dayRate: 420 },
      { name: 'Roadie', dayRate: 220 },
    ],
    defaultTrips: 2,
    // les prestations : 30 % à la commande, le solde après ; les autres types : une facture après
    projectTypes: DEFAULT_PROJECT_TYPES.map((t) => (t.name === 'Prestation' ? { ...t, moments: ['m_acompte', 'm_solde'] } : t)),
    depots: [
      { id: DEPOT_LIEGE, letter: 'F', name: 'Dépôt Liège', street: 'Rue de l\'Exemple 12', postalCode: '4000', city: 'Liège', country: 'BE' },
      { id: DEPOT_NAMUR, letter: 'N', name: 'Dépôt Namur', street: 'Rue du Dépôt 5', postalCode: '5000', city: 'Namur', country: 'BE' },
    ],
    // matériel géré au dépôt de Namur mais qui appartient à quelqu'un d'autre
    owners: [{ id: OWNER_PAUL, name: 'Paul Lambert (démo)' }],
    footer: 'Données fictives — base de démonstration FabEvent.',
  });

  /* ---------- Contacts ---------- */
  const contact = async (type: ContactType, company: string, extra: Record<string, unknown> = {}) => {
    const c = { ...base(), type, company, country: 'BE', ...extra };
    await db.contacts.put(c as never);
    return c.id;
  };
  const cNamur = await contact('client', 'Ville de Namur (démo)', { city: 'Namur', postalCode: '5000', address: 'Hôtel de Ville', email: 'evenements@exemple.be', vatNumber: 'BE0000000196', peppolId: '0208:0000000196', persons: [
      { id: 'pers-julie', departmentId: 'dep-evt', name: 'Julie Martin', role: 'Cheffe de service', phone: '+32 81 00 00 01', email: 'julie.martin@exemple.be' },
      { id: 'pers-marc', departmentId: 'dep-evt', name: 'Marc Lambert', role: 'Régie technique', phone: '+32 81 00 00 02' },
      { id: 'pers-anne', departmentId: 'dep-culture', name: 'Anne Collin', role: 'Programmatrice', email: 'anne.collin@exemple.be' },
      { id: 'pers-luc', departmentId: 'dep-culture', name: 'Luc Henrard', role: 'Assistant' },
      { id: 'pers-compta', name: 'Service comptabilité', email: 'factures@exemple.be' },
    ],
    departments: [
      { id: 'dep-evt', name: 'Événements', email: 'evenements@exemple.be', phone: '+32 81 00 00 00' },
      { id: 'dep-culture', name: 'Culture', email: 'culture@exemple.be', address: 'Rue Rogier 9', postalCode: '5000', city: 'Namur' },
    ],
    discounts: { equipment: 10, total: 5 } });
  const cFestival = await contact('client', 'Festival des Lumières ASBL (démo)', { city: 'Liège', postalCode: '4020', email: 'prod@exemple.be', peppolId: '0208:0000000295', persons: [{ name: 'Sophie Renard', role: 'Directrice de production' }] });
  const cHotel = await contact('client', 'Hôtel Le Château (démo)', { city: 'Spa', postalCode: '4900', email: 'seminaires@exemple.be', persons: [{ name: 'Thomas Leclercq', role: 'Responsable séminaires' }] });
  const cAgence = await contact('client', 'Agence EventPro (démo)', { city: 'Bruxelles', postalCode: '1000', email: 'projets@exemple.be', vatNumber: 'BE0000000394', peppolId: '0208:0000000394', persons: [{ name: 'Nadia Benali', role: 'Chef de projet' }] });
  const cEcole = await contact('client', 'Lycée Saint-Jean (démo)', { city: 'Huy', postalCode: '4500' });
  const cNL = await contact('client', 'Evenementen Limburg BV (démo)', { city: 'Maastricht', postalCode: '6211', country: 'NL', address: 'Markt 1', language: 'nl', vatNumber: 'NL000000000B01', peppolId: '0106:00000000', vatRegime: 'autoliquidation', persons: [{ name: 'Joost de Vries', role: 'Productie' }] });
  const cDupont = await contact('client', 'Mariage Dupont-Lemaire (démo)', { firstName: 'Claire', lastName: 'Dupont', phone: '+32 470 00 00 00' });
  const cSono = await contact('fournisseur', 'SonoRent — confrère (démo)', { city: 'Verviers', email: 'location@exemple.be' });
  await contact('fournisseur', 'LightPro Location (démo)', { city: 'Namur', email: 'info@exemple.be' });
  const cRigging = await contact('soustraitant', 'Rigging Services (démo)', { city: 'Liège', address: 'Rue des Ponts 8', postalCode: '4020', email: 'planning@exemple.be' });
  const cPalais = await contact('lieu', 'Palais des Congrès (démo)', { city: 'Liège', postalCode: '4020', address: 'Esplanade de l\'Europe 2' });
  const cBoverie = await contact('lieu', 'Parc de la Boverie (démo)', { city: 'Liège', postalCode: '4020', address: 'Parc de la Boverie 3' });

  /* ---------- Catégories et matériel ---------- */
  const cats: Record<string, string> = {};
  const LETTERS: Record<string, string> = { Son: 'S', Lumière: 'L', Vidéo: 'V', Structure: 'R', Câblage: 'C', Énergie: 'E', Consommables: 'CO' };
  for (const name of ['Son', 'Lumière', 'Vidéo', 'Structure', 'Câblage', 'Énergie', 'Consommables']) {
    const c = { ...base(), name, letter: LETTERS[name] };
    await db.categories.put(c);
    cats[name] = c.id;
  }
  // sous-catégories (Son › Micro…) : « Son/Micro » dans la liste ci-dessous
  const catOf = async (path: string) => {
    if (cats[path]) return cats[path];
    const [main, sub] = path.split('/');
    const c = { ...base(), name: sub, parentId: cats[main] };
    await db.categories.put(c);
    return (cats[path] = c.id);
  };
  const eq: Record<string, string> = {};
  const eqCode: Record<string, string> = {};
  let num = 1;
  // codes F-S-0001… (dépôt F = Liège) ; l'ancienne étiquette DEMO-… reste lisible au scan
  const item = async (key: string, cat: string, name: string, quantity: number, dailyPrice: number, extra: Partial<Equipment> = {}) => {
    const code = articleCode('F', extra.isKit ? 'K' : LETTERS[cat.split('/')[0]], num++);
    const e: Equipment = { ...base(), name, categoryId: await catOf(cat), quantity, dailyPrice, isKit: false, kitItems: [], code, barcode: 'DEMO-' + key.toUpperCase(), ...extra };
    eqCode[key] = e.code || code;
    await db.equipment.put(e);
    eq[key] = e.id;
    return e.id;
  };
  // Câblage et énergie (d'abord, pour servir d'accessoires)
  await item('xlr10', 'Câblage', 'Câble XLR 10 m', 80, 2, { weight: 0.6, location: 'Bac C1' });
  await item('xlr5', 'Câblage', 'Câble XLR 5 m', 60, 1.5, { weight: 0.4, location: 'Bac C1' });
  await item('nl4', 'Câblage', 'Câble NL4 15 m', 30, 3, { weight: 1.5, location: 'Bac C2' });
  await item('dmx', 'Câblage', 'Câble DMX 10 m', 50, 2, { weight: 0.5, location: 'Bac C3' });
  await item('pc16', 'Énergie', 'Rallonge 16 A 10 m', 40, 3, { weight: 1.8, location: 'Bac E1', inspectionMonths: 12 });
  await item('p17', 'Énergie', 'Rallonge P17 32 A tétra 25 m', 8, 12, { weight: 9, location: 'Rack E2', inspectionMonths: 12 });
  await item('distro', 'Énergie', 'Armoire de distribution 63 A', 3, 45, { weight: 28, location: 'Rack E3', inspectionMonths: 12, replacementValue: 1800 });
  // Son
  await item('x12', 'Son/Diffusion', 'Enceinte L-Acoustics X12', 8, 45, { weight: 20, replacementValue: 3200, location: 'Rack S1', inspectionMonths: 12, accessories: [{ equipmentId: eq.nl4, qty: 1, free: true }] });
  await item('dxr', 'Son/Diffusion', 'Enceinte Yamaha DXR12 (remplacement)', 4, 30, { weight: 19, replacementValue: 900, location: 'Rack S5' });
  await db.equipment.update(eq.x12, { alternatives: [eq.dxr] });
  await item('mg', 'Son/Console', 'Console analogique Mackie (ancienne)', 1, 20, { archived: true });
  await item('sub', 'Son/Diffusion', 'Caisson SB18', 4, 60, { weight: 52, replacementValue: 4100, location: 'Rack S2', accessories: [{ equipmentId: eq.nl4, qty: 1, free: true, optional: true }] });
  await item('ampli', 'Son/Diffusion', 'Amplificateur LA4X', 3, 70, { weight: 13, replacementValue: 5500, location: 'Rack S3', inspectionMonths: 12, trackSerials: true });
  await item('cl5', 'Son/Console', 'Console Yamaha CL5', 1, 250, { weight: 36, replacementValue: 22000, location: 'Flight F1', trackSerials: true, inspectionMonths: 12 });
  await item('qu16', 'Son/Console', 'Console Allen & Heath Qu-16', 2, 80, { weight: 12, replacementValue: 2300, location: 'Flight F2', trackSerials: true });
  await item('sm58', 'Son/Micro', 'Micro Shure SM58', 16, 5, { weight: 0.3, location: 'Valise M1', accessories: [{ equipmentId: eq.xlr10, qty: 1, free: true }] });
  await item('hf', 'Son/Micro', 'Micro HF Shure ULX-D main', 6, 35, { weight: 1.2, replacementValue: 1400, location: 'Valise M2', trackSerials: true });
  await item('di', 'Son/Micro', 'Boîte de direct DI passive', 10, 4, { weight: 0.5, location: 'Valise M1' });
  await item('pied', 'Son/Micro', 'Pied de micro perche', 20, 3, { weight: 2.5, location: 'Bac S4' });
  // Lumière
  await item('par', 'Lumière/Projecteurs', 'Projecteur PAR LED 18×10 W', 32, 8.5, { weight: 3.2, location: 'Rack L1', inspectionMonths: 12, accessories: [{ equipmentId: eq.dmx, qty: 1, free: true }, { equipmentId: eq.pc16, qty: 1, free: true }] });
  await item('lyre', 'Lumière/Projecteurs', 'Lyre wash Robe LEDWash 600', 8, 55, { weight: 15, replacementValue: 4500, location: 'Flight L2', inspectionMonths: 12, trackSerials: true, accessories: [{ equipmentId: eq.dmx, qty: 1, free: true }] });
  await item('spot', 'Lumière/Projecteurs', 'Lyre spot Robe Esprite', 4, 95, { weight: 28, replacementValue: 9000, location: 'Flight L3', inspectionMonths: 12, trackSerials: true });
  await item('grandma', 'Lumière/Console', 'Console grandMA3 compact', 1, 220, { weight: 25, replacementValue: 18000, location: 'Flight L4', trackSerials: true });
  await item('fumee', 'Lumière/Effets', 'Machine à brouillard', 4, 30, { weight: 8, location: 'Bac L5', inspectionMonths: 12 });
  // Vidéo
  await item('vp', 'Vidéo', 'Vidéoprojecteur 10 000 lm', 2, 180, { weight: 18, replacementValue: 9500, location: 'Flight V1', trackSerials: true, contents: [{ name: 'Télécommande', qty: 1 }, { name: 'Câble HDMI 5 m', qty: 1 }, { name: 'Câble secteur', qty: 1 }] });
  await item('ecran', 'Vidéo', 'Écran de projection 4 × 3 m', 3, 60, { weight: 22, location: 'Rack V2' });
  await item('tv', 'Vidéo', 'Écran TV 65″ sur pied', 6, 75, { weight: 30, location: 'Rack V3' });
  // Structure
  await item('truss', 'Structure', 'Truss 3 m triangulaire', 24, 12, { weight: 14, location: 'Zone T' });
  await item('tour', 'Structure', 'Tour de levage 5 m', 4, 40, { weight: 60, location: 'Zone T', inspectionMonths: 12 });
  await item('pratic', 'Structure', 'Praticable 2 × 1 m', 30, 15, { weight: 25, location: 'Zone P' });
  // Consommables
  await item('gaffer', 'Consommables', 'Gaffer noir 50 mm', 40, 12, { kind: 'vente', costPrice: 6.5, location: 'Étagère X1' });
  await item('piles', 'Consommables', 'Piles AA (lot de 24)', 25, 18, { kind: 'vente', costPrice: 9, location: 'Étagère X1' });
  await item('gel', 'Consommables', 'Feuille de gélatine couleur', 60, 7, { kind: 'vente', costPrice: 3.2, location: 'Étagère X2' });
  // Kits
  await item('kitconf', 'Son', 'Pack conférence (2 enceintes + console + 2 micros)', 0, 160, {
    isKit: true, kitItems: [{ equipmentId: eq.x12, qty: 2 }, { equipmentId: eq.qu16, qty: 1 }, { equipmentId: eq.sm58, qty: 2 }, { equipmentId: eq.pied, qty: 2 }],
  });
  await item('kitpar', 'Lumière', 'Pack ambiance 8 PAR LED', 0, 60, { isKit: true, kitItems: [{ equipmentId: eq.par, qty: 8 }] });

  // Stock au dépôt de Namur (le reste est à Liège)
  for (const [key, n] of [['par', 8], ['x12', 2], ['tv', 2], ['pc16', 10], ['truss', 4], ['sm58', 4]] as [string, number][]) {
    await db.equipment.update(eq[key], { stock: { [DEPOT_NAMUR]: n } });
  }
  // à Namur, une partie du matériel est à Paul : 6 des 8 PAR et les 2 écrans TV ; ses dates bloquées le mois prochain
  await db.equipment.update(eq.par, { lots: [{ depotId: DEPOT_NAMUR, qty: 2 }, { depotId: DEPOT_NAMUR, ownerId: OWNER_PAUL, qty: 6 }] });
  await db.equipment.update(eq.tv, { lots: [{ depotId: DEPOT_NAMUR, ownerId: OWNER_PAUL, qty: 2 }] });
  await db.ownerBlocks.put({ ...base(), ownerId: OWNER_PAUL, start: at(30), end: at(33), note: 'Son festival (démo)', lines: [{ equipmentId: eq.par, qty: 6 }] });

  // Unités pour le matériel suivi par numéro de série
  const serials: [string, number, string][] = [['ampli', 3, 'LA4X'], ['cl5', 1, 'CL5'], ['qu16', 2, 'QU16'], ['hf', 6, 'ULXD'], ['lyre', 8, 'LW600'], ['spot', 4, 'ESP'], ['grandma', 1, 'MA3'], ['vp', 2, 'VP10K']];
  for (const [key, n, prefix] of serials) {
    for (let i = 1; i <= n; i++) {
      const serial = `${prefix}-${String(1000 + i)}`;
      await db.units.put({ ...base(), equipmentId: eq[key], number: i, serial, barcode: `${eqCode[key]}-${unitSuffix(i)}`, extraCodes: ['SN-' + serial], status: 'ok', depotId: key === 'qu16' && i === 2 ? DEPOT_NAMUR : DEPOT_LIEGE, lastInspection: dayOnly(-300 - i * 10) });
    }
  }
  // Plan du dépôt de Liège : racks et zones vus de dessus, articles rangés à leur place fixe
  {
    const S = (id: string, name: string, x: number, y: number, w: number, h: number, levels: number, cols: number, color: string) => ({ id, name, x, y, w, h, levels, cols, color });
    const shelves = [
      S('rs', 'Rack S', 100, 100, 400, 80, 5, 1, '#2563eb'), S('rl', 'Rack L', 600, 100, 400, 80, 5, 1, '#d97706'),
      S('re', 'Rack E', 1100, 100, 300, 80, 3, 1, '#dc2626'), S('rv', 'Rack V', 1500, 100, 300, 80, 3, 1, '#9333ea'),
      S('bc', 'Bacs câbles', 100, 450, 500, 80, 1, 3, '#16a34a'), S('ex', 'Étagère X', 700, 450, 300, 80, 3, 2, '#0891b2'),
      S('zf', 'Zone flights', 100, 800, 900, 250, 1, 6, '#64748b'), S('zt', 'Zone truss', 1100, 800, 500, 250, 1, 1, '#64748b'), S('zp', 'Zone praticables', 1700, 800, 500, 250, 1, 1, '#64748b'),
    ];
    const planId = uid();
    await db.plans.put({ ...base(), id: planId, depotId: DEPOT_LIEGE, name: 'Dépôt Liège', floorOrder: 0, width: 2400, height: 1300, shelves });
    // mezzanine : valises micros et petit matériel
    const mezId = uid();
    const mezShelves = [S('vm', 'Valises micros', 100, 100, 340, 80, 2, 1, '#2563eb'), S('mp', 'Petit matériel', 600, 100, 400, 80, 4, 2, '#0891b2')];
    const mez = { ...base(), id: mezId, depotId: DEPOT_LIEGE, name: 'Dépôt Liège', floor: 'Mezzanine', floorOrder: 1, width: 1200, height: 500, shelves: mezShelves };
    await db.plans.put(mez);
    const allPlans = [{ ...base(), id: planId, depotId: DEPOT_LIEGE, floorOrder: 0, width: 2400, height: 1300, shelves }, mez];
    const flights = ['Flight F1', 'Flight F2', 'Flight L2', 'Flight L3', 'Flight L4', 'Flight V1'];
    const where = (loc: string): [string, number, number] | undefined => {
      const m = /^(Rack|Bac) ([SLEV])(\d)$/.exec(loc);
      if (m) return [{ S: 'rs', L: 'rl', E: 're', V: 'rv' }[m[2]]!, +m[3], 1];
      const c = /^Bac C(\d)$/.exec(loc); if (c) return ['bc', 1, +c[1]];
      const x = /^Étagère X(\d)$/.exec(loc); if (x) return ['ex', 1, +x[1]];
      const v = /^Valise M(\d)$/.exec(loc); if (v) return ['vm', +v[1], 1];
      if (flights.includes(loc)) return ['zf', 1, flights.indexOf(loc) + 1];
      return loc === 'Zone T' ? ['zt', 1, 1] : loc === 'Zone P' ? ['zp', 1, 1] : undefined;
    };
    for (const e of await db.equipment.toArray()) {
      const w = e.location ? where(e.location) : undefined;
      if (!w) continue;
      const onMez = mezShelves.some((x) => x.id === w[0]);
      const shelf = (onMez ? mezShelves : shelves).find((x) => x.id === w[0])!;
      const place = { planId: onMez ? mezId : planId, shelfId: shelf.id, level: Math.min(w[1], shelf.levels), col: Math.min(w[2], shelf.cols) };
      await db.equipment.update(e.id, { place, location: placeText(allPlans, onMez ? mez : allPlans[0], shelf, place) });
    }
  }
  // Une lyre en réparation, un contrôle bientôt dû
  const lyreUnit = (await db.units.where({ equipmentId: eq.lyre }).first())!;
  await db.repairs.put({ ...base(), equipmentId: eq.lyre, unitId: lyreUnit.id, qty: 1, start: at(-5), end: at(10), status: 'ouvert', description: 'Ventilateur bruyant, à remplacer', cost: 85, supplierId: undefined });
  await db.repairs.put({ ...base(), equipmentId: eq.sm58, qty: 2, start: at(-40), end: at(-30), status: 'termine', description: 'Grilles enfoncées', cost: 24 });
  await db.inspections.put({ ...base(), equipmentId: eq.distro, date: dayOnly(-350), result: 'ok', by: 'Électricien agréé (démo)' });

  /* ---------- Équipe et véhicules ---------- */
  const person = async (name: string, role: string, dailyRate: number, costRate: number, external = false, phone = '+32 470 00 00 00') => {
    const p = { ...base(), name, role, dailyRate, costRate, external, phone, email: `${name.split(' ')[0].toLowerCase()}@exemple.be` };
    await db.people.put(p);
    return p.id;
  };
  const pLucas = await person('Lucas Dubois (démo)', 'Régisseur son', 380, 0);
  const pEmma = await person('Emma Petit (démo)', 'Éclairagiste', 360, 0);
  const pHugo = await person('Hugo Laurent (démo)', 'Technicien polyvalent', 280, 0);
  const pLea = await person('Léa Moreau (démo)', 'Technicienne vidéo', 340, 230, true);
  const pKarim = await person('Karim Haddad (démo)', 'Rigger', 420, 300, true);
  await db.people.update(pKarim, { contactId: cRigging });
  const pTom = await person('Tom Simon (démo)', 'Roadie / chauffeur', 220, 160, true);
  // coûts : salariés (coût employeur) et sous-traitants aux prix différents pour une même fonction
  await db.people.update(pLucas, { costRate: 240, hourlyRate: 45, hourlyCost: 30 });
  await db.people.update(pEmma, { costRate: 230 });
  await db.people.update(pHugo, { costRate: 180 });
  await person('Nina Lefèvre (démo)', 'Régisseuse son', 380, 320, true);
  const pSam = await person('Sam Moreau (démo)', 'Rigger', 420, 260, true);
  await db.people.update(pSam, { contactId: cRigging });
  await db.unavailability.put({ ...base(), personId: pEmma, start: at(12, 0), end: at(16, 23, 59), reason: 'Congés' });

  const vehicle = async (name: string, plate: string, payload: number, dailyPrice: number, pricePerKm?: number) => {
    const v = { ...base(), name, plate, payload, dailyPrice, pricePerKm, seats: 3 };
    await db.vehicles.put(v);
    return v.id;
  };
  const vCamion = await vehicle('Camion 20 m³ hayon', '1-ABC-000', 1200, 120, 1.6);
  const vFourgon = await vehicle('Fourgon 12 m³', '1-DEF-000', 900, 70);
  await vehicle('Utilitaire léger', '1-GHI-000', 600, 40, 0.8);

  /* ---------- Projets ---------- */
  let counter = 0;
  const year = new Date().getFullYear();
  type SubDef = {
    name: string; start?: string; end?: string; prepStart?: string; returnEnd?: string;
    /** horaires : [type, nom, début, fin] */
    periods?: [PeriodKind, string, string, string][];
    lines?: [string, number, { optional?: boolean; discount?: number; group?: string }?][];
    /** groupes d'équipement : [nom, noms des créneaux couverts] */
    groups?: [string, string[]][];
    /** [fonction, personne, tarif, coût, nom du créneau] */
    crew?: [string, string | undefined, number, number?, string?][];
    vehicles?: [string, string | undefined][];
  };
  type Extra = { vatRegime?: 'autoliquidation'; depotId?: string; distanceKm?: number; discount?: number; contactPerson?: string; notes?: string; typeName?: string; externalRef?: string; venueId?: string; tasks?: [string, boolean, number?][] };
  const project = async (name: string, clientId: string, status: ProjectStatus, venue: string, defs: SubDef[], extra: Extra = {}) => {
    // les horaires détaillés donnent les dates de la salle
    const subs = defs.map((d) => {
      if (!d.periods) return d as SubDef & { start: string; end: string };
      const periods = d.periods.map(([kind, pname, start, end]) => ({ id: uid(), kind, name: pname, start, end }));
      return { ...d, ...syncPeriods({ start: '', end: '', periods }), periodsFull: periods };
    }) as (SubDef & { start: string; end: string; periodsFull?: { id: string; kind: PeriodKind; name: string; start: string; end: string }[] })[];
    const starts = subs.map((s) => s.prepStart || s.start).sort();
    const ends = subs.map((s) => s.returnEnd || s.end).sort();
    const p = {
      ...base(), number: `P-${year}-${String(++counter).padStart(3, '0')}`, name, clientId, status, venue,
      start: starts[0], end: ends[ends.length - 1], discount: extra.discount || 0, contactPerson: extra.contactPerson, notes: extra.notes,
      typeName: extra.typeName || 'Prestation', color: DEFAULT_PROJECT_TYPES.find((t) => t.name === (extra.typeName || 'Prestation'))?.color,
      externalRef: extra.externalRef, venueId: extra.venueId, depotId: extra.depotId || DEPOT_LIEGE, vatRegime: extra.vatRegime,
      distanceKm: extra.distanceKm, travelMinutes: extra.distanceKm ? Math.round(extra.distanceKm / 75 * 60) + 10 : undefined,
      tasks: extra.tasks?.map(([text, done, dueIn]) => ({ id: uid(), text, done, due: dueIn !== undefined ? dayOnly(dueIn) : undefined })),
    };
    await db.projects.put(p);
    let order = 0;
    for (const s of subs) {
      const groups = s.groups?.map(([gname, pnames]) => ({ id: uid(), name: gname, periodIds: (s.periodsFull || []).filter((pe) => pnames.includes(pe.name)).map((pe) => pe.id) }));
      const sp = { ...base(), projectId: p.id, name: s.name, venue, status, start: s.start, end: s.end, prepStart: s.prepStart, returnEnd: s.returnEnd, periods: s.periodsFull, groups, order: order++ };
      await db.subprojects.put(sp);
      let lo = 0;
      for (const [key, qty, opt] of s.lines || []) {
        const e = (await db.equipment.get(eq[key]))!;
        const lineId = uid();
        const groupId = groups?.find((g) => g.name === opt?.group)?.id;
        await db.lines.put({ ...base(), id: lineId, projectId: p.id, subprojectId: sp.id, groupId, equipmentId: e.id, name: e.name, qty, unitPrice: e.dailyPrice, discount: opt?.discount || 0, optional: opt?.optional, order: lo++ });
        // contenu du kit : lignes enfants (gratuites), comme à l'ajout via l'app
        for (const k of e.kitItems || []) {
          const item = (await db.equipment.get(k.equipmentId))!;
          await db.lines.put({ ...base(), projectId: p.id, subprojectId: sp.id, groupId, equipmentId: item.id, name: item.name, qty: k.qty * qty, unitPrice: 0, discount: 0, order: lo++, parentLineId: lineId, kitPart: true, optional: opt?.optional });
        }
        for (const a of (e.accessories || []).filter((x) => !x.optional)) {
          const acc = (await db.equipment.get(a.equipmentId))!;
          await db.lines.put({ ...base(), projectId: p.id, subprojectId: sp.id, groupId, equipmentId: acc.id, name: acc.name, qty: a.qty * qty, unitPrice: a.free ? 0 : acc.dailyPrice, discount: 0, order: lo++, parentLineId: lineId, optional: opt?.optional });
        }
      }
      for (const [fn, personId, rate, cost, periodName] of s.crew || []) {
        const pe = s.periodsFull?.find((x) => x.name === periodName);
        await db.crew.put({ ...base(), projectId: p.id, subprojectId: sp.id, function: fn, personId, periodId: pe?.id, start: pe?.start || s.prepStart || s.start, end: pe?.end || s.returnEnd || s.end, rate, cost, billable: true });
      }
      for (const [vehicleId, driverId] of s.vehicles || []) {
        const v = (await db.vehicles.get(vehicleId))!;
        const va = { projectId: p.id, subprojectId: sp.id, vehicleId, driverId, start: s.prepStart || s.start, end: s.returnEnd || s.end, trips: 2, km: tripKm(extra.distanceKm, 2), billable: true };
        await db.vehicleAssignments.put({ ...base(), ...va, price: vehiclePrice(va, v, { ...defaultSettings, pricePerKm: 1.1 }) });
      }
    }
    return p.id;
  };

  // 1. Projet terminé, facturé (avec acompte)
  const pGala = await project('Gala de fin d\'année', cAgence, 'termine', 'Palais des Congrès, Liège', [
    { name: 'Montage', start: at(-20, 8), end: at(-20, 18), lines: [['truss', 12], ['tour', 4]], crew: [['Rigger', pKarim, 420, 300], ['Technicien', pHugo, 280]] },
    { name: 'Soirée', start: at(-19, 14), end: at(-19, 23, 59), prepStart: at(-21, 9), returnEnd: at(-18, 12),
      lines: [['x12', 6], ['sub', 2], ['ampli', 2], ['cl5', 1], ['hf', 4], ['lyre', 6], ['par', 16], ['grandma', 1], ['gaffer', 4], ['piles', 2]],
      crew: [['Régisseur son', pLucas, 380], ['Éclairagiste', pEmma, 360], ['Roadie', pTom, 220, 160]], vehicles: [[vCamion, pTom]] },
  ], { contactPerson: 'Nadia Benali', discount: 5, externalRef: 'BC-2026-0412', venueId: cPalais, distanceKm: 4 });

  // 2. Conférence confirmée la semaine prochaine
  const confPeriods: [PeriodKind, string, string, string][] = [
    ['montage', 'Montage', at(5, 14), at(5, 20)],
    ['prestation', 'Prestation J1', at(6, 8), at(6, 19)],
    ['prestation', 'Prestation J2', at(7, 8), at(7, 17)],
    ['demontage', 'Démontage', at(7, 17), at(7, 21)],
  ];
  const pConf = await project('Conférence annuelle', cHotel, 'confirme', 'Hôtel Le Château, Spa', [
    { name: 'Salle plénière', periods: confPeriods,
      groups: [['Son & vidéo', []], ['Scène', []], ['Soirée de gala J1', ['Prestation J1']]],
      lines: [['kitconf', 1, { group: 'Son & vidéo' }], ['hf', 2, { group: 'Son & vidéo' }], ['vp', 1, { group: 'Son & vidéo' }], ['ecran', 1, { group: 'Son & vidéo' }],
        ['pratic', 6, { group: 'Scène' }], ['kitpar', 1, { group: 'Scène' }], ['lyre', 4, { group: 'Soirée de gala J1' }], ['fumee', 1, { group: 'Soirée de gala J1' }], ['gaffer', 1, { optional: true }]],
      crew: [['Technicien son', pHugo, 280, undefined, 'Prestation J1'], ['Technicien son', pHugo, 280, undefined, 'Prestation J2'], ['Technicienne vidéo', pLea, 340, 230, 'Prestation J1'], ['Montage', pTom, 220, 160, 'Montage']],
      vehicles: [[vFourgon, pHugo]] },
    { name: 'Salle atelier 1', periods: confPeriods.slice(0, 2).concat([['demontage', 'Démontage', at(6, 19), at(6, 21)]]),
      lines: [['tv', 2], ['sm58', 2], ['qu16', 1], ['x12', 2]],
      crew: [['Technicien atelier', pLea, 340, 230, 'Prestation J1']] },
    { name: 'Salle atelier 2', periods: confPeriods,
      lines: [['tv', 2], ['sm58', 2]] },
  ], { contactPerson: 'Thomas Leclercq', distanceKm: 38, tasks: [['Recevoir le déroulé définitif', true], ['Tester les micros HF', false, 4], ['Confirmer l\'accès quai de chargement', false, 3]] });

  // 3. Festival en option, gros volume → manque d'enceintes et de lyres
  const pFest = await project('Festival des Lumières', cFestival, 'option', 'Parc de la Boverie, Liège', [
    { name: 'Grande scène', periods: [
        ['montage', 'Montage structure', at(13, 8), at(13, 20)],
        ['montage', 'Montage son & lumière', at(14, 8), at(14, 22)],
        ['prestation', 'Concerts J1', at(15, 14), at(16, 1)],
        ['prestation', 'Concerts J2', at(16, 14), at(17, 1)],
        ['prestation', 'Concerts J3', at(17, 14), at(18, 0)],
        ['demontage', 'Démontage', at(18, 0), at(18, 10)],
      ],
      groups: [['Structure', []], ['Son', []], ['Lumière', []], ['Consommables', []]],
      lines: [['truss', 20, { group: 'Structure' }], ['tour', 4, { group: 'Structure' }], ['distro', 2, { group: 'Structure' }], ['p17', 6, { group: 'Structure' }],
        ['x12', 12, { group: 'Son' }], ['sub', 4, { group: 'Son' }], ['ampli', 3, { group: 'Son' }], ['cl5', 1, { group: 'Son' }], ['qu16', 1, { group: 'Son' }], ['sm58', 12, { group: 'Son' }],
        ['di', 8, { group: 'Son' }], ['pied', 10, { group: 'Son' }], ['hf', 4, { group: 'Son' }],
        ['lyre', 8, { group: 'Lumière' }], ['spot', 4, { group: 'Lumière' }], ['par', 24, { group: 'Lumière' }], ['grandma', 1, { group: 'Lumière' }], ['fumee', 2, { group: 'Lumière' }],
        ['gaffer', 6, { group: 'Consommables' }], ['gel', 10, { group: 'Consommables' }]],
      crew: [['Rigger', pKarim, 420, 300, 'Montage structure'], ['Technicien', pHugo, 280, undefined, 'Montage son & lumière'], ['Technicien', undefined, 280, undefined, 'Montage son & lumière'],
        ['Régisseur son', pLucas, 380, undefined, 'Concerts J1'], ['Régisseur son', pLucas, 380, undefined, 'Concerts J2'], ['Régisseur son', pLucas, 380, undefined, 'Concerts J3'],
        ['Éclairagiste', pEmma, 360, undefined, 'Concerts J1'], ['Roadie', pTom, 220, 160, 'Démontage'], ['Rigger', pKarim, 420, 300, 'Démontage']],
      vehicles: [[vCamion, pTom], [vFourgon, pHugo]] },
    { name: 'Scène acoustique', periods: [
        ['montage', 'Montage', at(14, 10), at(14, 18)],
        ['prestation', 'Concerts J1', at(15, 16), at(15, 23)],
        ['prestation', 'Concerts J2', at(16, 16), at(16, 23)],
        ['demontage', 'Démontage', at(16, 23), at(17, 2)],
      ],
      lines: [['qu16', 1], ['sm58', 4], ['di', 2], ['kitpar', 1]],
      crew: [['Technicien son', undefined, 300, undefined, 'Concerts J1'], ['Technicien son', undefined, 300, undefined, 'Concerts J2']] },
  ], {
    contactPerson: 'Sophie Renard', distanceKm: 3, notes: 'Accès technique par l\'entrée nord. Parking camion réservé.', externalRef: 'FDL-2026-07', venueId: cBoverie,
    tasks: [['Envoyer le plan de feu', false, 5], ['Valider la fiche technique des artistes', true], ['Réserver l\'hôtel des techniciens', false, 7], ['Demande de raccordement électrique', false, 2]],
  });

  // Coûts supplémentaires du festival (hôtel refacturé, nacelle louée)
  await db.costs.put({ ...base(), projectId: pFest, label: 'Hôtel équipe technique (3 nuits)', category: 'Hébergement', qty: 6, amount: 540, billable: true, price: 110 });
  await db.costs.put({ ...base(), projectId: pFest, label: 'Location nacelle 12 m', category: 'Location externe', qty: 1, amount: 380, billable: true, price: 480, supplierId: cSono });

  // 4. Mariage confirmé dans 3 semaines
  await project('Mariage Dupont-Lemaire', cDupont, 'confirme', 'Ferme de la Vallée, Esneux', [
    { name: 'Soirée', start: at(21, 16), end: at(22, 4), prepStart: at(21, 10), returnEnd: at(22, 14),
      lines: [['x12', 2], ['sub', 1], ['ampli', 1], ['qu16', 1], ['hf', 2], ['kitpar', 2], ['fumee', 1], ['lyre', 2, { optional: true }]],
      crew: [['Technicien DJ / son', pHugo, 300]], vehicles: [[vFourgon, pHugo]] },
  ], { distanceKm: 18 });

  // 5. Demande de devis en cours (ne bloque pas le matériel)
  await project('Spectacle de fin d\'année', cEcole, 'demande', 'Lycée Saint-Jean, Huy', [
    { name: 'Représentation', start: at(30, 17), end: at(30, 22), lines: [['kitconf', 1], ['sm58', 4], ['par', 12], ['pratic', 12]], crew: [['Technicien', undefined, 280]] },
  ], { discount: 10, typeName: 'Location sèche', distanceKm: 33 });

  // 6. Marché de Noël en option sur un mois
  await project('Marché de Noël', cNamur, 'option', 'Place d\'Armes, Namur', [
    { name: 'Exploitation', start: at(25, 10), end: at(40, 22), lines: [['par', 16], ['pc16', 10], ['x12', 2], ['qu16', 1], ['distro', 1]], crew: [['Technicien d\'astreinte', pHugo, 250]] },
  ], { contactPerson: 'Julie Martin', discount: 15, distanceKm: 2, depotId: DEPOT_NAMUR });

  // 7. Séminaire annulé
  await project('Séminaire printemps', cAgence, 'annule', 'Bruxelles', [
    { name: 'Journée', start: at(9, 8), end: at(9, 18), lines: [['kitconf', 2], ['vp', 2]] },
  ]);

  // 9. Client néerlandais assujetti : autoliquidation de la TVA
  await project('Beurs Maastricht', cNL, 'confirme', 'MECC Maastricht', [
    { name: 'Stand', start: at(10, 8), end: at(11, 18), lines: [['tv', 2], ['kitconf', 1], ['par', 8]], crew: [['Technicien', pLea, 340, 230]], vehicles: [[vFourgon, pHugo]] },
  ], { contactPerson: 'Joost de Vries', distanceKm: 32, vatRegime: 'autoliquidation' });

  // 8. Prestation en cours aujourd'hui
  await project('Salon de l\'emploi', cNamur, 'en_cours', 'Namur Expo', [
    { name: 'Salon', start: at(-1, 8), end: at(1, 19), lines: [['tv', 4], ['kitconf', 1], ['par', 8], ['gaffer', 2]], crew: [['Technicien', pLea, 340, 230]] },
  ], { contactPerson: 'Marc Lambert', distanceKm: 4, depotId: DEPOT_NAMUR });

  // Documents : devis puis acompte et facture pour le gala, devis pour d'autres
  await createDocument(pGala, 'devis');
  const dep = await createDocument(pGala, 'acompte', { percent: 30 });
  await db.docs.update(dep.id, { status: 'paye' });
  const inv = await createDocument(pGala, 'facture');
  // facture du gala envoyée il y a 45 jours, échue depuis 15 jours : à relancer
  await db.docs.update(inv.id, { status: 'envoye', createdAt: at(-45), 'snapshot.issuedAt': new Date(at(-45)).toISOString(), 'snapshot.dueDate': new Date(at(-15)).toISOString() } as never);
  for (const p of await db.projects.toArray()) {
    if (p.status === 'confirme' || p.status === 'option') await createDocument(p.id, 'devis');
  }

  // Régisseur du festival payé à l'heure (concerts jusqu'à 1 h : heures sup.), trajet inclus pour la conférence
  for (const c of await db.crew.where({ projectId: pFest }).toArray()) {
    if (c.function === 'Régisseur son') await db.crew.update(c.id, { rateUnit: 'heure', rate: 45, travel: true });
  }
  for (const c of await db.crew.where({ projectId: pConf }).toArray()) await db.crew.update(c.id, { travel: true });
  // Document du personnel qui expire bientôt
  await db.files.put({ id: uid(), projectId: '', personId: pKarim, name: 'Certificat travail en hauteur.txt', type: 'text/plain', size: 40, blob: new Blob(['Certificat fictif — travail en hauteur'], { type: 'text/plain' }), createdAt: t, expires: dayOnly(12) });

  // Champs personnalisés, étiquettes, postes provisoires, repérage
  await db.projects.update(pFest, { tags: ['Festival', 'Extérieur'] });
  await db.projects.update(pConf, {
    tags: ['Corporate'], insurancePct: 3,
    noteList: [{ id: uid(), title: 'Accès et parking', text: 'Déchargement par la cour arrière, badge à retirer à l\'accueil.', on: ['devis', 'bon_sortie', 'feuille_route'] }],
  });
  await db.contacts.update(cBoverie, { custom: { 'cf-artistes': 'https://www.google.com/maps/search/?api=1&query=Quai+de+la+Boverie+Li%C3%A8ge' } });
  await db.projects.update(pFest, { deposit: { amount: 1500, status: 'demandee' }, custom: { 'cf-repas': true, 'cf-acces': 'Entrée nord, quai 2', 'cf-proba': 'Forte', 'cf-parking': '50.6347, 5.5807', 'cf-parking:note': 'Barrière : code 2580. Hauteur maximale 2,10 m, camion sur le quai.' } });
  // Services du client : le Marché de Noël est suivi par Julie (Événements), le Salon par Marc
  for (const p of await db.projects.where({ clientId: cNamur }).toArray()) {
    const pid = p.contactPerson === 'Julie Martin' ? 'pers-julie' : p.contactPerson === 'Marc Lambert' ? 'pers-marc' : undefined;
    if (pid) await db.projects.update(p.id, { contactPersonId: pid, departmentId: 'dep-evt' });
  }
  // Endroits de la Boverie : chaque scène a son accès et son adresse
  await db.contacts.update(cBoverie, { spots: [
    { id: 'spot-gs', name: 'Grande scène', address: 'Quai de la Boverie (entrée nord)', postalCode: '4020', city: 'Liège', info: { access: 'Camions par le quai, portail N2' } },
    { id: 'spot-ac', name: 'Scène acoustique', address: 'Rue du Parc 2', postalCode: '4020', city: 'Liège', info: { power: 'Coffret 32 A près du kiosque' } },
    { id: 'spot-loges', name: 'Loges artistes' },
  ] });
  for (const sp of await db.subprojects.where({ projectId: pFest }).toArray()) {
    const spotId = sp.name === 'Grande scène' ? 'spot-gs' : sp.name === 'Scène acoustique' ? 'spot-ac' : undefined;
    if (spotId) await db.subprojects.update(sp.id, { spotId, venue: `Parc de la Boverie (démo) — ${sp.name}` });
  }
  // Base des lieux : infos pratiques et commentaires laissés au fil des projets
  const cChateau = await contact('lieu', 'Hôtel Le Château (démo)', { city: 'Spa', postalCode: '4900', address: 'Avenue des Thermes 1', phone: '+32 87 00 00 00' });
  await db.projects.update(pConf, { venueId: cChateau, venue: 'Hôtel Le Château (démo)' });
  const daysAgo = (n: number) => new Date(Date.now() - n * 86400000).toISOString();
  await db.contacts.update(cPalais, {
    venueInfo: { access: 'Quai de déchargement niveau −1, hauteur max 3,8 m. Badge à demander à la sécurité.', power: '2 × 63 A tétra côté scène, 1 × 32 A en régie', onSite: 'Régisseur du lieu : Paul (+32 470 00 00 00)' },
    comments: [
      { id: uid(), at: daysAgo(18), projectId: pGala, text: 'Le monte-charge est lent : prévoir 1 h de plus au déchargement.', onRoadmap: true },
      { id: uid(), at: daysAgo(400), text: 'Très bon accueil, café offert aux équipes.' },
    ],
  });
  await db.contacts.update(cBoverie, {
    venueInfo: { access: 'Entrée nord uniquement pour les camions, avant 9 h.', power: 'Pas de courant sur place : groupe électrogène à prévoir.' },
    comments: [
      { id: uid(), at: daysAgo(200), text: 'Sol meuble après la pluie : prévoir des plaques de roulage pour le flight-case son.', important: true, onRoadmap: true },
    ],
  });
  await db.contacts.update(cChateau, {
    venueInfo: { capacity: 'Salle plénière 18 × 12 m, hauteur 4,2 m, 2 points d\'accroche de 250 kg.' },
    comments: [{ id: uid(), at: daysAgo(90), text: 'Les rideaux occultants de la plénière ne ferment pas complètement : vidéoprojection difficile le matin.', important: true }],
  });
  // salle de la conférence déjà prête pour l'entrepôt ; un vidéoprojecteur ne sert que le premier jour
  for (const sp of await db.subprojects.where({ projectId: pConf }).toArray()) {
    await db.subprojects.update(sp.id, { readyToPack: sp.order === 0 });
    const day1 = (sp.periods || []).find((x) => x.kind === 'prestation');
    const line = day1 && (await db.lines.where({ subprojectId: sp.id }).toArray()).find((l) => l.name.toLowerCase().includes('vidéoprojecteur'));
    if (line && day1) await db.lines.update(line.id, { periodIds: [day1.id], remark: 'Uniquement pour la plénière du premier jour' });
  }
  for (const c of await db.crew.where({ projectId: pFest }).toArray()) if (c.function === 'Roadie') await db.crew.update(c.id, { final: false });
  await db.equipment.update(eq.x12, { tags: ['Line array'] });
  await db.equipment.update(eq.sub, { tags: ['Line array'] });
  await db.appointments.put({ ...base(), title: 'Repérage technique — Festival des Lumières', start: at(4, 10), end: at(4, 12), location: 'Parc de la Boverie', personIds: [pLucas, pKarim] });

  // Modèle de projet tiré de la conférence
  await copyProject(pConf, { name: 'Modèle — Conférence 3 salles', isTemplate: true, status: 'brouillon' });

  // Sous-location déjà demandée pour une partie du manque du festival
  const fSub = (await db.subprojects.where({ projectId: pFest }).toArray()).find((s) => s.name === 'Grande scène')!;
  await db.subrentals.put({
    ...base(), number: `SL-${year}-001`, projectId: pFest, subprojectId: fSub.id, supplierId: cSono, status: 'demande',
    start: fSub.prepStart!, end: fSub.returnEnd!, lines: [{ equipmentId: eq.x12, name: 'Enceinte L-Acoustics X12', qty: 2, cost: 160 }],
  });
  await db.costs.put({ ...base(), projectId: pGala, label: 'Carburant et péages', amount: 95 });
  // Transfert définitif déjà effectué : des rallonges et du truss partis renforcer Namur
  await db.transfers.put({
    ...base(), number: `TR-${year}-001`, fromDepotId: DEPOT_LIEGE, toDepotId: DEPOT_NAMUR, start: at(-30, 9), status: 'effectue',
    lines: [{ equipmentId: eq.pc16, qty: 5 }], notes: 'Renfort du dépôt de Namur pour la saison d\'hiver',
  });
  await db.settings.update('main', { counters: { ...(await db.settings.get('main'))!.counters, [`P-${year}`]: counter, [`SL-${year}`]: 1, [`TR-${year}`]: 1 } });
}
