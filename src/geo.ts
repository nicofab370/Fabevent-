/**
 * Distance routière dépôt → lieu, via OpenStreetMap (sans clé) :
 * géocodage Nominatim puis itinéraire OSRM. Nécessite une connexion.
 */
import type { Settings, Vehicle, VehicleAssignment } from './types';
import { daysBetween, round2 } from './utils';

type Point = { lat: number; lon: number };

/**
 * Une recherche Nominatim. `near` : simple nom de lieu (« La Sucrerie ») — on cherche en Belgique et pays voisins
 * et on garde le résultat le plus proche de ce point (le domicile), avec son adresse complète.
 */
/** Lieu décomposé : nom (« Tour & Taxis »), rue et numéro, code postal, ville. */
export interface PlaceInfo { name?: string; address?: string; postalCode?: string; city?: string }

type NomAddr = { road?: string; pedestrian?: string; house_number?: string; postcode?: string; city?: string; town?: string; village?: string; municipality?: string };
const fromNominatim = (a: NomAddr | undefined): PlaceInfo | undefined => {
  if (!a) return undefined;
  const road = a.road || a.pedestrian;
  return { address: road ? [road, a.house_number].filter(Boolean).join(' ') : undefined, postalCode: a.postcode, city: a.city || a.town || a.village || a.municipality };
};

async function geocodeOnce(q: string, near?: Point): Promise<(Point & { label?: string; place?: PlaceInfo }) | null> {
  const extra = near ? '&limit=8&countrycodes=be,fr,lu,nl,de&addressdetails=1' : '&limit=1';
  const r = await fetch(`https://nominatim.openstreetmap.org/search?format=json${extra}&q=${encodeURIComponent(q)}`, { headers: { 'Accept-Language': 'fr' } });
  if (!r.ok) throw new Error('service de cartographie indisponible');
  const j = (await r.json()) as { lat: string; lon: string; display_name?: string; address?: NomAddr }[];
  if (!j.length) return null;
  const pts = j.map((x) => ({ lat: parseFloat(x.lat), lon: parseFloat(x.lon), label: x.display_name, place: fromNominatim(x.address) }));
  if (!near) return pts[0];
  return pts.sort((a, b) => haversineKm(near, a) - haversineKm(near, b))[0];
}

/** Texte sans numéro ni code postal : un nom de lieu plutôt qu'une adresse. */
export const isPlaceName = (s: string) => !/\d/.test(s);

export const STREET = /\b(rue|avenue|av\.|chauss[ée]e|boulevard|bd|place|quai|chemin|route|all[ée]e|square|drève|impasse|clos|sentier|parvis|galerie|esplanade|rempart)\b|[A-Za-zÀ-ÿ-]*(straat|laan|steenweg|plein|weg|lei|dreef|kaai|markt)\b/i;

/**
 * Formes de plus en plus simples d'une adresse, pour la cartographie (qui ne connaît pas toujours le nom du lieu) :
 * « Tour & Taxis - Sheds Rue Picard 3 1000 Bruxelles » → … → « Rue Picard 3 1000 Bruxelles » → « 1000 Bruxelles ».
 */
export function addressVariants(address: string): string[] {
  const a = address.replace(/\s+/g, ' ').trim();
  const out = [a];
  const add = (x: string | undefined) => { const v = x?.replace(/^[\s,;\-–—]+|[\s,;\-–—]+$/g, '').trim(); if (v && v.length > 3 && !out.includes(v)) out.push(v); };
  // sans le nom du lieu : à partir du mot de rue (rue, avenue, straat…)
  const m = STREET.exec(a); if (m && m.index > 0) add(a.slice(m.index));
  // après un tiret ou une virgule (« Lieu - adresse », « Lieu, adresse »)
  const parts = a.split(/\s[-–—]\s|,/).map((x) => x.trim()).filter(Boolean);
  if (parts.length > 1) { add(parts.slice(1).join(', ')); add(parts[parts.length - 1]); }
  // code postal + ville
  const cp = /\b\d{4,5}\s+[A-Za-zÀ-ÿ' -]+$/.exec(a); if (cp) add(cp[0]);
  return out;
}

/**
 * Décompose un lieu saisi : « Tour & Taxis - Sheds Rue Picard 3 1000 Bruxelles » →
 * { name: 'Tour & Taxis - Sheds', address: 'Rue Picard 3', postalCode: '1000', city: 'Bruxelles' }.
 * Un simple nom (« La Sucrerie ») → { name }.
 */
export function parsePlace(text: string | undefined): PlaceInfo {
  const t = (text || '').replace(/\s+/g, ' ').trim();
  if (!t) return {};
  const trimSep = (x: string) => x.replace(/^[\s,;\-–—]+|[\s,;\-–—]+$/g, '').trim() || undefined;
  let rest = t; const out: PlaceInfo = {};
  const cp = /,?\s*\b(\d{4,5})\s+([A-Za-zÀ-ÿ'][A-Za-zÀ-ÿ' -]*)$/.exec(rest);
  if (cp) { out.postalCode = cp[1]; out.city = trimSep(cp[2]); rest = rest.slice(0, cp.index); }
  const m = STREET.exec(rest);
  if (m) { out.name = trimSep(rest.slice(0, m.index)); out.address = trimSep(rest.slice(m.index)); }
  else if (cp) {
    // « Lieu, 12 rue … » ou sans mot de rue reconnu : le dernier morceau avec un numéro est l'adresse
    const parts = rest.split(/,|\s[-–—]\s/).map((x) => x.trim()).filter(Boolean);
    const i = parts.findIndex((x) => /\d/.test(x));
    if (i > 0) { out.name = parts.slice(0, i).join(', '); out.address = parts.slice(i).join(', '); } else if (i === 0) out.address = parts.join(', '); else out.name = trimSep(rest);
  } else out.name = trimSep(rest);
  return out;
}

async function geocode(address: string, near?: Point): Promise<{ lat: number; lon: number; matched: string; place?: PlaceInfo }> {
  const variants = addressVariants(address);
  for (let i = 0; i < variants.length; i++) {
    if (i) await new Promise((r) => setTimeout(r, 1100)); // 1 requête/seconde maximum (règles Nominatim)
    const place = near && isPlaceName(variants[i]);
    const p = await geocodeOnce(variants[i], place ? near : undefined);
    if (p) return { lat: p.lat, lon: p.lon, matched: place && p.label ? p.label : variants[i], place: place ? p.place : undefined };
  }
  throw new Error(`adresse introuvable : « ${address} »`);
}

function haversineKm(a: { lat: number; lon: number }, b: { lat: number; lon: number }) {
  const R = 6371, rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad, dLon = (b.lon - a.lon) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/** `approx` : adresse réellement trouvée quand l'adresse saisie a dû être simplifiée (ex. « 1000 Bruxelles ») */
/** Un résultat de recherche de lieu (à choisir dans une liste). */
export interface PlaceHit extends PlaceInfo { lat: number; lon: number; label: string; kind?: string }

type PhotonFeature = { geometry: { coordinates: [number, number] }; properties: { name?: string; street?: string; housenumber?: string; postcode?: string; city?: string; town?: string; village?: string; district?: string; country?: string; osm_value?: string; type?: string } };

/** Texte complet d'un lieu : « La Sucrerie, Chaussée de la Sucrerie 1, 1300 Wavre ». */
export function placeText(p: PlaceInfo): string {
  return [p.name, p.address, [p.postalCode, p.city].filter(Boolean).join(' ')].filter(Boolean).join(', ');
}

/**
 * Recherche de lieux par nom ou adresse, tolérante aux fautes (Photon, données OpenStreetMap), classée par
 * proximité de `near` (le domicile) ; repli sur Nominatim. Jusqu'à 6 résultats, sans doublons.
 */
export async function searchPlaces(q: string, near?: Point): Promise<PlaceHit[]> {
  const query = q.replace(/\s+/g, ' ').trim();
  if (query.length < 3) return [];
  let hits: PlaceHit[] = [];
  try {
    const bias = near ? `&lat=${near.lat}&lon=${near.lon}&location_bias_scale=0.3` : '';
    const r = await fetch(`https://photon.komoot.io/api/?q=${encodeURIComponent(query)}&limit=10&lang=fr${bias}`);
    if (r.ok) {
      const j = (await r.json()) as { features?: PhotonFeature[] };
      hits = (j.features || []).filter((f) => !f.properties.country || ['Belgium', 'Belgique', 'België', 'France', 'Luxembourg', 'Nederland', 'Pays-Bas', 'Deutschland', 'Allemagne'].includes(f.properties.country)).map((f) => {
        const p = f.properties;
        const address = p.street ? [p.street, p.housenumber].filter(Boolean).join(' ') : undefined;
        const name = p.name && p.name !== address && p.name !== p.street ? p.name : undefined;
        const info: PlaceInfo = { name, address, postalCode: p.postcode, city: p.city || p.town || p.village || p.district };
        return { ...info, lat: f.geometry.coordinates[1], lon: f.geometry.coordinates[0], label: placeText(info) || query, kind: p.osm_value };
      });
    }
  } catch { /* Photon injoignable : Nominatim ci-dessous */ }
  if (!hits.length) {
    const extra = near ? `&viewbox=${near.lon - 1.5},${near.lat + 1},${near.lon + 1.5},${near.lat - 1}` : '';
    const r = await fetch(`https://nominatim.openstreetmap.org/search?format=json&limit=8&countrycodes=be,fr,lu,nl,de&addressdetails=1&namedetails=1${extra}&q=${encodeURIComponent(query)}`, { headers: { 'Accept-Language': 'fr' } });
    if (!r.ok) throw new Error('service de cartographie indisponible');
    const j = (await r.json()) as { lat: string; lon: string; display_name?: string; name?: string; address?: NomAddr; type?: string }[];
    hits = j.map((x) => { const info: PlaceInfo = { name: x.name || undefined, ...fromNominatim(x.address) }; if (info.name === info.address) delete info.name; return { ...info, lat: parseFloat(x.lat), lon: parseFloat(x.lon), label: placeText(info) || x.display_name || query, kind: x.type }; });
  }
  if (near) hits.sort((a, b) => haversineKm(near, a) - haversineKm(near, b));
  const seen = new Set<string>();
  return hits.filter((h) => { const k = h.label.toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; }).slice(0, 6);
}

/** Coordonnées du domicile (ou d'une adresse), pour classer les résultats par proximité. */
export async function locate(address: string): Promise<Point | undefined> {
  try { const p = await geocode(address); return { lat: p.lat, lon: p.lon }; } catch { return undefined; }
}

/** Distance et durée en voiture entre deux points connus (lieu choisi dans une liste). */
export async function drivingRouteTo(from: string, to: Point): Promise<Route> {
  if (!navigator.onLine) throw new Error('pas de connexion internet : saisis les km à la main');
  const a = await geocode(from);
  try {
    const r = await fetch(`https://router.project-osrm.org/route/v1/driving/${a.lon},${a.lat};${to.lon},${to.lat}?overview=false`);
    const j = (await r.json()) as { code: string; routes?: { distance: number; duration: number }[] };
    if (j.code !== 'Ok' || !j.routes?.length) throw new Error('itinéraire introuvable');
    return { km: Math.round(j.routes[0].distance / 1000), minutes: Math.round(j.routes[0].duration / 60), estimated: false };
  } catch {
    const km = Math.round(haversineKm(a, to) * 1.3);
    return { km, minutes: Math.round(km / 70 * 60), estimated: true };
  }
}

/** Liens Google Maps (sans clé) : voir le lieu, ou l'itinéraire depuis le domicile pour vérifier les km. */
export function googleMapsUrl(place: string, from?: string): string {
  return from
    ? `https://www.google.com/maps/dir/?api=1&travelmode=driving&origin=${encodeURIComponent(from)}&destination=${encodeURIComponent(place)}`
    : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(place)}`;
}

export interface Route { km: number; minutes: number; estimated: boolean; approx?: string; to?: PlaceInfo }

/** Distance et durée en voiture ; repli sur une estimation (vol d'oiseau × 1,3) si l'itinéraire échoue. */
export async function drivingRoute(from: string, to: string): Promise<Route> {
  if (!navigator.onLine) throw new Error('pas de connexion internet : saisis les km à la main');
  const a = await geocode(from);
  await new Promise((r) => setTimeout(r, 1100)); // 1 requête/seconde maximum (règles Nominatim)
  const b = await geocode(to, a);
  try {
    const r = await fetch(`https://router.project-osrm.org/route/v1/driving/${a.lon},${a.lat};${b.lon},${b.lat}?overview=false`);
    const j = (await r.json()) as { code: string; routes?: { distance: number; duration: number }[] };
    if (j.code !== 'Ok' || !j.routes?.length) throw new Error('itinéraire introuvable');
    return { km: Math.round(j.routes[0].distance / 1000), minutes: Math.round(j.routes[0].duration / 60), estimated: false, ...approxOf(from, a, to, b), ...(b.place ? { to: b.place } : {}) };
  } catch {
    const km = Math.round(haversineKm(a, b) * 1.3);
    return { km, minutes: Math.round(km / 70 * 60), estimated: true, ...approxOf(from, a, to, b), ...(b.place ? { to: b.place } : {}) };
  }
}

function approxOf(from: string, a: { matched: string }, to: string, b: { matched: string }): { approx?: string } {
  const diff = [a.matched !== from.replace(/\s+/g, ' ').trim() ? a.matched : '', b.matched !== to.replace(/\s+/g, ' ').trim() ? b.matched : ''].filter(Boolean);
  return diff.length ? { approx: diff.join(' · ') } : {};
}

/** Km facturés : distance × 2 (aller + retour) × nombre d'allers-retours. */
export function tripKm(distanceKm: number | undefined, trips: number) {
  return Math.round((distanceKm || 0) * 2 * trips);
}

export function perKmFor(v: Pick<VehicleAssignment, 'perKm'>, vehicle: Vehicle | undefined, s: Settings) {
  return v.perKm ?? vehicle?.pricePerKm ?? s.pricePerKm ?? 0;
}

/** Prix d'un transport : forfait journalier du véhicule × jours + km × prix au km. */
export function vehiclePrice(v: Pick<VehicleAssignment, 'start' | 'end' | 'km' | 'perKm'>, vehicle: Vehicle | undefined, s: Settings) {
  return round2((vehicle?.dailyPrice || 0) * daysBetween(v.start, v.end) + (v.km || 0) * perKmFor(v, vehicle, s));
}
