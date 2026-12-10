/** Default for `rules.maxAgeDays`: after this many days the rules shipped with Vigía count as old. */
export const DEFAULT_MAX_AGE_DAYS = 30;

const DAY_MS = 24 * 3600 * 1000;

/**
 * Warning when the newest rules pack in use (or `vigia.rulesDate` of the build, without a pack)
 * are older than `maxAgeDays`. Without a date (running from the repo) or with `maxAgeDays: 0`,
 * nothing. It never blocks: it only tells a person to update.
 */
export function rulesAgeWarning(
  rulesDate: string | undefined,
  maxAgeDays: unknown,
  now: number = Date.now(),
): string | undefined {
  const limit =
    typeof maxAgeDays === 'number' && Number.isFinite(maxAgeDays) && maxAgeDays >= 0
      ? maxAgeDays
      : DEFAULT_MAX_AGE_DAYS;
  if (!rulesDate || limit === 0) return undefined;
  const since = Date.parse(rulesDate);
  if (Number.isNaN(since)) return undefined;
  const days = Math.floor((now - since) / DAY_MS);
  if (days <= limit) return undefined;
  return `Vigía: the rules are ${days} days old (from ${rulesDate}). Run \`npx vigia update\` to get the latest ones.`;
}
