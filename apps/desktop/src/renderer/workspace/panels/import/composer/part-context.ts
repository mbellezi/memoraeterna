import { ContentsPlanSchema, type ContentsPlanEntry } from "@app/domain";

import type { LibraryPart } from "../../../../../shared/ipc-library";
import type { SourceDetail } from "../../../../../shared/ipc";
import {
  draftToValues,
  isRecord,
  type FieldProvenance,
  type FormValues
} from "../descriptor-values";
import {
  inheritedValues,
  isContainerKind,
  nextFirstPage,
  nextPartSlot,
  numberFieldOf,
  parsePartNumber,
  partKindOf,
  partUnitOf,
  planSlotAt,
  prefilledProvenance,
  type ContainerType,
  type PartKind,
  type PartSlot,
  type PartUnit,
  type SiblingPart
} from "./part-rules";
import { readRecents } from "./recents";

/**
 * The part context (D47, T239): what the part composer of `memora://import?parent=<id>` reads before
 * it opens. The container through the read its page uses (`knowledge.getSourceDetail`), its parts
 * through T247's `library.parts`, 100 at a time, and, for the next first page, the previous part's
 * own descriptor (the parts list carries only a part's first page). The part rules
 * (`part-rules.ts`) decide what the composer opens with. Renderer only: no new read.
 */

/**
 * The containers whose part composer already offered "Usar {language} para o livro também?" in this
 * window: the offer is made once (D47). Session memory only.
 */
export const languageOffered = new Set<string>();

/** The containers' types this window has read, for the part composer's panel title. */
const knownTypes = new Map<string, ContainerType>();

/** A container's type when this window knows it (a read, or the recent list), else null. */
export function knownContainerType(id: string): ContainerType | null {
  return knownTypes.get(id) ?? readRecents().find((item) => item.id === id)?.type ?? null;
}

/** The page size the context asks `library.parts` for (the area's maximum). */
export const partsPageSize = 100;
/** A container with more parts than this is read no further (ten pages). */
export const partsReadLimit = 1000;

export interface PartContainer {
  id: string;
  title: string;
  type: ContainerType;
  /** The container's language, "und" when it has none. */
  language: string;
  updatedAt: string;
  /** The container's descriptor as stored (its language change keeps everything else). */
  descriptor: Record<string, unknown>;
  plan: readonly ContentsPlanEntry[] | null;
}

export interface PartContext {
  container: PartContainer;
  kind: PartKind;
  unit: PartUnit;
  siblings: SiblingPart[];
  slot: PartSlot;
  /** The descriptor field the number goes in; null for an article. */
  numberField: "chapterNumber" | "sectionNumber" | null;
  /** What the composer opens with: the parent, the number, the pages and the inherited fields. */
  values: FormValues;
  /** Each prefilled field's provenance: inherited, derived and planned values are `extracted`. */
  provenance: FieldProvenance;
  /** The fields copied from the container ("do livro"). */
  inherited: string[];
  /** The plan's title for this slot, when the plan has one. */
  plannedTitle: string | null;
  /** Where the first page came from: the plan, or the previous part's last page plus one. */
  pages: "plan" | "suggested" | null;
  /**
   * The read stopped at `partsReadLimit` parts: the number, the plan's slot and the first page are
   * not proposed (one could repeat a part past the cap), and the composer says to check the number.
   */
  truncated: boolean;
}

export type PartContextRead =
  | { status: "ready"; context: PartContext }
  /** The container is gone, or is not a container: the composer has nothing to write into. */
  | { status: "gone" }
  | { status: "error" };

type Api = {
  knowledge: Pick<Window["app"]["knowledge"], "getSourceDetail">;
  library: Pick<Window["app"]["library"], "parts">;
};

const siblingOf = (part: LibraryPart | SiblingPart): SiblingPart => ({
  id: part.id,
  title: part.title,
  number: part.number,
  firstPage: part.firstPage
});

/**
 * Every part of the container, one page of 100 after the other, up to `partsReadLimit`; `truncated`
 * when the container has more than were read.
 */
export async function readParts(
  api: Api,
  parentId: string
): Promise<{ parts: LibraryPart[]; truncated: boolean }> {
  const parts: LibraryPart[] = [];
  let cursor: string | undefined;
  do {
    const page = await api.library.parts({
      parentId,
      limit: partsPageSize,
      ...(cursor ? { cursor } : {})
    });
    parts.push(...page.parts);
    cursor = page.next;
  } while (cursor && parts.length < partsReadLimit);
  return { parts, truncated: Boolean(cursor) };
}

function containerOf(detail: SourceDetail): PartContainer | null {
  if (!isContainerKind(detail.type)) return null;
  const descriptor = isRecord(detail.metadata.descriptor) ? detail.metadata.descriptor : {};
  const plan = ContentsPlanSchema.safeParse(descriptor.tableOfContents);
  knownTypes.set(detail.id, detail.type);
  return {
    id: detail.id,
    title: detail.title,
    type: detail.type,
    language: detail.language || "und",
    updatedAt: detail.updatedAt,
    descriptor,
    plan: plan.success ? plan.data : null
  };
}

/**
 * The part before the new slot, whose last page the new one follows: the sibling with the highest
 * number below the slot's, or, among parts without numbers, the last one in the container's order.
 */
export function previousPart(siblings: readonly SiblingPart[], slot: PartSlot): SiblingPart | null {
  const value = parsePartNumber(slot.number)?.value;
  if (value === undefined) return siblings.at(-1) ?? null;
  let best: { part: SiblingPart; value: number } | null = null;
  for (const part of siblings) {
    const number = parsePartNumber(part.number)?.value;
    if (number !== undefined && number < value && (!best || number > best.value))
      best = { part, value: number };
  }
  return best?.part ?? null;
}

/** The last page a part's descriptor gives, or null (no read, no pages, a failed read). */
async function lastPageOf(api: Api, partId: string): Promise<string | null> {
  try {
    const detail = await api.knowledge.getSourceDetail(partId);
    const descriptor =
      detail && isRecord(detail.metadata.descriptor) ? detail.metadata.descriptor : {};
    const pages = isRecord(descriptor.pages) ? descriptor.pages : null;
    const end = pages?.end ?? pages?.start;
    return typeof end === "string" ? end : null;
  } catch {
    return null;
  }
}

/** The context from what was read: pure, so the tests and the screens build it from fixtures. */
export function buildPartContext(
  container: PartContainer,
  parts: readonly (LibraryPart | SiblingPart)[],
  previousLastPage: string | null = null,
  truncated = false,
  /** A plan row the composer opens on (the workbench's "Escrever" on that row), by its index. */
  planIndex: number | null = null
): PartContext {
  const kind = partKindOf(container.type)!;
  const siblings = parts.map(siblingOf);
  const slot: PartSlot = slotOf(kind, siblings, container.plan, truncated, planIndex);
  const numberField = numberFieldOf(kind);
  const containerValues: FormValues = {
    ...draftToValues(container.descriptor),
    language: container.language
  };
  const inherited = inheritedValues(container.type, containerValues);
  const planPages = slot.plan?.pages;
  const suggestedStart = planPages || truncated ? null : nextFirstPage(previousLastPage);
  const values: FormValues = {
    language: "und",
    ...inherited.values,
    parentSourceItemId: container.id,
    ...(numberField && slot.number ? { [numberField]: slot.number } : {}),
    ...(planPages
      ? { pageStart: planPages.start, ...(planPages.end ? { pageEnd: planPages.end } : {}) }
      : suggestedStart
        ? { pageStart: suggestedStart }
        : {})
  };
  const prefilled = Object.keys(values).filter(
    (name) => name !== "parentSourceItemId" && !(name === "language" && values.language === "und")
  );
  return {
    container,
    kind,
    unit: partUnitOf(container.type),
    siblings,
    slot,
    numberField,
    values,
    provenance: Object.fromEntries(prefilled.map((name) => [name, { ...prefilledProvenance }])),
    inherited: inherited.fields,
    plannedTitle: slot.plan?.title ?? null,
    pages: planPages ? "plan" : suggestedStart ? "suggested" : null,
    truncated
  };
}

/**
 * The context after a part was saved by ⌘⇧↵ "Salvar e escrever o próximo": the same container with
 * the saved part among its siblings, so the number advances and the first page follows the saved
 * part's last (the composer knows it; nothing is read again). A container language the person
 * adopted meanwhile is kept.
 */
export function advancePartContext(
  context: PartContext,
  saved: SiblingPart & { lastPage: string | null }
): PartContext {
  const { lastPage, ...sibling } = saved;
  return buildPartContext(
    context.container,
    [...context.siblings, sibling],
    lastPage,
    context.truncated
  );
}

/**
 * The slot a new part takes: the plan row asked for (when the plan still has it and no written part
 * holds it), else the next one (`nextPartSlot`); none past the read's limit, unless a row was asked
 * for.
 */
function slotOf(
  kind: PartKind,
  siblings: readonly SiblingPart[],
  plan: readonly ContentsPlanEntry[] | null,
  truncated: boolean,
  planIndex: number | null
): PartSlot {
  const asked = planIndex === null ? null : planSlotAt({ kind, plan, index: planIndex, siblings });
  if (asked) return asked;
  return truncated ? { number: null, plan: null } : nextPartSlot({ kind, siblings, plan });
}

/** Reads the container and its parts, and builds what the part composer opens with. */
export async function readPartContext(
  parentId: string,
  api: Api = window.app,
  planIndex: number | null = null
): Promise<PartContextRead> {
  try {
    const detail = await api.knowledge.getSourceDetail(parentId);
    const container = detail ? containerOf(detail) : null;
    if (!container) return { status: "gone" };
    const { parts, truncated } = await readParts(api, parentId);
    const kind = partKindOf(container.type)!;
    const siblings = parts.map(siblingOf);
    const slot = slotOf(kind, siblings, container.plan, truncated, planIndex);
    const previous = truncated || slot.plan?.pages ? null : previousPart(siblings, slot);
    const lastPage = previous ? await lastPageOf(api, previous.id) : null;
    return {
      status: "ready",
      context: buildPartContext(container, parts, lastPage, truncated, planIndex)
    };
  } catch {
    return { status: "error" };
  }
}
