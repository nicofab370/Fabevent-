/**
 * Tous les tests en parallèle : l'application est construite une fois, puis les suites tournent en même temps
 * (le grand parcours run.mjs découpé en plusieurs parties), au plus autant à la fois que de processeurs.
 *
 *   npm run test:parallele                  tests unitaires + parcours (en 4 parties) + sous-traitant + base supprimée + combinaisons (en 2 parties)
 *   npm run test:parallele -- --tout        + parcours métier, calculs, affichage, téléphone, XSS
 *   options : --parties=3 (découpage du parcours), --max=3 (suites en même temps), --sans-build
 *
 * Le journal de chaque suite est gardé dans un dossier temporaire (chemin affiché à la fin).
 */
import { spawn, spawnSync } from 'node:child_process';
import { createWriteStream, mkdtempSync, readFileSync } from 'node:fs';
import { cpus, tmpdir } from 'node:os';
import { join } from 'node:path';

const args = process.argv.slice(2);
const opt = (k, d) => { const a = args.find((x) => x.startsWith(`--${k}=`)); return a ? Number(a.split('=')[1]) : d; };
const parts = Math.max(1, opt('parties', 4));
const max = Math.max(1, opt('max', cpus().length));
const all = args.includes('--tout');

if (!args.includes('--sans-build')) {
  const t = Date.now();
  process.stdout.write('Construction de l\'application… ');
  const b = spawnSync('npm', ['run', 'build'], { stdio: ['ignore', 'ignore', 'inherit'] });
  if (b.status !== 0) { console.log('échec'); process.exit(1); }
  console.log(`${Math.round((Date.now() - t) / 1000)} s`);
}

/** [nom, commande, arguments, variables] — les plus longues d'abord */
const jobs = [
  ...Array.from({ length: parts }, (_, i) => [`parcours ${i + 1}/${parts}`, 'node', ['tests/e2e/run.mjs'], { E2E_SHARD: `${i + 1}/${parts}` }]),
  // chaque scénario de combinaisons ouvre son propre navigateur : deux moitiés indépendantes
  ['combinaisons 1/2', 'node', ['tests/e2e/combinaisons.mjs'], { E2E_SHARD: '1/2' }],
  ['combinaisons 2/2', 'node', ['tests/e2e/combinaisons.mjs'], { E2E_SHARD: '2/2' }],
  ['unitaires', 'npx', ['vitest', 'run'], {}],
  ['sous-traitant', 'node', ['tests/e2e/sous-traitant.mjs'], {}],
  ['base supprimée', 'node', ['tests/e2e/base-supprimee.mjs'], {}],
  ...(all ? [
    ['parcours métier', 'node', ['tests/e2e/parcours.mjs'], {}],
    ['calculs', 'node', ['tests/e2e/calculs.mjs'], {}],
    ['affichage', 'node', ['tests/e2e/full-audit.mjs'], {}],
    ['téléphone', 'node', ['tests/e2e/mobile-audit.mjs', '--strict'], { E2E_SHARD: '1/2' }],
    ['ordinateur', 'node', ['tests/e2e/mobile-audit.mjs', '--strict'], { E2E_SHARD: '2/2' }],
    ['XSS', 'node', ['tests/e2e/xss.mjs'], {}],
  ] : []),
];

const logs = mkdtempSync(join(tmpdir(), 'fabevent-tests-'));
const start = Date.now();
const results = [];
/** dernière ligne de bilan d'une suite (« 190/190 scénarios réussis », « Tests 348 passed »…) */
const summary = (log) => {
  const lines = readFileSync(log, 'utf8').replace(/\x1b\[[0-9;]*m/g, '').split('\n').map((l) => l.trim()).filter(Boolean);
  const fails = lines.filter((l) => /^(✗|×|FAIL)\s/.test(l)).slice(0, 5);
  const tot = [...lines].reverse().find((l) => /réussi|passed|failed|vérifications|scénarios/i.test(l)) || lines[lines.length - 1] || '';
  return { tot, fails };
};

function run([name, cmd, a, env]) {
  return new Promise((done) => {
    const t = Date.now();
    const log = join(logs, name.replace(/[^\w-]+/g, '_') + '.log');
    const out = createWriteStream(log);
    const p = spawn(cmd, a, { env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
    p.stdout.pipe(out); p.stderr.pipe(out);
    p.on('close', (code) => {
      out.end(() => {
        const r = { name, ok: code === 0, s: Math.round((Date.now() - t) / 1000), log, ...summary(log) };
        results.push(r);
        console.log(`${r.ok ? '  ✓' : '  ✗'} ${name.padEnd(16)} ${String(r.s).padStart(4)} s  ${r.tot}`);
        for (const f of r.fails) console.log(`      ${f}`);
        done();
      });
    });
  });
}

console.log(`${jobs.length} suites, ${max} à la fois :`);
const queue = [...jobs];
await Promise.all(Array.from({ length: Math.min(max, queue.length) }, async () => { while (queue.length) await run(queue.shift()); }));
const bad = results.filter((r) => !r.ok);
console.log(`\n${results.length - bad.length}/${results.length} suites réussies en ${Math.round((Date.now() - start) / 1000)} s — journaux : ${logs}`);
process.exit(bad.length ? 1 : 0);
