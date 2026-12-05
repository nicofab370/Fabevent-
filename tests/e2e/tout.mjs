/**
 * Tous les tests de bout en bout en parallèle : l'application est construite une seule fois, puis
 * run.mjs (en plusieurs parts), l'audit mobile, les combinaisons et les parcours tournent en même temps,
 * chacun sur son port. Les sorties complètes vont dans tests/e2e/logs/ ; le résumé s'affiche à la fin.
 *
 * Usage : node tests/e2e/tout.mjs            (npm run test:e2e:tout)
 *   E2E_JOBS=4   nombre de tests lancés en même temps (par défaut : le nombre de processeurs)
 *   E2E_PARTS=3  nombre de parts de run.mjs
 *   --sans-build ne reconstruit pas l'application (dist/ déjà à jour)
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { join } from 'node:path';

const t0 = Date.now();
const sec = (ms) => `${Math.round(ms / 1000)} s`;
if (!process.argv.includes('--sans-build')) {
  console.log('Construction de l’application…');
  const b = spawnSync('npm', ['run', 'build'], { stdio: 'ignore' });
  if (b.status !== 0) { console.error('La construction a échoué (npm run build).'); process.exit(1); }
  console.log(`  construite en ${sec(Date.now() - t0)}`);
}

const PARTS = Number(process.env.E2E_PARTS) || 3;
const JOBS = Number(process.env.E2E_JOBS) || availableParallelism();
/** les plus longs d'abord : ils fixent la durée totale */
const jobs = [
  ...Array.from({ length: PARTS }, (_, i) => ({ name: `run ${i + 1}/${PARTS}`, file: 'run.mjs', shard: `${i + 1}/${PARTS}` })),
  { name: 'combinaisons 1/2', file: 'combinaisons.mjs', shard: '1/2' },
  { name: 'combinaisons 2/2', file: 'combinaisons.mjs', shard: '2/2' },
  { name: 'audit mobile (téléphone)', file: 'mobile-audit.mjs', shard: '1/2', args: ['--strict'] },
  { name: 'audit mobile (ordinateur)', file: 'mobile-audit.mjs', shard: '2/2', args: ['--strict'] },
  { name: 'parcours', file: 'parcours.mjs' },
];

const LOGS = join('tests', 'e2e', 'logs');
mkdirSync(LOGS, { recursive: true });
// ports distincts (jamais 5060-5061, refusés par Chrome) ; run.mjs prend aussi PORT + 1000 pour le serveur PHP
const portOf = (i) => 4400 + i * 20;

const results = [];
let next = 0;
async function worker() {
  while (next < jobs.length) {
    const i = next++;
    const j = jobs[i];
    const start = Date.now();
    const out = [];
    const code = await new Promise((resolve) => {
      const p = spawn('node', [join('tests', 'e2e', j.file), ...(j.args || [])], {
        env: { ...process.env, E2E_PORT: String(portOf(i)), ...(j.shard ? { E2E_SHARD: j.shard } : {}) },
      });
      p.stdout.on('data', (d) => out.push(d));
      p.stderr.on('data', (d) => out.push(d));
      p.on('close', resolve);
    });
    const text = Buffer.concat(out).toString();
    const log = join(LOGS, `${j.name.replace(/[^a-z0-9]+/gi, '-').replace(/-$/, '')}.log`);
    writeFileSync(log, text);
    const lines = text.trim().split('\n');
    const r = { ...j, code, ms: Date.now() - start, log, failed: lines.filter((l) => /^\s*✗/.test(l)), summary: lines.slice(-1)[0] || '' };
    results.push(r);
    console.log(`${code === 0 ? '✓' : '✗'} ${j.name} — ${sec(r.ms)} — ${r.summary.trim()}`);
  }
}
console.log(`${jobs.length} tests, ${JOBS} en même temps…`);
await Promise.all(Array.from({ length: Math.min(JOBS, jobs.length) }, worker));

const bad = results.filter((r) => r.code !== 0);
console.log(`\nTerminé en ${sec(Date.now() - t0)}.`);
if (bad.length) {
  console.log(`\n${bad.length} test(s) en échec :`);
  for (const r of bad) {
    console.log(`\n— ${r.name} (journal : ${r.log})`);
    for (const l of (r.failed.length ? r.failed : [r.summary]).slice(0, 15)) console.log('  ' + l.trim());
  }
}
process.exit(bad.length ? 1 : 0);
