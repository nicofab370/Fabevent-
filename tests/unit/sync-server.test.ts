import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { createHash, createHmac } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { testPort } from './port';

/*
 * Serveur réel (PHP + SQLite) avec la connexion propre à FabEvent (auth.php) :
 * aucune dépendance aux pages internes du site. Ignoré si PHP n'est pas installé.
 */
const hasPhp = spawnSync('php', ['-v']).status === 0;
const port = testPort(5600, 300);
const root = `http://127.0.0.1:${port}`;
let php: ChildProcess;
let fakeRentman: ChildProcess;
/** faux Rentman (API v3) pour api/rentman.php : jeton « bon-jeton » */
const rmPort = testPort(7700, 300); // plage à part : jamais le port d’un autre serveur de test lancé en même temps
const FAKE_RENTMAN = `<?php
$p = parse_url($_SERVER['REQUEST_URI'], PHP_URL_PATH);
if ($p === '/files/1.pdf') { header('Content-Type: application/pdf'); echo '%PDF-test'; exit; }
header('Content-Type: application/json');
if (($_SERVER['HTTP_AUTHORIZATION'] ?? '') !== 'Bearer bon-jeton') { http_response_code(401); echo '{}'; exit; }
$off = (int)($_GET['offset'] ?? 0);
if ($p === '/contacts') echo json_encode(['data' => $off ? [] : [['id' => 1, 'displayname' => 'Client A', 'limit' => (int)$_GET['limit']]]]);
elseif ($p === '/crew') { http_response_code(403); echo '{}'; }
else echo json_encode(['data' => []]);
`;
let data = '';

/** Petit navigateur : garde les cookies reçus (session FabEvent). */
class Agent {
  jar = new Map<string, string>();
  async req(script: string, action: string, body?: unknown, params = '') {
    const r = await fetch(`${root}/${script}?action=${action}${params}`, {
      method: body ? 'POST' : 'GET', body: body ? JSON.stringify(body) : undefined,
      headers: { 'Content-Type': 'application/json', Cookie: [...this.jar].map(([k, v]) => `${k}=${v}`).join('; ') },
    });
    for (const c of r.headers.getSetCookie()) {
      const [kv] = c.split(';'); const [k, v] = kv.split('=');
      if (v && !/expires=Thu, 01 Jan 1970|Max-Age=0/i.test(c) && !c.includes('=deleted')) this.jar.set(k, v); else this.jar.delete(k);
    }
    return { status: r.status, json: await r.json().catch(() => ({})) };
  }
  sync(action: string, body?: unknown, params = '') { return this.req('sync.php', action, body, params); }
  auth(action: string, body?: unknown, params = '') { return this.req('auth.php', action, body, params); }
}

const salt = 'sel-de-test';
const hash = (p: string, s = salt) => createHash('sha256').update(`${s}:${p}`).digest('hex');
const admin = { id: 'admin-0001', name: 'Nico', email: 'nico@exemple.org', salt, passHash: hash('motdepasse'), role: 'admin', active: true };

/** Code TOTP (même calcul que src/totp.ts). */
function totp(secretB32: string, t = Date.now()) {
  const abc = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = ''; for (const ch of secretB32) bits += abc.indexOf(ch).toString(2).padStart(5, '0');
  const key = Buffer.from(bits.match(/.{8}/g)!.map((b) => parseInt(b, 2)));
  const msg = Buffer.alloc(8); msg.writeBigUInt64BE(BigInt(Math.floor(t / 30000)));
  const h = createHmac('sha1', key).update(msg).digest();
  const o = h[19] & 15;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1e6).padStart(6, '0');
}

describe.skipIf(!hasPhp)('serveur FabEvent autonome (auth.php + sync.php)', () => {
  const nico = new Agent();
  const collegue = new Agent();
  /** Nico connecté (mot de passe changé en « nouveau » plus haut) : administrateur de la base principale = du serveur */
  const nico2 = async () => { const a = new Agent(); await a.auth('login', { email: 'nico@exemple.org', password: 'nouveau' }); return a; };

  beforeAll(async () => {
    data = mkdtempSync(join(tmpdir(), 'fabsync-'));
    const fake = join(data, 'faux-rentman.php');
    writeFileSync(fake, FAKE_RENTMAN);
    fakeRentman = spawn('php', ['-S', `127.0.0.1:${rmPort}`, fake], { stdio: 'ignore' });
    php = spawn('php', ['-S', `127.0.0.1:${port}`, '-t', resolve('server')], { env: { ...process.env, FABEVENT_DATA: data, FABEVENT_RENTMAN_API: `http://127.0.0.1:${rmPort}` }, stdio: 'ignore' });
    for (let i = 0; i < 50; i++) { try { await fetch(`${root}/diag.php`); break; } catch { await new Promise((r) => setTimeout(r, 100)); } }
  });
  afterAll(() => { php?.kill(); fakeRentman?.kill(); });

  it('refuse sans connexion', async () => {
    expect((await new Agent().sync('ping', undefined, '&ws=principal')).status).toBe(401);
  });
  it('serveur vierge : le premier compte administrateur se crée librement, une seule fois', async () => {
    const st = await nico.auth('status', undefined, '&ws=principal');
    expect(st.json).toMatchObject({ session: false, users: false, setup: 'open' });
    const r = await nico.auth('setup', { ws: 'principal', user: admin });
    expect(r.status).toBe(200);
    expect((await nico.sync('ping', undefined, '&ws=principal')).json.ok).toBe(true);
    // un second « premier compte » est refusé
    expect((await new Agent().auth('setup', { ws: 'principal', user: { ...admin, id: 'pirate-01', email: 'pirate@exemple.org' } })).status).toBe(409);
  });
  it('connexion : mauvais mot de passe refusé, bon mot de passe = session sur cette base seulement', async () => {
    expect((await collegue.auth('login', { ws: 'principal', email: 'nico@exemple.org', password: 'faux' })).status).toBe(401);
    const ok = await collegue.auth('login', { ws: 'principal', email: 'NICO@exemple.org', password: 'motdepasse' });
    expect(ok.status).toBe(200);
    expect(ok.json.user.passHash).toBe(admin.passHash); // l'appareil garde le compte pour se connecter hors ligne
    expect((await collegue.sync('ping', undefined, '&ws=principal')).status).toBe(200);
    expect((await collegue.sync('ping', undefined, '&ws=autrebase')).status).toBe(401);
  });
  it('un appareil envoie, un autre reçoit ; le plus récent l’emporte', async () => {
    const r1 = await nico.sync('push', { ws: 'principal', changes: [{ t: 'contacts', id: 'c1', d: { id: 'c1', company: 'Ville de Namur', updatedAt: '2026-11-20T10:00:00Z' }, u: '2026-11-20T10:00:00Z' }] });
    expect(r1.json.applied).toBe(1);
    const r2 = await collegue.sync('push', { ws: 'principal', changes: [{ t: 'contacts', id: 'c1', d: { id: 'c1', company: 'Ancien nom', updatedAt: '2026-11-19T10:00:00Z' }, u: '2026-11-19T10:00:00Z' }] });
    expect(r2.json.skipped).toBe(1);
    const p = await collegue.sync('pull', undefined, '&ws=principal&since=0');
    expect(p.json.changes.find((c: { id: string }) => c.id === 'c1').d.company).toBe('Ville de Namur');
    expect((await collegue.sync('pull', undefined, `&ws=principal&since=${p.json.seq}`)).json.changes).toHaveLength(0);
  });
  it('suppression transmise ; tables inconnues refusées', async () => {
    await nico.sync('push', { ws: 'principal', changes: [{ t: 'contacts', id: 'c1', d: null, u: '2026-11-21T10:00:00Z' }, { t: 'pirate', id: 'x', d: {}, u: '2026-11-21T10:00:00Z' }] });
    const p = await nico.sync('pull', undefined, '&ws=principal&since=0');
    expect(p.json.changes.filter((c: { t: string }) => c.t !== 'users')).toEqual([{ t: 'contacts', id: 'c1', d: null, u: '2026-11-21T10:00:00Z' }]);
  });
  it('presta remplie : une copie en retard (« à compléter », même plus récente) ne la remet jamais en arrière', async () => {
    const pr = (status: string, u: string, extra = {}) => ({ t: 'prestations', id: 'pr-r', d: { id: 'pr-r', title: 'Job', status, updatedAt: u, ...extra }, u });
    await nico.sync('push', { ws: 'principal', changes: [pr('completee', '2026-12-10T10:00:00Z', { completedAt: '2026-12-10T10:00:00Z' })] });
    await collegue.sync('push', { ws: 'principal', changes: [pr('a_completer', '2026-12-11T10:00:00Z')] });
    const p = await nico.sync('pull', undefined, '&ws=principal&since=0');
    expect(p.json.changes.find((c: { id: string }) => c.id === 'pr-r').d.status).toBe('completee');
    // facturée : idem ; une suppression volontaire, elle, passe
    await nico.sync('push', { ws: 'principal', changes: [pr('facturee', '2026-12-12T10:00:00Z')] });
    await collegue.sync('push', { ws: 'principal', changes: [pr('planifiee', '2026-12-13T10:00:00Z')] });
    expect((await nico.sync('pull', undefined, '&ws=principal&since=0')).json.changes.find((c: { id: string }) => c.id === 'pr-r').d.status).toBe('facturee');
    await nico.sync('push', { ws: 'principal', changes: [{ t: 'prestations', id: 'pr-r', d: null, u: '2026-12-14T10:00:00Z' }] });
    expect((await nico.sync('pull', undefined, '&ws=principal&since=0')).json.changes.find((c: { id: string }) => c.id === 'pr-r').d).toBeNull();
    // rien n'est perdu : chaque version remplacée, et chaque version refusée, est dans l'historique
    const h = await nico.sync('versions', undefined, '&ws=principal&t=prestations&id=pr-r');
    expect(h.status).toBe(200);
    expect(h.json.current.data).toBeNull();
    const seen = h.json.versions.map((v: { kind: string; data: { status: string } }) => `${v.kind}:${v.data.status}`);
    expect(seen).toEqual(['avant:facturee', 'refusee:planifiee', 'avant:completee', 'refusee:a_completer']);
    // la presta supprimée se retrouve, avec sa dernière version
    const del = await nico.sync('deleted', undefined, '&ws=principal&t=prestations');
    expect(del.json.deleted.find((x: { id: string }) => x.id === 'pr-r').data.status).toBe('facturee');
    // sauvegarde complète du jour
    expect(existsSync(join(data, 'sauvegardes', `fabevent-${new Date().toISOString().slice(0, 10)}.sqlite`))).toBe(true);
  });

  it('numéros de facture sans doublon entre appareils', async () => {
    const a = await nico.sync('next', { ws: 'principal', key: 'F-2026', min: 4 });
    const b = await collegue.sync('next', { ws: 'principal', key: 'F-2026', min: 4 });
    expect([a.json.n, b.json.n]).toEqual([4, 5]);
  });
  it('un sous-traitant se connecte mais ne reçoit pas la base (seulement sa vue : sa fiche, ses jobs)', async () => {
    const st = { id: 'sous-0001', name: 'Sam', email: 'sam@exemple.org', salt, passHash: hash('sam123'), role: 'subcontractor', active: true };
    await nico.sync('push', { ws: 'principal', changes: [{ t: 'users', id: st.id, d: { ...st, updatedAt: '2026-11-22T10:00:00Z' }, u: '2026-11-22T10:00:00Z' }] });
    const sam = new Agent();
    expect((await sam.auth('login', { ws: 'principal', email: 'sam@exemple.org', password: 'sam123' })).status).toBe(200);
    const pull = await sam.sync('pull', undefined, '&ws=principal&since=0');
    expect(pull.status).toBe(200);
    expect(pull.json.snapshot).toBe(true);
    // sans fiche de l'équipe liée : seulement sa propre fiche et le nom de la société
    expect([...new Set(pull.json.changes.map((c: { t: string }) => c.t))].sort()).toEqual(['settings', 'users']);
    expect(pull.json.changes.filter((c: { t: string }) => c.t === 'users').map((c: { id: string }) => c.id)).toEqual(['sous-0001']);
    expect((await sam.sync('next', { ws: 'principal', key: 'F-2026' }, '&ws=principal')).status).toBe(403);
  });
  it('MFA : le code est exigé, puis accepté', async () => {
    const secret = 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP';
    await nico.sync('push', { ws: 'principal', changes: [{ t: 'users', id: 'mfa-0001', d: { id: 'mfa-0001', name: 'Léa', email: 'lea@exemple.org', salt, passHash: hash('lea123'), role: 'admin', active: true, totpOn: true, totpSecret: secret, updatedAt: '2026-11-22T10:00:00Z' }, u: '2026-11-22T10:00:00Z' }] });
    const lea = new Agent();
    expect((await lea.auth('login', { ws: 'principal', email: 'lea@exemple.org', password: 'lea123' })).json.error).toBe('mfa');
    expect((await lea.auth('login', { ws: 'principal', email: 'lea@exemple.org', password: 'lea123', code: '000000' === totp(secret) ? '111111' : '000000' })).json.error).toBe('mfa_bad');
    expect((await lea.auth('login', { ws: 'principal', email: 'lea@exemple.org', password: 'lea123', code: totp(secret) })).status).toBe(200);
  });
  it('mot de passe changé ou compte désactivé : les sessions ouvertes sont fermées', async () => {
    await nico.sync('push', { ws: 'principal', changes: [{ t: 'users', id: admin.id, d: { ...admin, passHash: hash('nouveau'), updatedAt: '2030-01-01T10:00:00Z' }, u: '2030-01-01T10:00:00Z' }] });
    expect((await collegue.sync('ping', undefined, '&ws=principal')).status).toBe(401);
    expect((await collegue.auth('login', { ws: 'principal', email: 'nico@exemple.org', password: 'nouveau' })).status).toBe(200);
  });
  it('serveur qui a déjà des données sans compte : premier compte avec le code d’installation', async () => {
    const st = await new Agent().auth('status', undefined, '&ws=autrebase');
    expect(st.json.setup).toBe('code');
    const code = readFileSync(join(data, 'code-installation.txt'), 'utf8').trim();
    const x = new Agent();
    const u = { ...admin, id: 'admin-0002', email: 'autre@exemple.org' };
    expect((await x.auth('setup', { ws: 'autrebase', user: u, code: 'MAUVAIS000' })).status).toBe(401);
    expect((await x.auth('setup', { ws: 'autrebase', user: u, code })).status).toBe(200);
    expect((await x.sync('ping', undefined, '&ws=autrebase')).status).toBe(200);
  });
  it('agenda d’un technicien : abonnement iCal, « [Option] » puis confirmé, annulé et provisoire exclus', async () => {
    const u = '2030-02-01T10:00:00Z';
    const put = (t: string, d: Record<string, unknown>) => ({ t, id: String(d.id), d: { ...d, updatedAt: u }, u });
    await collegue.sync('push', { ws: 'principal', changes: [
      put('settings', { id: 'main', company: { name: 'FABRI' }, customFields: [
        { id: 'cf-park', label: 'Parking', entity: 'projet', type: 'lieu' }, { id: 'cf-art', label: 'Entrée artistes', entity: 'contact', type: 'lieu' },
        { id: 'cf-txt', label: 'Repas', entity: 'projet', type: 'texte' }] }),
      put('people', { id: 'tech1', name: 'Sam Agenda', calToken: 'AGENDAtoken12345678' }),
      put('contacts', { id: 'lieu1', company: 'Parc de la Boverie', address: 'Parc de la Boverie 3', postalCode: '4020', city: 'Liège', custom: { 'cf-art': '50.63, 5.57' } }),
      put('projects', { id: 'pr1', name: 'Festival', status: 'option', venueId: 'lieu1', travelMinutes: 30, custom: { 'cf-park': 'https://maps.app.goo.gl/abc', 'cf-park:note': 'Code 4321', 'cf-txt': 'oui' } }),
      put('subprojects', { id: 'sp1', projectId: 'pr1', name: 'Grande scène', status: 'option' }),
      put('subprojects', { id: 'sp2', projectId: 'pr1', name: 'Annulée', status: 'annule' }),
      put('crew', { id: 'cr1', projectId: 'pr1', subprojectId: 'sp1', personId: 'tech1', function: 'Régisseur son', start: '2030-07-10T08:00', end: '2030-07-10T23:00', travel: true }),
      put('crew', { id: 'cr2', projectId: 'pr1', subprojectId: 'sp2', personId: 'tech1', function: 'Annulé', start: '2030-07-11T08:00', end: '2030-07-11T18:00' }),
      put('crew', { id: 'cr3', projectId: 'pr1', subprojectId: 'sp1', personId: 'tech1', function: 'Provisoire', final: false, start: '2030-07-12T08:00', end: '2030-07-12T18:00' }),
      put('crew', { id: 'cr4', projectId: 'pr1', subprojectId: 'sp1', personId: 'autre', function: 'Pas à lui', start: '2030-07-10T08:00', end: '2030-07-10T18:00' }),
    ] });
    const get = async () => { const r = await fetch(`${root}/public.php?cal=AGENDAtoken12345678`); return { type: r.headers.get('content-type') || '', text: (await r.text()).replace(/\r\n /g, '') }; };
    let c = await get();
    expect(c.type).toContain('text/calendar');
    expect(c.text).toContain('X-WR-CALNAME:FABRI — Sam Agenda');
    expect(c.text).toContain('SUMMARY:[Option] Régisseur son — Festival');
    expect(c.text).toContain('STATUS:TENTATIVE');
    expect(c.text).toContain('DTSTART;TZID=Europe/Brussels:20300710T073000'); // trajet de 30 min compris
    expect(c.text).toContain('LOCATION:Parc de la Boverie\\, Parc de la Boverie 3\\, 4020\\, Liège');
    expect(c.text.match(/BEGIN:VEVENT/g)).toHaveLength(1); // annulé, provisoire et poste d'un autre exclus
    // plans d'accès : le lieu, le champ « Lieu » du projet (lien gardé) et celui de la fiche du lieu (coordonnées)
    expect(c.text).toContain("Plans d'accès :\\n- Lieu : https://www.google.com/maps/search/?api=1&query=Parc%20de%20la%20Boverie%203%2C%204020%2C%20Li%C3%A8ge");
    expect(c.text).toContain('\\n- Parking : https://maps.app.goo.gl/abc\\n  Code 4321\\n- Entrée artistes : https://www.google.com/maps/search/?api=1&query=50.63%2C%205.57');
    expect(c.text).not.toContain('Repas');
    await collegue.sync('push', { ws: 'principal', changes: [put('subprojects', { id: 'sp1', projectId: 'pr1', name: 'Grande scène', status: 'confirme' })].map((x) => ({ ...x, u: '2030-02-02T10:00:00Z', d: { ...x.d, updatedAt: '2030-02-02T10:00:00Z' } })) });
    c = await get();
    expect(c.text).toContain('SUMMARY:Régisseur son — Festival');
    expect(c.text).toContain('STATUS:CONFIRMED');
    const page = await (await fetch(`${root}/public.php?agenda=AGENDAtoken12345678`)).text();
    expect(page).toContain('calendar.google.com/calendar/r?cid=http');
    expect(page).toContain('webcal://');
    expect((await fetch(`${root}/public.php?cal=INCONNUtoken12345678`)).status).toBe(404);
  });
  it('fiche publique du matériel (QR) : sans connexion, colisage, utilisation et documents, rien de privé', async () => {
    const u = '2030-02-03T10:00:00Z';
    const put = (t: string, d: Record<string, unknown>) => ({ t, id: String(d.id), d: { ...d, updatedAt: u }, u });
    const KEY = 'FICHEpubliqueCle1234567';
    const pdf = 'data:application/pdf;base64,' + Buffer.from('%PDF-notice').toString('base64');
    const html = 'data:text/html;base64,' + Buffer.from('<script>alert(1)</script>').toString('base64');
    await collegue.sync('push', { ws: 'principal', changes: [
      put('settings', { id: 'main', publicCardKey: KEY, company: { name: 'FABRI' }, customFields: [
        { id: 'cf-park', label: 'Parking', entity: 'projet', type: 'lieu' }, { id: 'cf-art', label: 'Entrée artistes', entity: 'contact', type: 'lieu' },
        { id: 'cf-txt', label: 'Repas', entity: 'projet', type: 'texte' }] }),
      put('equipment', { id: 'eqA', name: 'Ordinateur portable', brand: 'Dell', code: 'F-I-0001', dailyPrice: 987, replacementValue: 15432, notes: 'Note interne secrète', location: 'Étagère B',
        weight: 2.5, dims: { l: 40, w: 30, h: 10 }, packedPer: 4, contents: [{ name: 'Chargeur 65 W', qty: 1 }, { name: 'Câble USB-C', qty: 2 }], accessories: [{ equipmentId: 'eqB', qty: 1, free: true }],
        usageInfo: 'Allumer puis\nse connecter au Wi-Fi.', isKit: false, kitItems: [], quantity: 3 }),
      put('equipment', { id: 'eqB', name: 'Housse de transport', isKit: false, kitItems: [], quantity: 3, dailyPrice: 0 }),
      put('units', { id: 'unA2', equipmentId: 'eqA', number: 2, barcode: 'F-I-0001-02', serial: 'SN-77', status: 'hs' }),
      put('files', { id: 'docA', projectId: '', equipmentId: 'eqA', name: 'Notice.pdf', type: 'application/pdf', size: 2048, blob: { dataUrl: pdf } }),
      put('files', { id: 'docH', projectId: '', equipmentId: 'eqA', name: 'piege.html', type: 'text/html', size: 30, blob: { dataUrl: html } }),
      put('files', { id: 'docP', projectId: 'pr1', name: 'Plan.pdf', type: 'application/pdf', size: 10, blob: { dataUrl: pdf } }),
    ] });
    const r = await fetch(`${root}/public.php?f=${KEY}&c=f-i-0001`);
    expect(r.status).toBe(200);
    const page = await r.text();
    for (const t of ['Ordinateur portable', 'FABRI', 'Chargeur 65 W', '<b>2 ×</b> Câble USB-C', 'Housse de transport', '2,5 kg', '40 × 30 × 10 cm (0,012 m³)', 'par 4 dans une caisse',
      'Allumer puis\nse connecter au Wi-Fi.', 'Notice.pdf', 'piege.html', 'F-I-0001<']) expect(page).toContain(t);
    for (const t of ['987', '15432', 'secrète', 'Étagère B', 'Plan.pdf', 'Festival']) expect(page).not.toContain(t);
    // étiquette d'une unité : son numéro, et l'avertissement « hors service »
    const unit = await (await fetch(`${root}/public.php?f=${KEY}&c=F-I-0001-02`)).text();
    expect(unit).toContain('unité n° 2');
    expect(unit).toContain('hors service');
    // documents : le PDF s'ouvre, le HTML est forcé en téléchargement (jamais exécuté), un document d'un projet est refusé
    const d = await fetch(`${root}/public.php?f=${KEY}&c=F-I-0001&doc=docA`);
    expect(d.headers.get('content-type')).toBe('application/pdf');
    expect(await d.text()).toBe('%PDF-notice');
    const h = await fetch(`${root}/public.php?f=${KEY}&c=F-I-0001&doc=docH`);
    expect(h.headers.get('content-type')).toBe('application/octet-stream');
    expect(h.headers.get('content-disposition')).toContain('attachment');
    expect(h.headers.get('content-security-policy')).toContain('sandbox');
    expect((await fetch(`${root}/public.php?f=${KEY}&c=F-I-0001&doc=docP`)).status).toBe(404);
    // mauvaise clé, code inconnu, injection : introuvable
    expect((await fetch(`${root}/public.php?f=MAUVAISEcle1234567890&c=F-I-0001`)).status).toBe(404);
    expect((await fetch(`${root}/public.php?f=${KEY}&c=INCONNU`)).status).toBe(404);
    expect((await fetch(`${root}/public.php?f=${KEY}&c=${encodeURIComponent('%')}`)).status).toBe(404);
  });
  it('mot de passe oublié avec le code d’installation : appliqué au compte dans toutes les bases', async () => {
    const u = '2030-03-01T10:00:00Z';
    const dup = (id: string) => ({ t: 'users', id, d: { id, name: 'Double', email: 'double@exemple.org', salt, passHash: hash('ancien'), role: 'admin', active: true, updatedAt: u }, u });
    await collegue.sync('push', { ws: 'principal', changes: [dup('dup-0001')] });
    const autre = new Agent();
    expect((await autre.auth('login', { ws: 'autrebase', email: 'autre@exemple.org', password: 'motdepasse' })).status).toBe(200);
    await autre.sync('push', { ws: 'autrebase', changes: [dup('dup-0002')] });
    const x = new Agent();
    expect((await x.auth('recover', { ws: 'principal', email: 'double@exemple.org', code: 'FAUXCODE00', password: 'nouveau1' })).status).toBe(401);
    const code = readFileSync(join(data, 'code-installation.txt'), 'utf8').trim();
    const r = await x.auth('recover', { ws: 'principal', email: 'Double@exemple.org', code, password: 'nouveau1' });
    expect(r.json.accounts).toBe(2);
    expect((await x.auth('login', { ws: 'principal', email: 'double@exemple.org', password: 'nouveau1' })).status).toBe(200);
    expect((await x.auth('login', { ws: 'autrebase', email: 'double@exemple.org', password: 'nouveau1' })).status).toBe(200);
    expect((await x.auth('login', { ws: 'principal', email: 'double@exemple.org', password: 'ancien' })).status).toBe(401);
    expect((await x.auth('recover', { ws: 'principal', email: 'personne@exemple.org', code, password: 'nouveau1' })).status).toBe(404);
  });
  it('comptes v2 : un compte par email ; toutes les bases où l’email est utilisateur s’ouvrent à la connexion', async () => {
    // une 3e base, gérée par quelqu'un d'autre, avec le même email mais un autre mot de passe
    const autre = new Agent();
    expect((await autre.auth('login', { ws: 'autrebase', email: 'autre@exemple.org', password: 'motdepasse' })).status).toBe(200);
    const pirate = { id: 'dup-0003', name: 'Double', email: 'double@exemple.org', salt, passHash: hash('autre-mdp'), role: 'admin', active: true };
    expect((await autre.auth('setup', { ws: 'troisieme', user: pirate })).status).toBe(200);
    const me = new Agent();
    const r = await me.auth('login', { ws: 'principal', email: 'double@exemple.org', password: 'nouveau1' });
    expect(r.status).toBe(200);
    // la base où l'email a été ajouté s'ouvre aussi (l'appartenance suffit : c'est le mot de passe du COMPTE qui compte)
    expect(r.json.bases.map((b: { ws: string }) => b.ws).sort()).toEqual(['autrebase', 'principal', 'troisieme']);
    expect((await me.sync('ping', undefined, '&ws=autrebase')).status).toBe(200); // sans se reconnecter
    expect((await me.sync('ping', undefined, '&ws=troisieme')).status).toBe(200);
    // le mot de passe de la fiche créée ailleurs ne donne PAS accès au compte
    expect((await new Agent().auth('login', { email: 'double@exemple.org', password: 'autre-mdp' })).status).toBe(401);
    const list = await me.auth('bases');
    expect(list.json.bases.find((b: { ws: string }) => b.ws === 'autrebase')).toMatchObject({ userId: 'dup-0002', role: 'admin' });
    // se déconnecter ferme toutes les bases
    await me.auth('logout', { ws: 'principal', all: true });
    expect((await me.sync('ping', undefined, '&ws=autrebase')).status).toBe(401);
  });
  it('comptes v2 : reprise d’un ancien compte : une fiche créée dans une autre base avec le même email ne reçoit pas de mot de passe', async () => {
    const u = '2030-04-01T10:00:00Z';
    await nico2().then((n) => n.sync('push', { ws: 'principal', changes: [{ t: 'users', id: 'vieux-1', d: { id: 'vieux-1', name: 'Vieux', email: 'vieux@exemple.org', salt, passHash: hash('vrai'), role: 'warehouse', active: true, updatedAt: u }, u }] }));
    const autre = new Agent();
    await autre.auth('login', { email: 'autre@exemple.org', password: 'motdepasse' });
    await autre.sync('push', { ws: 'autrebase', changes: [{ t: 'users', id: 'vieux-2', d: { id: 'vieux-2', name: 'Faux', email: 'vieux@exemple.org', salt, passHash: hash('pirate'), role: 'admin', active: true, updatedAt: u }, u }] });
    expect((await new Agent().auth('login', { email: 'vieux@exemple.org', password: 'pirate' })).status).toBe(401);
    // la fiche de l'autre base n'a pas reçu de mot de passe (l'email est déjà dans une autre base) : le vrai mot de passe reste seul valable
    const pushed = await autre.sync('pull', undefined, '&ws=autrebase&since=0');
    expect(pushed.json.changes.find((c: { id: string }) => c.id === 'vieux-2')?.d.passHash).toBeUndefined();
    expect((await new Agent().auth('login', { email: 'vieux@exemple.org', password: 'vrai' })).status).toBe(200);
  });
  it('comptes v2 : base créée et attribuée par l’administrateur du serveur (qui n’en voit rien), utilisateur ajouté par son administrateur, compte sans base, suppression', async () => {
    const boss = await nico2();
    const acc = await boss.auth('account');
    expect(acc.json.account.superAdmin).toBe(true);
    expect((await boss.auth('admin_create', { ws: 'paul', name: 'Paul SPRL', email: 'paul@exemple.org', userName: 'Paul' })).status).toBe(200);
    expect((await boss.auth('admin_create', { ws: 'paul', name: 'Doublon', email: 'x@exemple.org' })).status).toBe(409);
    // super admin : les bases et leurs comptes (email, rôle), jamais leur contenu
    const list = (await boss.auth('admin_bases')).json.bases as Record<string, unknown>[];
    const pb = list.find((b) => b.ws === 'paul') as { members: { email: string; role: string }[] };
    expect(Object.keys(pb).sort()).toEqual(['created', 'members', 'mine', 'name', 'ws']);
    expect(pb.members.map((m) => [m.email, m.role])).toEqual([['paul@exemple.org', 'admin']]);
    expect((await boss.sync('pull', undefined, '&ws=paul&since=0')).status).toBe(401);
    // il attribue la base à un compte, change ses pouvoirs, le retire ; le dernier administrateur d'une base reste
    expect((await boss.auth('admin_member', { ws: 'paul', email: 'lea3@exemple.org', name: 'Léa', role: 'warehouse' })).status).toBe(200);
    expect((await boss.auth('admin_member', { ws: 'paul', email: 'paul@exemple.org', name: 'Paul', role: 'warehouse' })).json.error).toBe('last_admin');
    expect((await boss.auth('admin_member', { ws: 'paul', email: 'lea3@exemple.org', name: 'Léa', role: 'admin' })).status).toBe(200);
    const accts = (await boss.auth('admin_accounts')).json.accounts as { email: string; superAdmin: boolean; bases: { ws: string; role: string; userId: string }[] }[];
    const lea = accts.find((a) => a.email === 'lea3@exemple.org')!;
    expect(lea.bases.map((b) => [b.ws, b.role])).toEqual([['paul', 'admin']]);
    expect(accts.find((a) => a.email === 'nico@exemple.org')!.superAdmin).toBe(true);
    expect((await boss.auth('admin_member', { ws: 'paul', userId: lea.bases[0].userId, remove: true })).status).toBe(200);
    // pas super admin : refusé — même un administrateur ajouté plus tard à la base principale
    const autre = new Agent();
    await autre.auth('login', { email: 'autre@exemple.org', password: 'motdepasse' });
    expect((await boss.auth('admin_member', { ws: 'principal', email: 'autre@exemple.org', name: 'Autre', role: 'admin' })).status).toBe(200);
    expect((await autre.auth('account')).json.account.superAdmin).toBe(false);
    expect((await autre.auth('admin_bases')).status).toBe(403);
    expect((await autre.auth('admin_accounts')).status).toBe(403);
    expect((await autre.auth('delete_base', { ws: 'paul', confirm: 'paul' })).status).toBe(403);
    // Paul crée son mot de passe (comme avec le lien d'invitation) puis se connecte : sa base s'ouvre
    // (les essais ratés des tests précédents atteignent la limite par adresse : remise à zéro)
    spawnSync('php', ['-r', `require '${resolve('server/_fabevent.php')}'; fe_db()->exec('DELETE FROM login_fails');`], { env: { ...process.env, FABEVENT_DATA: data } });
    await new Agent().auth('recover', { email: 'paul@exemple.org', code: readFileSync(join(data, 'code-installation.txt'), 'utf8').trim(), password: 'paul1234' });
    const paul = new Agent();
    const lp = await paul.auth('login', { email: 'paul@exemple.org', password: 'paul1234' });
    expect(lp.json.bases.map((b: { ws: string }) => b.ws)).toEqual(['paul']);
    expect(lp.json.user).toBeNull(); // aucune base demandée
    expect((await paul.sync('ping', undefined, '&ws=paul')).status).toBe(200);
    expect((await paul.sync('ping', undefined, '&ws=principal')).status).toBe(401);
    // l'administrateur de la base ajoute ses utilisateurs par email
    expect((await paul.auth('admin_member', { ws: 'paul', email: 'lea2@exemple.org', name: 'Léa', role: 'warehouse' })).status).toBe(200);
    // une base demande sa confirmation
    expect((await boss.auth('delete_base', { ws: 'paul', confirm: 'non' })).status).toBe(400);
    expect((await boss.auth('delete_base', { ws: 'paul', confirm: 'paul' })).status).toBe(200);
    // supprimée : ses appareils reçoivent 410 (ils effacent leur copie), le compte n'a plus de base
    expect((await paul.sync('pull', undefined, '&ws=paul&since=0')).status).toBe(410);
    const after = await paul.auth('account');
    expect(after.json.bases).toEqual([]);
    expect((await boss.auth('admin_bases')).json.bases.some((b: { ws: string }) => b.ws === 'paul')).toBe(false);
  });
  it('base supprimée puis recréée sous le même nom : nouvelle génération, l’ancienne copie ne revient pas', async () => {
    const boss = await nico2();
    const login = async () => { const a = new Agent(); await a.auth('login', { email: 'paul@exemple.org', password: 'paul1234' }); return a; };
    expect((await boss.auth('admin_create', { ws: 'atelier', name: 'Atelier', email: 'paul@exemple.org', userName: 'Paul' })).status).toBe(200);
    let paul = await login();
    const g1 = (await paul.sync('gen', undefined, '&ws=atelier')).json.gen as string;
    expect(g1).toBeTruthy();
    const old = { t: 'projects', id: 'ancien-projet', d: { id: 'ancien-projet', name: 'Projet de l’ancienne base', updatedAt: '2026-01-01T00:00:00.000Z' }, u: '2026-01-01T00:00:00.000Z' };
    expect((await paul.sync('push', { ws: 'atelier', gen: g1, changes: [old] })).status).toBe(200);
    expect((await boss.auth('delete_base', { ws: 'atelier', confirm: 'atelier' })).status).toBe(200);
    await new Promise((r) => setTimeout(r, 1100)); // date de création différente (à la seconde)
    expect((await boss.auth('admin_create', { ws: 'atelier', name: 'Atelier', email: 'paul@exemple.org', userName: 'Paul' })).status).toBe(200);
    paul = await login();
    const g2 = (await paul.sync('gen', undefined, '&ws=atelier')).json.gen as string;
    expect(g2).toBeTruthy();
    expect(g2).not.toBe(g1);
    // un appareil qui a gardé l'ancienne copie : son envoi est refusé, rien n'est écrit
    const stale = await paul.sync('push', { ws: 'atelier', gen: g1, changes: [old] });
    expect(stale.status).toBe(409);
    expect(stale.json).toEqual({ error: 'gen', gen: g2 });
    const pulled = (await paul.sync('pull', undefined, '&ws=atelier&since=0')).json;
    expect(pulled.gen).toBe(g2);
    expect(pulled.changes.some((c: { id: string }) => c.id === 'ancien-projet')).toBe(false);
    // la nouvelle base fonctionne normalement
    expect((await paul.sync('push', { ws: 'atelier', gen: g2, changes: [{ ...old, id: 'nouveau', d: { id: 'nouveau', name: 'Nouveau' } }] })).status).toBe(200);
    // un ancien appareil (sans génération) reste accepté
    expect((await paul.sync('push', { ws: 'atelier', changes: [{ ...old, id: 'n2', d: { id: 'n2' } }] })).status).toBe(200);
  });
  it('import Rentman (rentman.php) : clé vérifiée puis gardée sur le serveur, jamais renvoyée ; lecture page par page', async () => {
    const boss = await nico2();
    const rm = (action: string, body?: unknown, params = '') => boss.req('rentman.php', action, body, '&ws=principal' + params);
    expect((await new Agent().req('rentman.php', 'status', undefined, '&ws=principal')).status).toBe(401);
    expect((await rm('status')).json).toMatchObject({ ok: true, configured: false });
    expect((await rm('get', undefined, '&path=contacts')).json.error).toBe('no_key');
    expect((await rm('key', { ws: 'principal', key: 'mauvais' })).json.error).toBe('refused');
    expect((await rm('key', { ws: 'principal', key: 'bon-jeton' })).status).toBe(200);
    const st = await rm('status');
    expect(st.json.configured).toBe(true);
    expect(JSON.stringify(st.json)).not.toContain('bon-jeton');
    const page = await rm('get', undefined, '&path=contacts&offset=0');
    expect(page.json).toMatchObject({ status: 200, data: [{ id: 1, displayname: 'Client A', limit: 300 }] });
    expect((await rm('get', undefined, '&path=crew')).json.status).toBe(403); // droits de la clé : collection ignorée
    expect((await rm('get', undefined, '&path=../users')).status).toBe(400); // seulement les collections Rentman connues
    const f = await fetch(`${root}/rentman.php?action=file&ws=principal&url=${encodeURIComponent(`http://127.0.0.1:${rmPort}/files/1.pdf`)}`, { headers: { Cookie: [...boss.jar].map(([k, v]) => `${k}=${v}`).join('; ') } });
    expect(await f.text()).toBe('%PDF-test');
    expect((await rm('file', undefined, '&url=' + encodeURIComponent('https://exemple.org/x'))).status).toBe(400); // pas un autre site
    expect((await rm('forget', { ws: 'principal' })).status).toBe(200);
    expect((await rm('status')).json.configured).toBe(false);
  });
  it('recherche par n° de TVA (lookup.php) : réservée aux comptes connectés, n° vérifié', async () => {
    expect((await new Agent().req('lookup.php', 'x', undefined, '&vat=BE0417497106')).status).toBe(401);
    const r = await collegue.req('lookup.php', 'x', undefined, '&ws=principal&vat=abc');
    expect(r.status).toBe(400);
  });
  it('serveur MCP (mcp.php) : jeton par base, lecture, écriture synchronisée, lecture seule respectée, secrets jamais lus', async () => {
    const boss = await nico2();
    const mg = (action: string, body?: unknown) => boss.req('mcp.php', action, body, '&ws=principal');
    expect((await new Agent().req('mcp.php', 'tokens', undefined, '&ws=principal')).status).toBe(401);
    const rw = (await mg('create', { ws: 'principal', label: 'Claude', write: true })).json.token as string;
    const ro = (await mg('create', { ws: 'principal', label: 'Lecture', write: false })).json.token as string;
    expect(rw).toMatch(/^fem_[a-f0-9]{48}$/);
    const list = await mg('tokens');
    expect(list.json.tokens.map((t: { label: string }) => t.label)).toEqual(['Claude', 'Lecture']);
    expect(JSON.stringify(list.json)).not.toContain(rw);

    // données de la base, envoyées comme par un appareil
    const u = '2031-01-01T00:00:00.000Z'; // après les fiches des tests précédents
    const sync = await nico2();
    await sync.sync('push', { ws: 'principal', changes: [
      { t: 'categories', id: 'cat-lum', d: { id: 'cat-lum', name: 'Lumière' }, u },
      { t: 'categories', id: 'cat-par', d: { id: 'cat-par', name: 'Projecteurs', parentId: 'cat-lum' }, u },
      { t: 'equipment', id: 'eq-par', d: { id: 'eq-par', name: 'PAR LED', quantity: 10, dailyPrice: 12, isKit: false, kitItems: [], categoryId: 'cat-par' }, u },
      { t: 'contacts', id: 'c-1', d: { id: 'c-1', type: 'client', company: 'Mairie de Namur', city: 'Namur' }, u },
      { t: 'people', id: 'pe-1', d: { id: 'pe-1', name: 'Emma', dailyRate: 300, external: false, sheetToken: 'secret-fiche' }, u },
      { t: 'projects', id: 'p-1', d: { id: 'p-1', number: 'P-2030-001', name: 'Festival', status: 'confirme', start: '2030-06-10T08:00', end: '2030-06-12T23:00', discount: 0, clientId: 'c-1' }, u },
      { t: 'subprojects', id: 'sp-1', d: { id: 'sp-1', projectId: 'p-1', name: 'Principal', status: 'confirme', start: '2030-06-10T08:00', end: '2030-06-12T23:00', order: 0 }, u },
      { t: 'lines', id: 'l-1', d: { id: 'l-1', projectId: 'p-1', subprojectId: 'sp-1', equipmentId: 'eq-par', name: 'PAR LED', qty: 6, unitPrice: 12, discount: 0, order: 0 }, u },
      { t: 'settings', id: 'main', d: { id: 'main', crewFunctions: [{ name: 'Technicien son', dayRate: 350 }], counters: {} }, u },
    ] });

    const call = async (tok: string, body: unknown, viaUrl = false) => {
      const r = await fetch(`${root}/mcp.php${viaUrl ? `?key=${tok}` : ''}`, { method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...(viaUrl ? {} : { Authorization: `Bearer ${tok}` }) } });
      return { status: r.status, json: r.status === 202 ? null : await r.json() };
    };
    let n = 0;
    const tool = async (tok: string, name: string, args: Record<string, unknown> = {}) => {
      const r = await call(tok, { jsonrpc: '2.0', id: ++n, method: 'tools/call', params: { name, arguments: args } });
      const res = r.json.result;
      return { error: res.isError as boolean, text: res.content[0].text as string, data: res.isError ? null : JSON.parse(res.content[0].text) };
    };

    expect((await call('fem_' + '0'.repeat(48), { jsonrpc: '2.0', id: 1, method: 'initialize' })).status).toBe(401);
    const init = await call(rw, { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } } });
    expect(init.json.result).toMatchObject({ protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'fabevent' } });
    expect((await call(rw, { jsonrpc: '2.0', method: 'notifications/initialized' })).status).toBe(202);
    const names = (await call(rw, { jsonrpc: '2.0', id: 2, method: 'tools/list' })).json.result.tools.map((t: { name: string }) => t.name);
    expect(names).toEqual(expect.arrayContaining(['chercher', 'projet', 'disponibilite', 'creer_projet', 'ajouter_materiel', 'ajouter_poste']));
    const roNames = (await call(ro, { jsonrpc: '2.0', id: 3, method: 'tools/list' }, true)).json.result.tools.map((t: { name: string }) => t.name);
    expect(roNames).not.toContain('creer_projet');

    const found = await tool(ro, 'chercher', { texte: 'namur' });
    expect(found.data.contacts.resultats[0]).toMatchObject({ id: 'c-1', societe: 'Mairie de Namur' });
    expect(found.data.projets.resultats[0]).toMatchObject({ numero: 'P-2030-001', client: 'Mairie de Namur' });
    expect((await tool(ro, 'disponibilite', { materiel: 'eq-par', du: '2030-06-11', au: '2030-06-11' })).data).toMatchObject({ stock: 10, disponible: 4 });
    expect((await tool(ro, 'fiche', { type: 'equipe', id: 'pe-1' })).text).not.toContain('secret-fiche');
    expect((await tool(ro, 'creer_projet', { nom: 'X', debut: '2030-01-01', fin: '2030-01-02' })).error).toBe(true);

    const np = await tool(rw, 'creer_projet', { nom: 'Mariage Dupont', debut: '2030-06-11', fin: '2030-06-11', client_id: 'c-1', statut: 'option' });
    expect(np.data.projet).toMatchObject({ numero: expect.stringMatching(/^P-\d{4}-\d{3}$/), debut: '2030-06-11T08:00', fin: '2030-06-11T23:00', client: 'Mairie de Namur' });
    const add = await tool(rw, 'ajouter_materiel', { projet: np.data.projet.numero, materiel: 'eq-par', quantite: 6 });
    expect(add.data).toMatchObject({ ajoute: true, prix_jour: 12, disponible_apres_ajout: -2, groupe: 'Lumière' }); // groupe du devis = catégorie principale
    expect(add.data.attention).toContain('manque 2');
    const post = await tool(rw, 'ajouter_poste', { projet: np.data.projet.id, fonction: 'technicien son', nombre: 2, technicien_id: 'pe-1' });
    expect(post.data).toMatchObject({ ajoute: 2, fonction: 'Technicien son', tarif: 350 });
    const detail = await tool(ro, 'projet', { projet: np.data.projet.id });
    expect(detail.data.sous_projets[0].materiel[0]).toMatchObject({ nom: 'PAR LED', quantite: 6 });
    expect(detail.data.sous_projets[0].postes.map((p: { technicien: string }) => p.technicien).sort()).toEqual(['Emma', 'À POURVOIR'].sort());

    // ce que l'IA a créé arrive sur les appareils par la synchro
    const pulled = (await sync.sync('pull', undefined, '&ws=principal&since=0')).json.changes as { t: string; d: { name?: string; status?: string; projectId?: string } }[];
    expect(pulled.some((c) => c.t === 'projects' && c.d?.name === 'Mariage Dupont' && c.d.status === 'option')).toBe(true);
    expect(pulled.filter((c) => c.t === 'crew' && c.d?.projectId === np.data.projet.id)).toHaveLength(2);

    // jeton supprimé : plus d'accès
    const id = list.json.tokens[0].id;
    expect((await mg('revoke', { ws: 'principal', id })).status).toBe(200);
    expect((await call(rw, { jsonrpc: '2.0', id: 9, method: 'tools/list' })).status).toBe(401);
  });
  it('Mes prestations : l’adresse iCal secrète et les abonnements push ne partent jamais vers un autre rôle que l’administrateur', async () => {
    const boss = await nico2();
    const u = '2031-01-01T10:00:00Z';
    const presta = { homeAddress: 'Rue du Test 1, Namur', perKm: 0.42, agendaUrl: 'https://calendar.google.com/calendar/ical/secret/basic.ics',
      pushSubscriptions: [{ endpoint: 'https://push.example.org/abc', keys: { p256dh: 'x', auth: 'y' }, createdAt: u }] };
    const mag = { id: 'mag-0001', name: 'Max', email: 'max@exemple.org', salt, passHash: hash('max123'), role: 'warehouse', active: true, updatedAt: u };
    expect((await boss.sync('push', { ws: 'principal', changes: [
      { t: 'settings', id: 'main', d: { id: 'main', company: { name: 'FABRI' }, counters: {}, presta }, u },
      { t: 'users', id: mag.id, d: mag, u },
    ] })).json.applied).toBe(2);
    const settingsOf = async (a: Agent) => (await a.sync('pull', undefined, '&ws=principal&since=0')).json.changes.find((c: { t: string }) => c.t === 'settings').d;
    // administrateur : tout
    expect((await settingsOf(boss)).presta).toEqual(presta);
    // magasinier : le reste des réglages « Mes prestations », sans l'agenda ni les appareils
    const max = new Agent();
    expect((await max.auth('login', { ws: 'principal', email: 'max@exemple.org', password: 'max123' })).status).toBe(200);
    const seen = await settingsOf(max);
    expect(seen.presta).toEqual({ homeAddress: 'Rue du Test 1, Namur', perKm: 0.42 });
    expect(JSON.stringify(seen)).not.toContain('calendar.google.com');
    // son appareil renvoie les réglages (sans l'adresse) : la version du serveur est gardée
    await max.sync('push', { ws: 'principal', changes: [{ t: 'settings', id: 'main', d: { ...seen, counters: { 'F-2031': 3 } }, u: '2031-01-02T10:00:00Z' }] });
    expect((await settingsOf(boss)).presta).toEqual(presta);
  });
  it('déconnexion', async () => {
    await collegue.auth('logout', { ws: 'principal' });
    expect((await collegue.sync('ping', undefined, '&ws=principal')).status).toBe(401);
  });
  it('les scripts n’utilisent rien des pages internes du site', async () => {
    for (const f of ['_fabevent.php', 'auth.php', 'sync.php', 'mail.php', 'public.php', 'oauth.php', 'diag.php']) {
      const src = readFileSync(resolve('server', f), 'utf8');
      expect(src.includes("interne/_lib"), f).toBe(false);
    }
  });
  it('la base par défaut (« principal ») peut être supprimée ; l’administrateur du serveur le reste', async () => {
    const boss = await nico2();
    expect((await boss.auth('delete_base', { ws: 'principal', confirm: 'principal' })).status).toBe(200);
    expect((await boss.sync('pull', undefined, '&ws=principal&since=0')).status).toBe(410);
    const acc = await boss.auth('account');
    expect(acc.json.account.superAdmin).toBe(true);
    expect(acc.json.bases.some((b: { ws: string }) => b.ws === 'principal')).toBe(false);
    expect((await boss.auth('admin_bases')).status).toBe(200);
  });
});
