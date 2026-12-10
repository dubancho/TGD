import { fileURLToPath } from 'node:url';

/**
 * The rules pack shipped with this build of Vigía. Published on its own as `@vigia-tgd/rules`, so
 * `vigia update` can bring newer rules without a new engine. In the bundled CLI the file sits next
 * to `dist/`, as it does here.
 */
export const BUNDLED_RULES_PATH = fileURLToPath(new URL('../rules.json', import.meta.url));

/** npm package that `vigia update` downloads. */
export const RULES_PACKAGE = '@vigia-tgd/rules';
