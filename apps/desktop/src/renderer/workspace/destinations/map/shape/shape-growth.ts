import { topicReadLimits, type TopicShapeNode } from "@app/domain";
import type { Translator } from "@app/i18n";

import type { TopicHistorySeries } from "../../../../../shared/ipc-topics-history";

/**
 * The growth of Map › Árvore (F5 D20, F6 D9): the new items of a topic over the last days.
 * `topics.history` answers per topic with the new items it holds directly now (an item that arrived
 * in the library in the window, counted under its current primary placement whatever placed it:
 * `topicNewItemsSql` and `topicWindowStartSql` in @app/db, D20's 2026-11-20 definition), at most 200
 * topics a request and 90 days; a parent's growth is the sum over its subtree, computed here. One
 * read of 90 days gives both the 7-day "+N" (its last 7 days) and the readout's 90-day sparkline.
 * Days are the person's local days, oldest first.
 */

/** The window of the "+N", the fill's share and the "7 dias" column. */
export const growthDays = 7;
/** The window the history is read over: the sparkline's. */
export const historyDays = topicReadLimits.historyDaysMax;

/** The topic ids to ask for, in requests of at most `historyTopicsMax`. */
export function growthRequests(nodes: readonly TopicShapeNode[]): string[][] {
  const ids = [...new Set(nodes.map((node) => node.id))];
  const requests: string[][] = [];
  for (let at = 0; at < ids.length; at += topicReadLimits.historyTopicsMax)
    requests.push(ids.slice(at, at + topicReadLimits.historyTopicsMax));
  return requests;
}

/** Each topic's own arrivals per day (oldest first), as the history answered them. */
export function ownDaily(series: readonly TopicHistorySeries[]): Map<string, number[]> {
  const daily = new Map<string, number[]>();
  for (const entry of series)
    daily.set(
      entry.topicId,
      entry.daily.map((day) => day.arrivals)
    );
  return daily;
}

/** The sum of a series' last `days` entries. */
export const lastDays = (values: readonly number[], days = growthDays): number =>
  values.slice(-days).reduce((sum, value) => sum + value, 0);

/** Each topic's own arrivals over the last 7 days. */
export function ownGrowth(daily: ReadonlyMap<string, readonly number[]>): Map<string, number> {
  const own = new Map<string, number>();
  for (const [topicId, values] of daily) own.set(topicId, lastDays(values));
  return own;
}

function childrenOf(nodes: readonly TopicShapeNode[]): Map<string, string[]> {
  const below = new Map<string, string[]>();
  for (const node of nodes) {
    if (node.parentId === null) continue;
    const list = below.get(node.parentId);
    if (list) list.push(node.id);
    else below.set(node.parentId, [node.id]);
  }
  return below;
}

/**
 * New items in each topic and everything under it. A topic whose series was not read counts as no
 * arrivals of its own; its descendants still add up under it.
 */
export function subtreeGrowth(
  nodes: readonly TopicShapeNode[],
  series: readonly TopicHistorySeries[]
): Map<string, number> {
  return subtreeSums(nodes, ownGrowth(ownDaily(series)));
}

/** A per-topic number summed over each subtree (a topic listed below itself is counted once). */
export function subtreeSums(
  nodes: readonly TopicShapeNode[],
  own: ReadonlyMap<string, number>
): Map<string, number> {
  const below = childrenOf(nodes);
  const total = new Map<string, number>();
  const visiting = new Set<string>();
  const sum = (id: string): number => {
    const known = total.get(id);
    if (known !== undefined) return known;
    if (visiting.has(id)) return 0;
    visiting.add(id);
    let value = own.get(id) ?? 0;
    for (const child of below.get(id) ?? []) value += sum(child);
    visiting.delete(id);
    total.set(id, value);
    return value;
  };
  for (const node of nodes) sum(node.id);
  return total;
}

/** A topic's daily arrivals over its whole subtree (oldest first), for the sparkline. */
export function subtreeDaily(
  nodes: readonly TopicShapeNode[],
  daily: ReadonlyMap<string, readonly number[]>,
  topicId: string
): number[] {
  const below = childrenOf(nodes);
  const length = Math.max(0, ...[...daily.values()].map((values) => values.length));
  const out = Array.from({ length }, () => 0);
  const seen = new Set<string>();
  const add = (id: string) => {
    if (seen.has(id)) return;
    seen.add(id);
    const values = daily.get(id) ?? [];
    const offset = length - values.length;
    values.forEach((value, index) => {
      out[offset + index] = (out[offset + index] ?? 0) + value;
    });
    for (const child of below.get(id) ?? []) add(child);
  };
  add(topicId);
  return out;
}

/**
 * The notes a topic held at the end of each day over the window: today's count less the arrivals
 * after each day (an item that left the topic in the window is not in the read, so this is the
 * count of what is there now, as it grew). Oldest first; the first entry is "90 days ago".
 */
export function cumulativeNotes(notesNow: number, daily: readonly number[]): number[] {
  const out: number[] = [];
  let after = daily.reduce((sum, value) => sum + value, 0);
  out.push(Math.max(0, notesNow - after));
  for (const value of daily) {
    after -= value;
    out.push(Math.max(0, notesNow - after));
  }
  return out;
}

/** "+8" for growth, "0" for none, "—" when the history was not read. */
export function growthText(t: Translator, growth: number | undefined): string {
  if (growth === undefined) return "—";
  const shown = new Intl.NumberFormat(t.locale).format(growth);
  return growth > 0 ? `+${shown}` : shown;
}
