/**
 * Distance routière dépôt → lieu, via OpenStreetMap (sans clé) :
 * géocodage Nominatim puis itinéraire OSRM. Nécessite une connexion.
 */
import type { Settings, Vehicle, VehicleAssignment } from './types';
import { daysBetween, round2 } from './utils';

async function geocodeOnce(q: string): Promise<{ lat: number; lon: number } | null> {
  const r = await fetch(`https://nominatim.openstreetmap.org/search?format=json&limit=1&q=${encodeURIComponent(q)}`, { headers: { 'Accept-Language': 'fr' } });
  if (!r.ok) throw new Error('service de cartographie indisponible');
  const j = (await r.json()) as { lat: string; lon: string }[];
  return j.length ? { lat: parseFloat(j[0].lat), lon: parseFloat(j[0].lon) } : null;
}

const STREET = /\b(rue|avenue|av\.|chauss[ée]e|boulevard|bd|place|quai|chemin|route|all[ée]e|square|drève|impasse|clos|sentier|parvis|galerie|esplanade|rempart)\b|[A-Za-zÀ-ÿ-]*(straat|laan|steenweg|plein|weg|lei|dreef|kaai|markt)\b/i;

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

async function geocode(address: string): Promise<{ lat: number; lon: number; matched: string }> {
  const variants = addressVariants(address);
  for (let i = 0; i < variants.length; i++) {
    if (i) await new Promise((r) => setTimeout(r, 1100)); // 1 requête/seconde maximum (règles Nominatim)
    const p = await geocodeOnce(variants[i]);
    if (p) return { ...p, matched: variants[i] };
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
export interface Route { km: number; minutes: number; estimated: boolean; approx?: string }

/** Distance et durée en voiture ; repli sur une estimation (vol d'oiseau × 1,3) si l'itinéraire échoue. */
export async function drivingRoute(from: string, to: string): Promise<Route> {
  if (!navigator.onLine) throw new Error('pas de connexion internet : saisis les km à la main');
  const a = await geocode(from);
  await new Promise((r) => setTimeout(r, 1100)); // 1 requête/seconde maximum (règles Nominatim)
  const b = await geocode(to);
  try {
    const r = await fetch(`https://router.project-osrm.org/route/v1/driving/${a.lon},${a.lat};${b.lon},${b.lat}?overview=false`);
    const j = (await r.json()) as { code: string; routes?: { distance: number; duration: number }[] };
    if (j.code !== 'Ok' || !j.routes?.length) throw new Error('itinéraire introuvable');
    return { km: Math.round(j.routes[0].distance / 1000), minutes: Math.round(j.routes[0].duration / 60), estimated: false, ...approxOf(from, a, to, b) };
  } catch {
    const km = Math.round(haversineKm(a, b) * 1.3);
    return { km, minutes: Math.round(km / 70 * 60), estimated: true, ...approxOf(from, a, to, b) };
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
