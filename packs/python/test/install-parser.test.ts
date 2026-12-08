import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { detectPython, normalizeName, pack, pipInstallParser } from '../src/index.js';

const names = (cmd: string) =>
  pipInstallParser.parse(cmd)?.map((r) => (r.version ? `${r.name}@${r.version}` : r.name)) ?? null;

describe('pipInstallParser', () => {
  it.each([
    // pip
    ['pip install requests', ['requests']],
    ['pip3 install requests==2.31.0', ['requests@2.31.0']],
    ['pip install requests-super-pro-xyz', ['requests-super-pro-xyz']],
    ['python -m pip install "django>=4.2"', ['django@>=4.2']],
    ['python3 -m pip install -U pip setuptools', ['pip', 'setuptools']],
    ["pip install 'fastapi[all]==0.110.0'", ['fastapi@0.110.0']],
    ['pip install "numpy<2"', ['numpy@<2']],
    ['pip install Flask_SQLAlchemy', ['flask-sqlalchemy']],
    ['pip install --index-url https://pypi.example.com/simple pkg-a', ['pkg-a']],
    ['pip -q install --no-cache-dir rich', ['rich']],
    ['sudo pip3.12 install httpie', ['httpie']],
    ['pip install -r requirements.txt', []],
    ['pip install -e .', []],
    ['pip install git+https://github.com/psf/requests.git', []],
    ['pip install ./dist/pkg-1.0-py3-none-any.whl', []],
    ['pip install -r requirements.txt pytest', ['pytest']],
    // uv
    ['uv add httpx', ['httpx']],
    ['uv add --dev pytest ruff', ['pytest', 'ruff']],
    ['uv add --group lint "black>=24"', ['black@>=24']],
    ['uv pip install numpy==1.26.4', ['numpy@1.26.4']],
    ['uv tool install ruff', ['ruff']],
    ['uvx ruff@0.5.0 check .', ['ruff@0.5.0']],
    ['uvx --from httpie http GET example.com', ['httpie']],
    ['uv sync', []],
    // poetry
    ['poetry add pendulum@^2.0.5', ['pendulum@^2.0.5']],
    ['poetry add "requests>=2.0"', ['requests@>=2.0']],
    ['poetry add --group dev black', ['black']],
    ['poetry install', []],
    // pipx
    ['pipx install black', ['black']],
    ['pipx run cowsay -t hola', ['cowsay']],
    // encadenados
    ['pip install requests && pip install flask', ['requests', 'flask']],
    ['cd api && uv add sqlalchemy', ['sqlalchemy']],
  ])('%s', (cmd, expected) => {
    expect(names(cmd)).toEqual(expected);
  });

  it.each([
    'pip list',
    'pip show requests',
    'pip freeze > requirements.txt',
    'python main.py',
    'python -m pytest',
    'uv run pytest',
    'poetry run python app.py',
    'npm install lodash',
  ])("%s isn't an install", (cmd) => {
    expect(pipInstallParser.parse(cmd)).toBeNull();
  });

  it('tags the pypi ecosystem', () => {
    expect(pipInstallParser.parse('pip install requests')).toEqual([
      { ecosystem: 'pypi', name: 'requests' },
    ]);
  });

  it('normalizes names per PEP 503', () => {
    expect(normalizeName('Django_REST.framework')).toBe('django-rest-framework');
  });
});

describe('detectPython', () => {
  const withFiles = async (files: string[]) => {
    const dir = await mkdtemp(join(tmpdir(), 'vigia-py-'));
    for (const f of files) await writeFile(join(dir, f), '');
    try {
      return await detectPython(dir);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  };

  it.each([['pyproject.toml'], ['setup.py'], ['requirements.txt'], ['requirements-dev.txt']])(
    'detecta %s',
    async (file) => {
      expect(await withFiles([file])).toBe(true);
    },
  );

  it("doesn't detect a JS project", async () => {
    expect(await withFiles(['package.json', 'index.js'])).toBe(false);
  });

  it("a folder that doesn't exist isn't Python", async () => {
    expect(await detectPython('/no/existe/vigia')).toBe(false);
  });

  it('the pack uses the detector and the parser', () => {
    expect(pack.detect).toBe(detectPython);
    expect(pack.installParsers).toContain(pipInstallParser);
  });
});
