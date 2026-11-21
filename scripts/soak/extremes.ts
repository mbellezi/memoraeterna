/**
 * The largest and smallest of a list, folded and never spread (F6 T195, FU-25). `Math.max(...values)`
 * passes every value as an argument, and the engine refuses more of them than its stack holds (about
 * 120,000 in Node): a 7-day run's samples or audit rows pass that limit, and the report then throws
 * `RangeError` instead of printing (the `Math.max(...payloads)` fault of `04ed4c61`). A report takes
 * the extreme of any list the run's length sets through these.
 */

/** The largest of `values` and `floor`; `floor` alone for an empty list. */
export function maxOf(values: readonly number[], floor = Number.NEGATIVE_INFINITY): number {
  let largest = floor;
  for (const value of values) if (value > largest) largest = value;
  return largest;
}

/** The smallest of `values` and `ceiling`; `ceiling` alone for an empty list. */
export function minOf(values: readonly number[], ceiling = Number.POSITIVE_INFINITY): number {
  let smallest = ceiling;
  for (const value of values) if (value < smallest) smallest = value;
  return smallest;
}
