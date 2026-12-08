import type { Check, Finding } from '@vigia/contracts';

/** Scripts npm, pnpm and yarn run on their own at install, without anyone calling them. */
const LIFECYCLE = /"(preinstall|install|postinstall)"\s*:\s*"((?:[^"\\]|\\.)*)"/g;
/** Downloads, decodes or runs inline code: the pattern of npm worms. */
const DANGEROUS =
  /\b(?:curl|wget|base64|eval|bash|sh|powershell|iex)\b|https?:\/\/|node\s+-e|\|\s*\w/i;

/**
 * Install scripts in the project's `package.json`: they run on every team member's machine
 * and in CI on install. If they download or run hidden code, they're blocked; otherwise
 * there's a warning so the user reviews them.
 */
export const manifestCheck: Check = {
  id: 'manifest',
  appliesTo: ['pre-edit'],
  fileExtensions: ['package.json'],
  async run(event) {
    const findings: Finding[] = [];
    for (const m of (event.content ?? '').matchAll(LIFECYCLE)) {
      const [, name = '', script = ''] = m;
      const dangerous = DANGEROUS.test(script);
      findings.push({
        ruleId: 'js/lifecycle-script',
        severity: dangerous ? 'high' : 'medium',
        cwe: 'CWE-506',
        ...(event.filePath ? { location: { file: event.filePath, line: 1 } } : {}),
        message: dangerous
          ? `The "${name}" script in package.json downloads or runs code on install: "${script}".`
          : `The "${name}" script in package.json runs on its own when dependencies are installed: "${script}".`,
        fix: dangerous
          ? 'Don\'t add install scripts that download or run code. Use a named script (e.g. "setup") the user runs by hand.'
          : 'Confirm with the user that this install script is needed.',
      });
    }
    return findings;
  },
};
