import { execFile } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';

/**
 * Formats JSON the way `pnpm lint` (Biome) expects it, so a results file can be committed as
 * is: `JSON.stringify` puts every array item on its own line and Biome rejects that. Biome comes
 * from the workspace root. If it can't run, it returns `JSON.stringify` output and says so.
 */
export async function formatJson(value: unknown): Promise<string> {
  const raw = `${JSON.stringify(value, null, 2)}\n`;
  try {
    const biome = createRequire(import.meta.url).resolve('@biomejs/biome/bin/biome');
    return await new Promise((resolve, reject) => {
      const child = execFile(
        process.execPath,
        [biome, 'format', '--stdin-file-path=results.json'],
        { maxBuffer: 64 * 1024 * 1024 },
        (error, stdout) => (error ? reject(error) : resolve(stdout)),
      );
      child.stdin?.end(raw);
    });
  } catch (error) {
    console.warn(
      `Couldn't format the JSON with Biome (${(error as Error).message}); run pnpm format before committing.`,
    );
    return raw;
  }
}

/** Saves `<name>.md` and `<name>.json` in `dir`, the JSON already formatted for the lint. */
export async function saveResults(
  dir: string,
  name: string,
  markdown: string,
  report: unknown,
): Promise<void> {
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, `${name}.md`), markdown);
  await writeFile(join(dir, `${name}.json`), await formatJson(report));
}
