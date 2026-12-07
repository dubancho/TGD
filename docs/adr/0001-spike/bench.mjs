// Mide p50/p95 por archivo: frío = un proceso por archivo (como `vigia hook`); caliente = parser ya cargado.
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const dir = process.argv[2];
const ROUNDS = Number(process.argv[3] ?? 5);
const files = readdirSync(dir).sort().map((f) => join(dir, f));

const pct = (xs, p) => {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)];
};
const fmt = (xs) => `p50 ${pct(xs, 50).toFixed(1)} ms · p95 ${pct(xs, 95).toFixed(1)} ms · máx ${Math.max(...xs).toFixed(1)} ms`;
const time = (fn) => {
  const t = process.hrtime.bigint();
  fn();
  return Number(process.hrtime.bigint() - t) / 1e6;
};

const results = {};
const cold = (label, argv) => {
  const xs = [];
  for (let r = 0; r < ROUNDS; r++)
    for (const f of files)
      xs.push(time(() => {
        const p = spawnSync(argv[0], [...argv.slice(1), f], { encoding: 'utf8' });
        if (p.status !== 0) throw new Error(`${label} falló en ${f}: ${p.stderr}`);
      }));
  results[label] = xs;
  console.log(`${label.padEnd(28)} ${fmt(xs)}  (n=${xs.length})`);
};

const baseline = [];
for (let r = 0; r < ROUNDS * 4; r++) baseline.push(time(() => spawnSync('node', ['-e', ''])));
console.log(`${'node vacío (referencia)'.padEnd(28)} ${fmt(baseline)}`);

if (process.argv.includes('--ast')) {
  cold('frío · typescript@5', ['node', 'rule-ts.mjs']);
  cold('frío · oxc-parser', ['node', 'rule-oxc.mjs']);
  for (const [label, mod] of [['caliente · typescript@5', './rule-ts.mjs'], ['caliente · oxc-parser', './rule-oxc.mjs']]) {
    const { scan } = await import(mod);
    const codes = files.map((f) => [f, readFileSync(f, 'utf8')]);
    for (const [f, c] of codes) scan(c, f); // calentamiento
    const xs = [];
    for (let r = 0; r < ROUNDS * 2; r++) for (const [f, c] of codes) xs.push(time(() => scan(c, f)));
    console.log(`${label.padEnd(28)} ${fmt(xs)}  (n=${xs.length})`);
  }
  // Tiempo de carga del módulo en un proceso nuevo.
  for (const [label, mod] of [['carga · typescript@5', 'typescript'], ['carga · oxc-parser', 'oxc-parser']]) {
    const xs = [];
    for (let r = 0; r < ROUNDS * 2; r++)
      xs.push(time(() => spawnSync('node', ['-e', `require(${JSON.stringify(mod)})`])));
    console.log(`${label.padEnd(28)} ${fmt(xs)} (incluye arranque de node)`);
  }
}

if (process.argv.includes('--py')) {
  cold('frío · tree-sitter python', ['node', 'rule-py-ts.mjs']);
  const { scan } = await import('./rule-py-ts.mjs');
  const codes = files.map((f) => readFileSync(f, 'utf8'));
  for (const c of codes) scan(c);
  const xs = [];
  for (let r = 0; r < ROUNDS * 2; r++) for (const c of codes) xs.push(time(() => scan(c)));
  console.log(`${'caliente · tree-sitter py'.padEnd(28)} ${fmt(xs)}  (n=${xs.length})`);
}

const og = process.argv.find((a) => a.startsWith('--opengrep='))?.slice(11);
if (og) {
  const rule = join(process.cwd(), 'sql-concat.yaml');
  const base = [og, 'scan', '--config', rule, '--json', '--quiet', '--disable-version-check'];
  cold('frío · opengrep', base);
  const batch = [];
  for (let r = 0; r < ROUNDS; r++)
    batch.push(time(() => spawnSync(og, [...base, ...files], { encoding: 'utf8' })) / files.length);
  console.log(`${'lote 20 arch. · opengrep'.padEnd(28)} ${fmt(batch)} (por archivo)`);
}

console.log('\nTamaños:', files.map((f) => `${f.split('/').pop()}=${(statSync(f).size / 1024).toFixed(1)}K`).join(' '));
