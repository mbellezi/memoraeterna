/**
 * Whether a count takes the singular message of a `One`/`Other` pair in `locale`. The locale's
 * CLDR rule decides, with one exception: CLDR puts 0 in Portuguese's "one" (pt: i = 0..1), but
 * Brazilian Portuguese says "0 notas", so a zero is plural there. French keeps "0 note".
 */
export function isSingular(locale: string, count: number): boolean {
  if (count === 0 && /^pt\b/iu.test(locale)) return false;
  return new Intl.PluralRules(locale).select(count) === "one";
}
