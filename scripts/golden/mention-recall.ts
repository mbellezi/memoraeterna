/**
 * Mention recall, precision, entity counts and relation recall between two golden-small databases (spec 4.3,
 * `docs/kpi-f6.md` "Mention recall and precision" and "Mention matching"; T182). Pure: it reads lists of entities and
 * relations that `scripts/bench/ingestion-ab-export.ts` exports from a scratch database, never a database itself.
 *
 * THE MATCHING RULE (`mention-match-v1`, written here and in the test before the first arm):
 *
 * 1. A source's mentions are its distinct resolved entities (an entity with at least one `entity_mentions` row in the
 *    source): the resolved identity, so a surface form folded into an existing entity is one mention.
 * 2. A mention carries a type and a set of normalized names: its canonical name, its stored normalized name and every
 *    alias of the resolved entity. Aliases fold through the identity: an alias of an entity is a name of that entity.
 * 3. A normalized name is the text in Unicode NFKD with combining marks removed, lower-cased, every run of characters
 *    that is not a letter or a digit replaced by one space, and trimmed. The type is trimmed and lower-cased.
 * 4. Two mentions match when their types are equal and their name sets share at least one normalized name. Names that
 *    normalize to nothing never match.
 * 5. Matches are one to one: the number of matched mentions of a source is the size of a maximum bipartite matching
 *    between the reference mentions and the candidate mentions (Kuhn's algorithm over mentions in a fixed order), so a
 *    candidate mention that two reference mentions would claim counts once.
 * 6. rec(X|A) = matched / |mentions(A)| and prec(X|A) = matched / |mentions(X)|, pooled over sources (sum of matched
 *    over sum of sizes); per-source values are reported with their own counts. An empty denominator is `null`, never 0
 *    and never 1.
 * 7. A relation matches a reference relation when the normalized predicates are equal and the subjects match and the
 *    objects match by rules 2 to 4 (direction matters); relation recall is pooled and matched like mentions.
 *
 * The same functions give the floor pre-estimate between two replayed databases (`rec(later|earlier)`), and a
 * cassette-only figure (no identity folding: normalized name and type of each extracted entity, pooled) that is
 * reported and never used.
 */

/** The version of the matching rule above; a report names it. */
export const mentionMatchRuleVersion = "mention-match-v1";

/** A resolved entity as the export holds it. */
export interface EntityIdentity {
  id: string;
  type: string;
  canonicalName: string;
  normalizedName?: string | null;
  aliases: readonly string[];
}

/** A relation of one source between two entities of the export. */
export interface RelationEdge {
  subjectEntityId: string;
  predicate: string;
  objectEntityId: string;
}

/** What one database holds of one source: its entities (by id) and relations. */
export interface SourceEntities {
  /** The source's mentions (rule 1): only entities with an `entity_mentions` row in it. */
  entities: readonly EntityIdentity[];
  relations: readonly RelationEdge[];
  /**
   * Every entity of the database by id, to resolve the endpoints of the source's relations (rule 7): an endpoint need
   * not be a mention of this source, and resolving it never widens the mention set. Falls back to `entities`.
   */
  endpoints?: ReadonlyMap<string, EntityIdentity> | undefined;
}

export function normalizeMentionName(text: string): string {
  return text
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

export const normalizeMentionType = (type: string): string => type.trim().toLowerCase();

/** The sorted, distinct, non-empty normalized names of an entity: its canonical name, normalized name and aliases. */
export function mentionNames(entity: EntityIdentity): string[] {
  const names = new Set<string>();
  for (const raw of [entity.canonicalName, entity.normalizedName ?? "", ...entity.aliases]) {
    const name = normalizeMentionName(raw);
    if (name !== "") names.add(name);
  }
  return [...names].sort();
}

export interface Mention {
  id: string;
  type: string;
  names: ReadonlySet<string>;
}

function toMention(entity: EntityIdentity): Mention {
  return {
    id: entity.id,
    type: normalizeMentionType(entity.type),
    names: new Set(mentionNames(entity))
  };
}

/** Rule 4. */
export function mentionsMatch(
  left: EntityIdentity | Mention,
  right: EntityIdentity | Mention
): boolean {
  const a = "names" in left ? left : toMention(left);
  const b = "names" in right ? right : toMention(right);
  if (a.type !== b.type || a.names.size === 0 || b.names.size === 0) return false;
  const [small, large] = a.names.size <= b.names.size ? [a.names, b.names] : [b.names, a.names];
  for (const name of small) if (large.has(name)) return true;
  return false;
}

/** The size of a maximum bipartite matching; `adjacency[i]` lists the right-hand nodes left node `i` may take. */
export function maximumMatching(
  adjacency: readonly (readonly number[])[],
  rightSize: number
): number {
  const owner: number[] = Array.from({ length: rightSize }, () => -1);
  const augment = (node: number, seen: boolean[]): boolean => {
    for (const next of adjacency[node] ?? []) {
      if (seen[next]) continue;
      seen[next] = true;
      if (owner[next] === -1 || augment(owner[next]!, seen)) {
        owner[next] = node;
        return true;
      }
    }
    return false;
  };
  let matched = 0;
  for (let node = 0; node < adjacency.length; node += 1)
    if (
      augment(
        node,
        Array.from({ length: rightSize }, () => false)
      )
    )
      matched += 1;
  return matched;
}

export interface Overlap {
  /** Size of the reference side (A1's mentions or relations). */
  reference: number;
  /** Size of the candidate side. */
  candidate: number;
  matched: number;
  recall: number | null;
  precision: number | null;
}

const ratio = (numerator: number, denominator: number): number | null =>
  denominator > 0 ? numerator / denominator : null;

function overlap(reference: number, candidate: number, matched: number): Overlap {
  return {
    reference,
    candidate,
    matched,
    recall: ratio(matched, reference),
    precision: ratio(matched, candidate)
  };
}

const stableById = <T extends { id: string }>(items: readonly T[]): T[] =>
  [...items].sort((left, right) => (left.id < right.id ? -1 : left.id > right.id ? 1 : 0));

/** Rules 1 to 6 for one source: the entity lists are the source's distinct entities. */
export function scoreEntities(
  reference: readonly EntityIdentity[],
  candidate: readonly EntityIdentity[]
): Overlap {
  const left = stableById(dedupeEntities(reference)).map(toMention);
  const right = stableById(dedupeEntities(candidate)).map(toMention);
  const adjacency = left.map((mention) =>
    right.flatMap((other, index) => (mentionsMatch(mention, other) ? [index] : []))
  );
  return overlap(left.length, right.length, maximumMatching(adjacency, right.length));
}

function dedupeEntities(entities: readonly EntityIdentity[]): EntityIdentity[] {
  const byId = new Map<string, EntityIdentity>();
  for (const entity of entities) if (!byId.has(entity.id)) byId.set(entity.id, entity);
  return [...byId.values()];
}

const normalizePredicate = (predicate: string): string => normalizeMentionName(predicate);

/** Rule 7 for one source. A relation whose endpoint is not among the source's entities cannot match and still counts. */
export function scoreRelationsOfSource(
  reference: SourceEntities,
  candidate: SourceEntities
): Overlap {
  const index = (source: SourceEntities) =>
    new Map(
      [...(source.endpoints?.values() ?? source.entities)].map(
        (entity) => [entity.id, toMention(entity)] as const
      )
    );
  const referenceEntities = index(reference);
  const candidateEntities = index(candidate);
  const sortRelations = (relations: readonly RelationEdge[]) =>
    [...relations].sort((a, b) =>
      `${a.subjectEntityId}|${a.predicate}|${a.objectEntityId}` <
      `${b.subjectEntityId}|${b.predicate}|${b.objectEntityId}`
        ? -1
        : 1
    );
  const left = sortRelations(reference.relations);
  const right = sortRelations(candidate.relations);
  const adjacency = left.map((relation) => {
    const subject = referenceEntities.get(relation.subjectEntityId);
    const object = referenceEntities.get(relation.objectEntityId);
    if (!subject || !object) return [];
    const predicate = normalizePredicate(relation.predicate);
    return right.flatMap((other, position) => {
      if (normalizePredicate(other.predicate) !== predicate) return [];
      const otherSubject = candidateEntities.get(other.subjectEntityId);
      const otherObject = candidateEntities.get(other.objectEntityId);
      return otherSubject &&
        otherObject &&
        mentionsMatch(subject, otherSubject) &&
        mentionsMatch(object, otherObject)
        ? [position]
        : [];
    });
  });
  return overlap(left.length, right.length, maximumMatching(adjacency, right.length));
}

export interface SourceScore {
  source: string;
  mentions: Overlap;
  relations: Overlap;
}

export interface PooledScore {
  mentions: Overlap;
  relations: Overlap;
  /** Per source, in the order given. */
  perSource: SourceScore[];
  /** Sources with no reference mention (their recall is null and they add nothing to the reference total). */
  sourcesWithoutReference: string[];
  rule: string;
}

const emptySource: SourceEntities = { entities: [], relations: [] };

const pool = (overlaps: readonly Overlap[]): Overlap =>
  overlap(
    overlaps.reduce((sum, item) => sum + item.reference, 0),
    overlaps.reduce((sum, item) => sum + item.candidate, 0),
    overlaps.reduce((sum, item) => sum + item.matched, 0)
  );

/**
 * rec(X|A1) and prec(X|A1), pooled over the given sources (by the stable path of each source), with the per-source
 * values and relation recall the same way. A source one database does not list counts as holding no entities there.
 */
export function scoreAgainstReference(
  reference: ReadonlyMap<string, SourceEntities>,
  candidate: ReadonlyMap<string, SourceEntities>,
  sources: readonly string[]
): PooledScore {
  const perSource: SourceScore[] = sources.map((source) => {
    const a = reference.get(source) ?? emptySource;
    const b = candidate.get(source) ?? emptySource;
    return {
      source,
      mentions: scoreEntities(a.entities, b.entities),
      relations: scoreRelationsOfSource(a, b)
    };
  });
  return {
    mentions: pool(perSource.map((item) => item.mentions)),
    relations: pool(perSource.map((item) => item.relations)),
    perSource,
    sourcesWithoutReference: perSource
      .filter((item) => item.mentions.reference === 0)
      .map((item) => item.source),
    rule: mentionMatchRuleVersion
  };
}

/** Distinct entities per source (rule 1) summed over the sources: the entity count the guard compares. */
export function entityCount(
  database: ReadonlyMap<string, SourceEntities>,
  sources: readonly string[]
): { total: number; perSource: Record<string, number> } {
  const perSource: Record<string, number> = {};
  let total = 0;
  for (const source of sources) {
    const count = dedupeEntities(database.get(source)?.entities ?? []).length;
    perSource[source] = count;
    total += count;
  }
  return { total, perSource };
}

/** The mean of the recall figures that exist (an arm pair after its reserve); null when none does. */
export function meanOf(values: readonly (number | null)[]): number | null {
  const present = values.filter((value): value is number => value !== null);
  return present.length === 0
    ? null
    : present.reduce((sum, value) => sum + value, 0) / present.length;
}

/** A named extraction answer's entity, as a cassette holds it (no resolved identity, no source). */
export interface ExtractedName {
  name: string;
  type: string;
  aliases?: readonly string[];
}

/**
 * The cassette-only figure: the normalized names (canonical name only, aliases not folded) and types of the extracted
 * entities of two cassettes, pooled over every source as sets. Reported beside the floor, never used for it.
 */
export function cassetteOnlyRecall(
  reference: readonly ExtractedName[],
  candidate: readonly ExtractedName[]
): { reference: number; candidate: number; matched: number; recall: number | null } {
  const key = (item: ExtractedName) =>
    `${normalizeMentionType(item.type)}|${normalizeMentionName(item.name)}`;
  const left = new Set(reference.map(key).filter((value) => !value.endsWith("|")));
  const right = new Set(candidate.map(key).filter((value) => !value.endsWith("|")));
  let matched = 0;
  for (const item of left) if (right.has(item)) matched += 1;
  return {
    reference: left.size,
    candidate: right.size,
    matched,
    recall: ratio(matched, left.size)
  };
}
