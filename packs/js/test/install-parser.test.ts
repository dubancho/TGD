import { describe, expect, it } from 'vitest';
import { npmInstallParser } from '../src/index.js';

const names = (cmd: string) =>
  npmInstallParser.parse(cmd)?.map((r) => (r.version ? `${r.name}@${r.version}` : r.name)) ?? null;

describe('npmInstallParser', () => {
  it.each([
    // npm
    ['npm install lodash', ['lodash']],
    ['npm i lodash@4.17.20', ['lodash@4.17.20']],
    ['npm i -D typescript @types/node@^22', ['typescript', '@types/node@^22']],
    ['npm install --save-exact react@19.1.0 react-dom', ['react@19.1.0', 'react-dom']],
    ['npm i --registry https://r.example.com left-pad', ['left-pad']],
    ['npm i -w packages/api zod', ['zod']],
    ['npm add express', ['express']],
    ['npm i -g @angular/cli@latest', ['@angular/cli@latest']],
    ['npm ci', []],
    ['npm install', []],
    // pnpm
    ['pnpm add axios', ['axios']],
    ['pnpm add -D vitest --filter @vigia/core', ['vitest']],
    ['pnpm --filter web add next@15', ['next@15']],
    ['pnpm install', []],
    ['pnpm dlx create-vite my-app --template react', ['create-vite']],
    ['pnpx degit user/repo', ['degit']],
    // yarn
    ['yarn add chalk@^5', ['chalk@^5']],
    ['yarn add --dev eslint prettier', ['eslint', 'prettier']],
    ['yarn', []],
    ['yarn dlx -p cowsay -p left-pad cowsay hola', ['cowsay', 'left-pad']],
    // bun
    ['bun add hono', ['hono']],
    ['bun add -d @biomejs/biome', ['@biomejs/biome']],
    ['bunx prisma init', ['prisma']],
    ['bun x tsx script.ts', ['tsx']],
    // npx y npm exec
    ['npx create-react-app mi-app', ['create-react-app']],
    ['npx -y shadcn@latest init', ['shadcn@latest']],
    ['npx --package=@nestjs/cli nest new api', ['@nestjs/cli']],
    ['npx -p typescript tsc --init', ['typescript']],
    ['npm exec -- vite build', ['vite']],
    ['npm x cowsay', ['cowsay']],
  ])('%s', (cmd, expected) => {
    expect(names(cmd)).toEqual(expected);
  });

  it('marca el ecosistema npm', () => {
    expect(npmInstallParser.parse('npm i lodash')).toEqual([{ ecosystem: 'npm', name: 'lodash' }]);
  });

  it('resuelve alias npm:', () => {
    expect(names('npm i my-lodash@npm:lodash@4.17.21')).toEqual(['lodash@4.17.21']);
  });

  it('normaliza el nombre a minúsculas', () => {
    expect(names('npm i Express')).toEqual(['express']);
  });

  it('ignora rutas, URLs, tarballs y repos git', () => {
    expect(
      names(
        'npm i ./local ../otro file:../x https://x.com/a.tgz git+https://github.com/a/b user/repo github:a/b pkg.tgz',
      ),
    ).toEqual([]);
  });

  it('encuentra instalaciones dentro de comandos encadenados', () => {
    expect(names('cd app && npm i zod; pnpm add -D tsx || echo fallo')).toEqual(['zod', 'tsx']);
    expect(names('npm ci && npm run build')).toEqual([]);
  });

  it('ignora prefijos sudo, env y variables', () => {
    expect(names('sudo npm i -g pm2')).toEqual(['pm2']);
    expect(names('NODE_ENV=production npm install dotenv')).toEqual(['dotenv']);
    expect(names('env CI=1 pnpm add ms')).toEqual(['ms']);
  });

  it('respeta comillas al separar', () => {
    expect(names('echo "a && b" && npm i "lodash@^4"')).toEqual(['lodash@^4']);
  });

  it('acepta binarios con ruta', () => {
    expect(names('/usr/local/bin/npm i debug')).toEqual(['debug']);
  });

  it.each([
    'npm run build',
    'npm test',
    'npm uninstall lodash',
    'pnpm remove axios',
    'yarn run dev',
    'bun run index.ts',
    'git commit -m "npm i lodash"',
    'ls -la',
    'echo npm install lodash',
  ])('devuelve null si no instala nada: %s', (cmd) => {
    expect(npmInstallParser.parse(cmd)).toBeNull();
  });
});
