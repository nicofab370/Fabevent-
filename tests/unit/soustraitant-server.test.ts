import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { testPort } from './port';

/*
 * Sous-traitant connecté au serveur : il ne reçoit que ses jobs (lieu, horaires, matériel, notes publiques),
 * jamais les prix, coûts, clients, notes privées, mails, documents, ni les autres projets.
 */
const hasPhp = spawnSync('php', ['-v']).status === 0;
const port = testPort(6700, 300);
const root = `http://127.0.0.1:${port}`;
let php: ChildProcess;

class Agent {
  jar = new Map<string, string>();
  async req(script: string, action: string, body?: unknown, params = '') {
    const r = await fetch(`${root}/${script}?action=${action}${params}`, {
      method: body ? 'POST' : 'GET', body: body ? JSON.stringify(body) : undefined,
      headers: { 'Content-Type': 'application/json', Cookie: [...this.jar].map(([k, v]) => `${k}=${v}`).join('; ') },
    });
    for (const c of r.headers.getSetCookie()) {
      const [kv] = c.split(';'); const [k, v] = kv.split('=');
      if (v && !/Max-Age=0/i.test(c) && !c.includes('=deleted')) this.jar.set(k, v); else this.jar.delete(k);
    }
    return { status: r.status, json: await r.json().catch(() => ({})) as Record<string, any> };
  }
}

describe.skipIf(!hasPhp)('sous-traitant : ses jobs seulement, sans prix ni infos privées', () => {
  const admin = new Agent();
  const sub = new Agent();
  const now = new Date(Date.now() - 60000).toISOString();
  const soon = new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10);
  let view: Record<string, any[]> = {};
  beforeAll(async () => {
    const data = mkdtempSync(join(tmpdir(), 'fabsub-'));
    const cfg = join(data, 'config.php');
    writeFileSync(cfg, `<?php return ['super_admin' => ['email' => 'chef@exemple.org', 'password' => 'mot-de-passe-serveur', 'name' => 'Chef']];`);
    php = spawn('php', ['-S', `127.0.0.1:${port}`, '-t', resolve('server')], { env: { ...process.env, FABEVENT_DATA: data, FABEVENT_CONFIG: cfg }, stdio: 'ignore' });
    for (let i = 0; i < 50; i++) { try { await fetch(`${root}/diag.php`); break; } catch { await new Promise((r) => setTimeout(r, 100)); } }
    await admin.req('auth.php', 'login', { email: 'chef@exemple.org', password: 'mot-de-passe-serveur' });
    await admin.req('auth.php', 'admin_create', { ws: 'societe', name: 'Société', email: 'chef@exemple.org', userName: 'Chef' });
    await admin.req('auth.php', 'login', { ws: 'societe', email: 'chef@exemple.org', password: 'mot-de-passe-serveur' });
    const rec = (t: string, d: Record<string, unknown>) => ({ t, id: d.id, d: { createdAt: now, updatedAt: now, ...d }, u: now });
    const salt = 'sel-sous-traitant';
    const r = await admin.req('sync.php', 'push', { ws: 'societe', changes: [
      rec('users', { id: 'u-sub', name: 'Tom', email: 'tom@exemple.org', role: 'subcontractor', active: true, personId: 'pe-tom', salt, passHash: createHash('sha256').update(`${salt}:motdepasse-tom`).digest('hex') }),
      rec('settings', { id: 'main', company: { name: 'FABRI', iban: 'BE00 SECRET', vatNumber: 'BE0123' }, depots: [{ id: 'd1', name: 'Dépôt', address: 'Rue 1' }], vatRate: 21 }),
      rec('people', { id: 'pe-tom', name: 'Tom', phone: '0470', email: 'tom@exemple.org', dailyRate: 400, costRate: 300, external: true }),
      rec('people', { id: 'pe-ann', name: 'Ann', phone: '0471', email: 'ann@exemple.org', dailyRate: 500, costRate: 350, external: false, notes: 'note RH' }),
      rec('people', { id: 'pe-zoe', name: 'Zoé', dailyRate: 1, external: false }),
      rec('contacts', { id: 'c-client', type: 'client', company: 'Client secret', email: 'client@x.be', notes: 'mauvais payeur' }),
      rec('contacts', { id: 'c-lieu', type: 'lieu', company: 'Salle des fêtes', address: 'Rue du Parc 3', city: 'Liège', venueInfo: { access: 'Parking derrière la salle' }, notes: 'négocié -20 %', comments: [{ id: 'k1', at: now, text: 'Quai de déchargement côté rue', onRoadmap: true }, { id: 'k2', at: now, text: 'Le gérant est pénible' }] }),
      rec('projects', { id: 'p-job', number: 'P-2026-001', name: 'Gala', clientId: 'c-client', venueId: 'c-lieu', status: 'confirme', start: soon, end: soon, discount: 10, notes: 'Tenue noire', privateNotes: 'Budget max 8000', noteList: [{ id: 'n1', title: 'Accès', text: 'Badge à l’accueil', on: ['feuille_route'] }, { id: 'n2', title: 'Interne', text: 'Marge serrée', on: [] }, { id: 'n3', title: 'Devis', text: 'Conditions', on: ['devis'] }] }),
      rec('projects', { id: 'p-autre', number: 'P-2026-002', name: 'Autre job', status: 'confirme', start: soon, end: soon, discount: 0 }),
      rec('subprojects', { id: 's-job', projectId: 'p-job', name: 'Grande salle', status: 'confirme', start: soon, end: soon, order: 0, periods: [{ id: 'pe1', name: 'Montage', kind: 'montage', start: soon + 'T08:00', end: soon + 'T12:00' }, { id: 'pe2', name: 'Caché', kind: 'autre', start: soon + 'T13:00', end: soon + 'T14:00', hideInternal: true }] }),
      rec('subprojects', { id: 's-autre', projectId: 'p-autre', name: 'Ailleurs', status: 'confirme', start: soon, end: soon, order: 0 }),
      rec('crew', { id: 'cr-tom', projectId: 'p-job', subprojectId: 's-job', personId: 'pe-tom', function: 'Son', start: soon + 'T08:00', end: soon + 'T23:00', rate: 450, cost: 300, billable: true, final: true, notes: 'Apporter la console' }),
      rec('crew', { id: 'cr-ann', projectId: 'p-job', subprojectId: 's-job', personId: 'pe-ann', function: 'Lumière', start: soon + 'T08:00', end: soon + 'T23:00', rate: 500, cost: 350, billable: true, notes: 'note du poste d’Ann' }),
      rec('crew', { id: 'cr-zoe', projectId: 'p-autre', subprojectId: 's-autre', personId: 'pe-zoe', function: 'Road', start: soon + 'T08:00', end: soon + 'T23:00', rate: 1, billable: true }),
      rec('equipment', { id: 'e1', name: 'Enceinte X12', categoryId: 'cat-son', dailyPrice: 80, purchasePrice: 2000, quantity: 8 }),
      rec('equipment', { id: 'e2', name: 'Machine secrète', dailyPrice: 1 }),
      rec('categories', { id: 'cat-son', name: 'Son' }),
      rec('lines', { id: 'l1', projectId: 'p-job', subprojectId: 's-job', equipmentId: 'e1', name: 'Enceinte X12', qty: 4, unitPrice: 80, discount: 5, order: 0, remark: 'prix spécial', internalRemark: 'x' }),
      rec('lines', { id: 'l2', projectId: 'p-job', subprojectId: 's-job', name: 'Option fumée', qty: 1, unitPrice: 50, discount: 0, order: 1, optional: true }),
      rec('lines', { id: 'l3', projectId: 'p-autre', subprojectId: 's-autre', equipmentId: 'e2', name: 'Machine secrète', qty: 1, unitPrice: 1, discount: 0, order: 0 }),
      rec('docs', { id: 'doc1', projectId: 'p-job', type: 'facture', number: 'F-1' }),
      rec('costs', { id: 'k1', projectId: 'p-job', amount: 999 }),
      rec('mails', { id: 'in-1', projectId: 'p-job', incoming: true, subject: 'Négociation', text: 'secret', to: [], ok: true }),
      rec('files', { id: 'f1', projectId: 'p-job', name: 'contrat.pdf' }),
      rec('prestations', { id: 'pr1', contactId: 'c-client', title: 'Presta freelance', start: soon + 'T08:00', end: soon + 'T18:00', days: [], status: 'planifiee', source: 'manuel', freeAmount: 650 }),
    ] }, '&ws=societe');
    expect(r.json.applied).toBe(25);
    const log = await sub.req('auth.php', 'login', { ws: 'societe', email: 'tom@exemple.org', password: 'motdepasse-tom' });
    expect(log.status).toBe(200);
    const pull = await sub.req('sync.php', 'pull', undefined, '&ws=societe&since=0');
    expect(pull.status).toBe(200);
    expect(pull.json.snapshot).toBe(true);
    view = {};
    for (const c of pull.json.changes) (view[c.t] ||= []).push(c.d);
  });
  afterAll(() => { php?.kill(); });

  it('reçoit son job : salle, horaires, matériel, lieu avec parking, notes publiques, collègue', () => {
    expect(view.projects.map((p) => p.id)).toEqual(['p-job']);
    expect(view.projects[0]).toMatchObject({ name: 'Gala', number: 'P-2026-001', notes: 'Tenue noire', venueId: 'c-lieu' });
    expect(view.projects[0].noteList.map((n: any) => n.id)).toEqual(['n1']);
    expect(view.subprojects.map((s) => s.id)).toEqual(['s-job']);
    expect(view.subprojects[0].periods.map((p: any) => p.id)).toEqual(['pe1']);
    expect(view.lines.map((l) => [l.id, l.qty, l.name])).toEqual([['l1', 4, 'Enceinte X12']]);
    expect(view.equipment.map((e) => e.name)).toEqual(['Enceinte X12']);
    expect(view.contacts.map((c) => c.id)).toEqual(['c-lieu']);
    expect(view.contacts[0].venueInfo.access).toBe('Parking derrière la salle');
    expect(view.contacts[0].comments.map((c: any) => c.text)).toEqual(['Quai de déchargement côté rue']);
    expect(view.crew.map((c) => c.id).sort()).toEqual(['cr-ann', 'cr-tom']);
    expect(view.crew.find((c) => c.id === 'cr-tom').notes).toBe('Apporter la console');
    expect(view.people.map((p) => p.name).sort()).toEqual(['Ann', 'Tom']);
    expect(view.users.map((u) => u.id)).toEqual(['u-sub']);
  });

  it('jamais de prix, de coût, de client, de note privée, de mail, de document ni d’autre projet', () => {
    const all = JSON.stringify(view);
    for (const secret of ['Client secret', 'mauvais payeur', 'Budget max', 'Marge serrée', 'Conditions', 'négocié', 'pénible', 'Négociation', 'contrat.pdf', 'Machine secrète', 'Autre job', 'Zoé', 'prix spécial', 'BE00 SECRET', 'note RH', 'note du poste', 'Option fumée'])
      expect(all, secret).not.toContain(secret);
    for (const k of ['rate', 'cost', 'dailyRate', 'costRate', 'dailyPrice', 'purchasePrice', 'discount', 'privateNotes', 'clientId', 'iban', 'vatNumber'])
      expect(all, k).not.toMatch(new RegExp(`"${k}":(?!0[,}])`));
    for (const t of ['docs', 'costs', 'mails', 'files', 'purchaseOrders', 'notifications', 'prestations']) expect(view[t], t).toBeUndefined();
  });

  it('ne peut rien écrire d’autre que sa fiche, ni demander de numéro, ni lire la boîte des mails', async () => {
    const t = new Date().toISOString();
    const r = await sub.req('sync.php', 'push', { ws: 'societe', changes: [{ t: 'projects', id: 'p-job', d: { id: 'p-job', name: 'Piraté', updatedAt: t }, u: t }] }, '&ws=societe');
    expect(r.json).toMatchObject({ applied: 0, skipped: 1 });
    expect((await sub.req('sync.php', 'next', { ws: 'societe', key: 'F-2026' }, '&ws=societe')).status).toBe(403);
    expect((await sub.req('mail.php', 'status', undefined, '&ws=societe')).status).toBe(403);
    expect((await sub.req('inbox.php', 'status', undefined, '&ws=societe')).status).toBe(403);
  });

  it('rien de neuf : rien renvoyé ; poste retiré : le job disparaît de sa vue', async () => {
    const first = await sub.req('sync.php', 'pull', undefined, '&ws=societe&since=0');
    const again = await sub.req('sync.php', 'pull', undefined, `&ws=societe&since=${first.json.seq}`);
    expect(again.json).toMatchObject({ changes: [] });
    expect(again.json.snapshot).toBeUndefined();
    const t = new Date().toISOString();
    await admin.req('sync.php', 'push', { ws: 'societe', changes: [{ t: 'crew', id: 'cr-tom', d: null, u: t }] }, '&ws=societe');
    const after = await sub.req('sync.php', 'pull', undefined, `&ws=societe&since=${first.json.seq}`);
    expect(after.json.snapshot).toBe(true);
    expect(after.json.changes.filter((c: any) => c.t === 'projects')).toEqual([]);
  });
});
