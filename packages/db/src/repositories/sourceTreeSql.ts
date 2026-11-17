/**
 * A source read as the tree of its parts (design record 6.2): a book, or a paper split into
 * divisions, keeps its text, passages and notes in its parts, so what the person reads as "the
 * source" is the source and every part below it. The Library's rows read the same tree.
 */

/** How deep parts nest under a source (a part of a part…), the bound the Library's rows use. */
export const sourcePartDepthLimit = 6;

/**
 * The recursive CTE `<name>(id, depth)`: the source `source` (a SQL expression of a uuid) and its
 * parts down to `depth` levels (a SQL expression of an int; 0 reads the source alone). Write it
 * after `with recursive`.
 */
export function sourceTreeCte(source: string, depth: string, name = "tree"): string {
  return `${name}(id, depth) as (
    select ${source}::uuid, 0
    union all
    select c.id, t.depth + 1 from ${name} t join source_items c on c.parent_source_item_id = t.id
     where t.depth < ${depth}::int)`;
}
