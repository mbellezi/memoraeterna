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
 *
 * With `roots`, it reads many sources at once: `source` is a SQL expression of a uuid array, the
 * CTE is `<name>(root, id, depth)` and `root` names the source of the array each row belongs to
 * (an id that names no source gives no row).
 */
export function sourceTreeCte(
  source: string,
  depth: string,
  name = "tree",
  options: { roots?: boolean } = {}
): string {
  if (options.roots)
    return `${name}(root, id, depth) as (
    select s.id, s.id, 0 from source_items s where s.id = any(${source}::uuid[])
    union all
    select t.root, c.id, t.depth + 1 from ${name} t join source_items c on c.parent_source_item_id = t.id
     where t.depth < ${depth}::int)`;
  return `${name}(id, depth) as (
    select ${source}::uuid, 0
    union all
    select c.id, t.depth + 1 from ${name} t join source_items c on c.parent_source_item_id = t.id
     where t.depth < ${depth}::int)`;
}

/**
 * The document of alias `document` is the current text of its source, as the person reads and
 * counts it: an edit leaves the old document in place, marked superseded by the new one, and its
 * passages stop counting. A replaced text whose update has not finished yet
 * (`supersessionPendingFor`, MNOTES) still answers Ask and search, but is not counted here.
 */
export function currentDocumentSql(document: string): string {
  if (!/^[a-z_][a-z0-9_]*$/u.test(document)) throw new Error(`Unsafe SQL alias "${document}".`);
  return `not (${document}.metadata ?| array['supersededByDocumentId', 'supersessionPendingFor'])`;
}
