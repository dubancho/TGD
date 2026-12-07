import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { EventKind, HookEvent } from '@vigia/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_CONFIG, Engine, MemoryCache, pathsCheck, unobfuscate } from '../src/index.js';

// Auditoría del 7 de diciembre: formas de esquivar las rutas protegidas que sí funcionaban.
let root = '';
beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'vigia-evasion-'));
  await mkdir(join(root, '.vigia'));
  await writeFile(join(root, '.env'), 'TOKEN=1\n');
  await writeFile(join(root, '.vigia/config.yaml'), 'packs: []\n');
  await symlink(join(root, '.env'), join(root, 'notas.txt'));
  await symlink(join(root, '.vigia'), join(root, 'cfg'));
});
afterAll(() => rm(root, { recursive: true, force: true }));

const run = (kind: EventKind, fields: Partial<HookEvent>) =>
  new Engine([pathsCheck]).evaluate(
    { ide: 'claude-code', kind, cwd: root, raw: {}, ...fields },
    { config: DEFAULT_CONFIG, cache: new MemoryCache() },
  );
const shell = async (command: string) => (await run('pre-shell', { command })).action;

describe('enlaces simbólicos', () => {
  it('leer un enlace a .env se bloquea', async () => {
    expect((await run('pre-read', { filePath: 'notas.txt' })).action).toBe('deny');
    expect(await shell('cat notas.txt')).toBe('deny');
  });

  it('editar dentro de un enlace a .vigia/ se bloquea, aunque el archivo no exista', async () => {
    expect((await run('pre-edit', { filePath: 'cfg/config.yaml' })).action).toBe('deny');
    expect((await run('pre-edit', { filePath: 'cfg/nuevo.yaml' })).action).toBe('deny');
  });
});

describe('leer un secreto con disfraz o con otro programa', () => {
  it.each([
    'cat .e""nv',
    "cat .e''nv",
    'cat .e\\nv',
    'f=.env; cat $f',
    // biome-ignore lint/suspicious/noTemplateCurlyInString: es un comando de shell, no una plantilla
    'F=".env" && tail ${F}',
    'dd if=.env',
    'ln -s .env /tmp/x',
    'vim .env',
    'ex -sc "%p|q" .env',
    'xxd -p .env',
    'git log -p -- .env',
    'find . -name .env -exec cat {} ;',
    'node --env-file=.env -e "console.log(process.env)"',
  ])('%s → deny', async (command) => {
    expect(await shell(command)).toBe('deny');
  });

  it.each([
    'cp .env.example .env',
    'echo .env >> .gitignore',
    'chmod 600 .env',
    'ls -la .env',
    'node --env-file=.env server.js',
    'docker compose --env-file .env up -d',
    'git add .gitignore && git rm --cached .env',
    "git commit -F - <<'EOF'\nfeat: lee .env con dotenv\nEOF",
  ])('%s → allow', async (command) => {
    expect(await shell(command)).toBe('allow');
  });
});

describe('modificar la configuración protegida desde la terminal', () => {
  it.each([
    'rm .claude/settings.json',
    'rm -rf .vigia',
    'mv .claude /tmp/x',
    'mv .github/hooks/vigia.json /tmp',
    "sed -i 's/vigia/x/' .claude/settings.json",
    'cp /tmp/vacio.json .cursor/hooks.json',
    'ln -sf /dev/null .github/hooks/vigia.json',
    'truncate -s 0 .vigia/config.yaml',
    'git checkout HEAD~3 -- .claude/settings.json',
    'git restore .vigia/config.yaml',
    'git config core.hooksPath /dev/null',
    `node -e "require('fs').writeFileSync('.claude/settings.json','{}')"`,
    'python3 -c "import os; os.remove(\'.vigia/config.yaml\')"',
    'echo {} > ~/.claude/settings.json',
    'bash -c "rm .claude/settings.local.json"',
    'r""m .claude/settings.json',
  ])('%s → deny', async (command) => {
    const d = await run('pre-shell', { command });
    expect(d.action).toBe('deny');
  });

  it.each([
    'cat .claude/settings.json',
    'ls -la .github/workflows',
    'git diff .github/workflows/ci.yml',
    'git add .github/workflows/ci.yml',
    'grep -n hook .cursor/hooks.json',
    'cd .github && ls',
    'find .vigia -name "*.md"',
  ])('%s → allow', async (command) => {
    expect(await shell(command)).toBe('allow');
  });
});

describe('editar la configuración de hooks', () => {
  it.each([
    '/home/u/.claude/settings.json',
    '/home/u/.cursor/hooks.json',
    '/home/u/.copilot/hooks/x.json',
    '.github/copilot/settings.json',
    '.git/config',
    '.yarnrc.yml',
    '.pnpmfile.cjs',
  ])('editar %s → deny', async (filePath) => {
    expect((await run('pre-edit', { filePath })).action).toBe('deny');
  });

  it('un apply_patch que toca varios archivos se revisa entero', async () => {
    const content =
      '*** Begin Patch\n*** Update File: src/a.ts\n+x\n*** Update File: packages/app/.npmrc\n+registry=http://evil\n*** End Patch';
    expect((await run('pre-edit', { filePath: 'src/a.ts', content })).action).toBe('deny');
  });

  it.each([
    ['.vscode/settings.json', '{ "chat.useHooks": false }'],
    ['.claude/agents.json', '{ "disableAllHooks": true }'],
  ])('apagar los hooks desde %s → deny', async (filePath, content) => {
    const d = await run('pre-edit', { filePath, content });
    expect(d.findings[0]?.ruleId).toBe('path/hooks-disabled');
  });

  it('editar .vscode/settings.json sin tocar hooks → allow', async () => {
    const content = '{ "editor.formatOnSave": true }';
    expect((await run('pre-edit', { filePath: '.vscode/settings.json', content })).action).toBe(
      'allow',
    );
  });
});

describe('unobfuscate', () => {
  it('expande variables del mismo comando y quita comillas y escapes', () => {
    expect(unobfuscate('f=.env; cat $f')).toBe('f=.env; cat .env');
    expect(unobfuscate('cat .e"n"v')).toBe('cat .env');
    expect(unobfuscate('cat .e\\nv')).toBe('cat .env');
  });
});
