import type { ContentsPlanEntry, ProcessingPlanRequest } from "@app/domain";
import type { MessageKey } from "@app/i18n";

import type { IngestionResult } from "../../../../../shared/ipc";
import { planOfMode, type ImportMode } from "../../../add/add-model";
import { parseContents } from "../../source/parts/planner/contents-parser";
import { buildPartContext, type PartContainer } from "../composer/part-context";
import {
  formatPartNumber,
  numberFieldOf,
  parsePartNumber,
  partKindOf,
  slotKey,
  slotOf,
  twoSequences,
  type NumberStyle,
  type PartKind,
  type PartNumber,
  type SiblingPart
} from "../composer/part-rules";
import { buildDescriptor, errorMessageKey, type FormValues } from "../descriptor-values";
import { joinLead, type HeadingSplit } from "./heading-split";

/**
 * "Colar vários capítulos" as data (D47 A3, A4; frames 6a, 6b): the split's parts as the rows that
 * will be created under the container, each with its number, title, pages and the text saved; the
 * save scheme A4 kept; and the resume after a partial failure. Pure but for `saveBulk`, which calls
 * the api it is given.
 */

const fold = (text: string) =>
  text
    .normalize("NFD")
    .replace(/\p{M}+/gu, "")
    .toLocaleLowerCase("en")
    .replace(/\s+/gu, " ")
    .trim();

/** A short, stable hash of a text (djb2), so a row keeps its key while its text stays the same. */
function hashOf(text: string): string {
  let hash = 5381;
  for (let index = 0; index < text.length; index += 1)
    hash = ((hash << 5) + hash + text.charCodeAt(index)) | 0;
  return (hash >>> 0).toString(36);
}

/** A row's key (T243 R2): its place and its OWN text, the lead excluded. */
export const rowKeyOf = (part: Pick<HeadingSplit["parts"][number], "index" | "text">) =>
  `${part.index}:${hashOf(part.text)}`;

/** Why a row's number cannot be created as it stands (C12, D68: a taken slot is never offered). */
export type NumberClash = {
  /** A written part already holds it, or another row of this paste that will be created does. */
  kind: "written" | "row";
  title: string;
  /** The holding row's key (kind "row"), so a sentence can tell it from a row of the same title (N1). */
  key: string | null;
  /** The holder's own number, as written. */
  number: string | null;
  /** The two are written in different styles ("1" beside "I"), said so (T242 Q4, V5). */
  otherStyle: boolean;
  /** A free number this row can take (T242 W2, N2): no written part, row or plan slot holds it. */
  free: string | null;
};

export interface BulkRow {
  /**
   * The row's identity (T243 R2): its place and its OWN text, the lead excluded, so joining or
   * separating the text before the first heading never changes it; answers, a leave-out and a frozen
   * number stay with the row. A resume finds its row again.
   */
  key: string;
  /**
   * The text saved, as checked against the Library (K1c): the place and the text WITH a joined lead,
   * so a join is checked again.
   */
  textKey: string;
  index: number;
  title: string;
  /** The heading was only its number ("Capítulo 6"): the title is the heading as written (C7). */
  ownTitle: boolean;
  /** The number the part is saved with; null for an article. */
  number: string | null;
  pages: ContentsPlanEntry["pages"] | null;
  /**
   * A plan row answers this row (T242 Q2, V1, N1): the same title once folded, chosen by the row's
   * final number (typed, frozen or the heading's): the plan row of that title and that value. With no
   * number, the app's choice, made once (`chooseNumbers`), and the row takes that number ("número do
   * plano"). The row is saved with the plan's spelling and pages.
   */
  fromPlan: boolean;
  /** Exactly the text saved. */
  text: string;
  words: number;
  opening: string;
  /** A written part of the container already has this title (each part answers one row): not created again. */
  existing: { id: string } | null;
  /** The number clashes with a written part's or another row's: "Criar" waits until it is changed. */
  clash: NumberClash | null;
  /** Another row of this paste has the same title (said in the preview, never blocking). */
  sameTitle: boolean;
  /** The text before the first heading is joined to this row (the first one to be created, C9). */
  leadJoined: boolean;
  /**
   * The lead may be joined here (T243 V1): the row will be created (not written, not skipped, not
   * left out), or this paste saved it (it was sent with the lead it had).
   */
  joinable: boolean;
  /**
   * Another row of this paste has exactly this row's OWN text, the lead excluded (K1d, T243 R7): the
   * row is flagged as its repeat, with the two choices. The anchor is a row that will exist: one this
   * paste saved or a written part answers first (V3), else the first earlier row to be created. Rows
   * with one title and two texts are two parts (`sameTitle`), never repeats.
   */
  repeatOf: { index: number; title: string; key: string } | null;
  /** Where the number comes from; "free" is a free number past the plan, said on the row (no silent number). */
  numberFrom: "written" | "typed" | "frozen" | "heading" | "plan" | "free" | null;
}

/**
 * A number the app chose for a row with none of its own (T242 N1), and the plan row that row answers.
 * Chosen once, when the preview is built from the text, then kept: only the person's typing on a row
 * changes that row. A kind with no number field (an article) gets one too, with no number: its plan
 * row only (Z1), read the same way.
 */
export interface ChosenNumber {
  number: string | null;
  /**
   * The plan row's identity (X1, Y1): its place in the plan the choice was made from AND its content
   * as chosen (number, title, pages). A plan read again gives it back only while `plan[at]` still
   * equals that content, or when exactly one row of the plan does (`samePlanRow`): never "the
   * first row of that title", so no row moves onto another row.
   */
  plan: { at: number; row: ContentsPlanEntry } | null;
  /** The number is the plan row's (its own, or its place in a plan that numbers none): "do plano". */
  fromPlan: boolean;
}

/** The app's choices, by the row's place in the split (as the typed numbers are). */
export type ChosenNumbers = Readonly<Record<number, ChosenNumber>>;

export interface BulkInput {
  split: HeadingSplit;
  joinLead: boolean;
  kind: PartKind;
  plan: readonly ContentsPlanEntry[] | null;
  parts: readonly SiblingPart[];
  /** Numbers frozen at the first attempt, by row key. */
  frozen?: Readonly<Record<string, string>>;
  /** Numbers the person typed, by the row's place in the split. */
  typed?: Readonly<Record<number, string>>;
  /**
   * The row the person joined the lead to, by key (T243 R2, V1: `LeadState.pin`): the lead goes
   * there while that row will be created or was saved by this paste (it was sent with the lead), and
   * nowhere once it will not (left out, "Não criar", a written part answers it): never moved to
   * another row. Absent: the first row that will be created (the model's tests' shorthand).
   */
  leadKey?: string | null;
  /**
   * Rows answered "Não criar", by key (T242 V2): created by nobody, they hold no number, so they
   * take no slot and make no other row clash. They keep their number, shown, for when the answer flips.
   */
  skipped?: ReadonlySet<string>;
  /**
   * The source each row saved, by row key (T243): the written part with that id answers that row,
   * whatever its title now and whichever row of the same title comes first.
   */
  saved?: Readonly<Record<string, string>>;
  /**
   * The numbers the app chose when the preview was built (N1, `chooseNumbers`). Without them they
   * are chosen here from the same text, plan and written parts, which gives the same choice.
   */
  chosen?: ChosenNumbers;
}

/** What the rows are read against: the plan, the written parts, each heading. */
function layoutOf(input: BulkInput) {
  const { split, kind } = input;
  const numbered = numberFieldOf(kind) !== null;
  const plan = input.plan ?? [];
  // A number is a value in its sequence (T242 K5, L4c): roman "I" and digit "1" are two sequences
  // only when the plan holds both, or, with no numbered plan, the written parts do (T242 P1): the
  // pasted rows never decide, so an arabic paste beside a roman book clashes as it would anywhere.
  const mixed = twoSequences(
    plan.map((row) => row.number),
    input.parts.map((part) => part.number)
  );
  const valueOf = (number: string | null | undefined) => slotOf(number ?? null, mixed) ?? undefined;
  const byTitle = new Map<string, { row: ContentsPlanEntry; at: number }[]>();
  plan.forEach((row, at) =>
    byTitle.set(fold(row.title), [...(byTitle.get(fold(row.title)) ?? []), { row, at }])
  );
  const planRowsOf = (title: string, heading: string) => {
    const rows = byTitle.get(fold(title)) ?? [];
    return fold(heading) === fold(title) ? rows : [...rows, ...(byTitle.get(fold(heading)) ?? [])];
  };
  // A plan row's slot: its own number; in a plan that numbers no row, its place (a row the plan left
  // unnumbered beside numbered ones was kept "sem número": it has no slot, T242 G2).
  const numberedPlan = plan.some((row) => parsePartNumber(row.number) !== null);
  const slotNumberOf = (at: number): string | null => {
    const row = plan[at];
    if (!row) return null;
    if (parsePartNumber(row.number) !== null) return row.number ?? null;
    return numberedPlan ? null : String(at + 1);
  };
  const planSlots = new Set(
    plan.flatMap((_, at) => {
      const value = valueOf(slotNumberOf(at));
      return value === undefined ? [] : [value];
    })
  );
  const writtenValues = new Set(
    input.parts.flatMap((part) => {
      const value = valueOf(part.number);
      return value === undefined ? [] : [value];
    })
  );
  // N2: a free number continues the book's style (digits beside roman front matter).
  const known = [...plan.map((row) => row.number), ...input.parts.map((part) => part.number)]
    .map((label) => parsePartNumber(label))
    .filter((number): number is PartNumber => number !== null);
  const freeStyle: NumberStyle = mixed
    ? "arabic"
    : (known.reduce<PartNumber | null>(
        (best, number) => (best === null || number.value >= best.value ? number : best),
        null
      )?.style ?? "arabic");
  // N2: the plan's own range is the plan's: a free number goes past its last slot.
  const beyond = plan.reduce((top, _, at) => {
    const number = parsePartNumber(slotNumberOf(at));
    if (!number || (mixed && (number.style === "arabic") !== (freeStyle === "arabic"))) return top;
    return Math.max(top, number.value);
  }, 0);
  /**
   * The free numbers past `held` (T242 N2, bulk only): the lowest numbers no written part, no row to
   * be created and no plan slot holds, past the plan's last slot. The single composer keeps
   * `nextPartSlot`, which writes the planned chapter it offers.
   */
  const freeAfter = (held: ReadonlySet<string>) => {
    const taken = new Set(held);
    let value = beyond;
    return (): string => {
      for (;;) {
        value += 1;
        const number: PartNumber = { value, style: freeStyle };
        const slot = slotKey(number, mixed);
        if (taken.has(slot) || planSlots.has(slot)) continue;
        taken.add(slot);
        return formatPartNumber(number);
      }
    };
  };
  // Each written part answers one row. A part this paste saved answers the row that saved it, by the
  // id main returned (T243: the seeded invariant found a row kept out taking, by its title, the part
  // a later row of the same title had just created, which moved that row's number); every other
  // part answers its title's first row still unanswered in the paste.
  const ownKey = rowKeyOf;
  const savedBy = new Map<string, SiblingPart>();
  const claimed = new Set<string>();
  for (const part of split.parts) {
    const id = input.saved?.[ownKey(part)];
    const written = id === undefined ? undefined : input.parts.find((each) => each.id === id);
    if (written && !claimed.has(written.id)) {
      savedBy.set(ownKey(part), written);
      claimed.add(written.id);
    }
  }
  const unclaimed = new Map<string, SiblingPart[]>();
  for (const part of input.parts) {
    if (claimed.has(part.id)) continue;
    const key = fold(part.title);
    unclaimed.set(key, [...(unclaimed.get(key) ?? []), part]);
  }
  const firstHeads = split.parts.map((part) => {
    const head = parseContents(part.heading).lines[0];
    const ownNumber = numbered && head?.kind === "entry" ? head.number : null;
    const title =
      head?.kind === "entry" && head.number && head.ownTitle ? head.title : part.heading;
    const existing = savedBy.get(ownKey(part)) ?? unclaimed.get(fold(title))?.shift() ?? null;
    return {
      part,
      ownNumber,
      title,
      ownTitle: !(head?.kind === "entry" && !head.ownTitle),
      existing
    };
  });
  // T243 R2: a row's key is its place and its own text; the lead never enters it.
  const keyed = firstHeads.map((head) => ({ ...head, key: ownKey(head.part) }));
  // C9, R2, V1: the lead goes into a row that will be created (not written, not skipped, not left
  // out), or one this paste saved (it was sent with the lead, and keeps it read back as written).
  const savedHere = (head: (typeof keyed)[number]) => input.saved?.[head.key] !== undefined;
  const joinable = (head: (typeof keyed)[number]) =>
    !input.skipped?.has(head.key) && (!head.existing || savedHere(head));
  const leadTarget =
    !input.joinLead || !split.lead
      ? null
      : input.leadKey !== undefined && input.leadKey !== null
        ? (keyed.find((head) => head.key === input.leadKey && joinable(head))?.part.index ?? null)
        : (keyed.find((head) => joinable(head) && !head.existing)?.part.index ?? null);
  const heads = keyed.map((head) => {
    const leadJoined = leadTarget === head.part.index;
    const text = leadJoined ? joinLead(split.lead!.text, head.part.text) : head.part.text;
    const textKey = `${head.part.index}:${hashOf(text)}`;
    return {
      ...head,
      leadJoined,
      joinable: joinable(head),
      saved: savedHere(head),
      text,
      textKey,
      frozen: input.frozen?.[head.key]
    };
  });
  /** Two numbers are one (X2): the same writing, or the same value in its sequence. */
  const sameNumber = (left: string | null | undefined, right: string | null | undefined) => {
    const a = (left ?? "").trim();
    const b = (right ?? "").trim();
    if (a === b) return true;
    const value = valueOf(a);
    return value !== undefined && value === valueOf(b);
  };
  /** A plan row's content, every field as written: two rows are equal only when all of them are. */
  const contentOf = (row: ContentsPlanEntry) =>
    JSON.stringify([
      row.number ?? null,
      row.title,
      row.pages?.start ?? null,
      row.pages?.end ?? null
    ]);
  /**
   * The current plan's row for a chosen one (X1 c, Y1): the row at the chosen place while it equals
   * the chosen content; else the one row that does, when there is exactly one; else none.
   */
  const samePlanRow = (chosen: { at: number; row: ContentsPlanEntry }) => {
    const content = contentOf(chosen.row);
    const there = plan[chosen.at];
    if (there && contentOf(there) === content) return there;
    const equal = plan.filter((row) => contentOf(row) === content);
    return equal.length === 1 ? equal[0]! : null;
  };
  return {
    numbered,
    plan,
    mixed,
    valueOf,
    sameNumber,
    samePlanRow,
    planRowsOf,
    slotNumberOf,
    writtenValues,
    freeAfter,
    heads
  };
}

/**
 * The row "Juntar" joins the lead to (T243 R2): the first row that will be created (not written, not
 * skipped, not left out), by key; null when there is none. The panel pins it when the join is made.
 */
export function leadCandidate(input: BulkInput): string | null {
  const layout = layoutOf({ ...input, joinLead: false });
  return layout.heads.find((head) => !head.existing && !input.skipped?.has(head.key))?.key ?? null;
}

/**
 * The app's choice for every row with no number of its own (T242 N1, N2), made once from the text,
 * in document order, before the person touches a row: the first plan row of the row's title whose
 * number no written part and no other row holds, with the plan's number (or, in a plan that numbers
 * no row, its place); else a free number (`freeAfter`). Rows with a number of their own (the
 * heading's, a written part's) hold theirs from the start. The person's typing, answers and the
 * numbers frozen at an attempt are never read here: the choice is the one the preview was built with.
 * A kind with no number field: every row, in document order, the first plan row of its title no
 * earlier row took, with no number (Z1).
 */
export function chooseNumbers(input: BulkInput): ChosenNumbers {
  const layout = layoutOf(input);
  if (!layout.numbered) return choosePlanRows(layout);
  const held = new Set(layout.writtenValues);
  for (const head of layout.heads) {
    const own = head.existing ? null : head.ownNumber;
    const value = layout.valueOf(own);
    if (value !== undefined) held.add(value);
  }
  const used = new Set<number>();
  const chosen: Record<number, ChosenNumber> = {};
  let nextFree: (() => string) | null = null;
  for (const head of layout.heads) {
    if (head.existing || head.ownNumber) continue;
    const planned = layout.planRowsOf(head.title, head.part.heading).find(({ row, at }) => {
      if (used.has(at)) return false;
      const value = layout.valueOf(row.number);
      return value === undefined || !held.has(value);
    });
    const slot = planned ? layout.slotNumberOf(planned.at) : null;
    const slotValue = layout.valueOf(slot);
    const fromPlan = slot !== null && (slotValue === undefined || !held.has(slotValue));
    const number = fromPlan ? slot : (nextFree ??= layout.freeAfter(held))();
    if (planned) used.add(planned.at);
    const value = layout.valueOf(number);
    if (value !== undefined) held.add(value);
    chosen[head.part.index] = {
      number,
      plan: planned ? { at: planned.at, row: planned.row } : null,
      fromPlan
    };
  }
  return chosen;
}

/**
 * The choice for a kind with no number field (Z1): only plan rows, in document order. Z2: a part
 * written before this paste that a pasted row of its title answers takes its turn in that order like
 * any other row: with no number, nothing tells which plan row it is, so order decides.
 */
function choosePlanRows(layout: ReturnType<typeof layoutOf>): ChosenNumbers {
  const used = new Set<number>();
  const chosen: Record<number, ChosenNumber> = {};
  for (const head of layout.heads) {
    const planned = layout
      .planRowsOf(head.title, head.part.heading)
      .find(({ at }) => !used.has(at));
    if (planned) used.add(planned.at);
    chosen[head.part.index] = {
      number: null,
      plan: planned ? { at: planned.at, row: planned.row } : null,
      fromPlan: false
    };
  }
  return chosen;
}

/**
 * The rows the split makes under a container.
 * - A written part with a row's title answers that row (one part, one row: two "Interlúdio" in a paste
 *   are two rows); the row keeps the part's written number and takes no slot (C6).
 * - A number the person typed wins; then the number frozen at the first attempt (C6), so "Tentar de
 *   novo" and a re-paste never renumber; then the heading's own ("Capítulo 10 — …", "10. …"; a heading
 *   that is only "Capítulo 6" is chapter 6, C7); then the app's choice (`chooseNumbers`, N1): a plan
 *   row of that title, else a free number past the plan.
 * - A number another written part or row holds is a clash (C12), shown and blocking: a row the
 *   person's typing reached clashes, it is never moved.
 * - "Juntar": the lead goes into the first row that will be created, never into a written one (C9).
 */
export function bulkRows(input: BulkInput): BulkRow[] {
  const layout = layoutOf(input);
  const { numbered, valueOf, planRowsOf } = layout;
  // The choice given (the panel's, kept since the preview was built), else made here from the text.
  let own: ChosenNumbers | null = null;
  const choiceOf = (index: number): ChosenNumber | undefined =>
    input.chosen?.[index] ?? (own ??= chooseNumbers(input))[index];
  const titles = new Map<string, number>();
  for (const head of layout.heads)
    titles.set(fold(head.title), (titles.get(fold(head.title)) ?? 0) + 1);
  // K1d: the first row of each text; a later row with exactly that text is its repeat. T243 R1: the
  // anchor is a ROW (its key) that will exist: written, or to be created; a skipped or left-out row
  // anchors nothing, so the next copy is an ordinary row. V3: the rows that exist already (saved by
  // this paste, or answered by a written part) anchor first, wherever they are, so a row taken back
  // after an attempt repeats the copy the attempt saved. R7: a row's OWN text, the lead excluded, as
  // its key: joining or separating the lead changes no repeat, no answer and no count.
  const firstOfText = new Map<string, { index: number; title: string; key: string }>();
  for (const head of layout.heads)
    if ((head.existing || head.saved) && !firstOfText.has(head.part.text))
      firstOfText.set(head.part.text, { index: head.part.index, title: head.title, key: head.key });
  const rows = layout.heads.map((head): BulkRow => {
    const {
      part,
      ownNumber,
      title,
      ownTitle,
      existing,
      leadJoined,
      joinable,
      saved,
      text,
      key,
      textKey,
      frozen
    } = head;
    const typed = input.typed?.[part.index]?.trim();
    // V1, N1: a row with a number (written, typed, frozen or the heading's) answers the plan row of
    // its title and that value when exactly one has it (Y1), else none; a row with none keeps the
    // app's choice, number and plan row, whatever happens to the other rows. X2: a typed or frozen
    // number equal in value to the app's own ("mudar" alone, a retry) keeps the choice's plan row,
    // spelling and pages; the "do plano" hint only while it is written as the app wrote it (Z4).
    // Z1: a kind with no number field reads its choice on every row, written ones included.
    const given = existing ? existing.number : typed || frozen || ownNumber || null;
    const choice = !numbered || (!existing && !ownNumber) ? choiceOf(part.index) : undefined;
    const asChosen =
      choice !== undefined &&
      (!numbered || given === null || layout.sameNumber(given, choice.number));
    const asWritten = given === null || given.trim() === (choice?.number ?? "").trim();
    // X1 c, Y1: the chosen plan row by its place and content (`samePlanRow`), never by title.
    const chosenRow = asChosen && choice.plan ? layout.samePlanRow(choice.plan) : null;
    const found = asChosen
      ? chosenRow
      : given
        ? onlyOne(
            planRowsOf(title, part.heading).filter(
              ({ row }) =>
                valueOf(row.number) !== undefined && valueOf(row.number) === valueOf(given)
            )
          )
        : null;
    // X1 d, the last line of defence: never a plan row of another title than the row's own.
    const ownTitles = new Set([fold(title), fold(part.heading)]);
    const planned = found && ownTitles.has(fold(found.title)) ? found : null;
    const numberFrom: BulkRow["numberFrom"] = !numbered
      ? null
      : existing
        ? "written"
        : asChosen && asWritten && (planned !== null || choice.plan === null)
          ? choice.fromPlan
            ? "plan"
            : "free"
          : typed
            ? "typed"
            : frozen
              ? "frozen"
              : ownNumber
                ? "heading"
                : "free";
    const number = !numbered ? null : (given ?? choice?.number ?? null);
    // A chosen plan row the plan no longer holds: the row keeps the spelling it showed, no pages.
    const spelling =
      planned?.title ??
      (asChosen && choice.plan && ownTitles.has(fold(choice.plan.row.title))
        ? choice.plan.row.title
        : title);
    // A row already written (saved by this paste, read back) still names its text: a later row
    // with the same text stays its repeat across every re-read (T242 L1).
    const repeatOf = existing || saved ? null : (firstOfText.get(part.text) ?? null);
    const willExist = existing !== null || saved || !input.skipped?.has(key);
    if (!firstOfText.has(part.text) && willExist)
      firstOfText.set(part.text, { index: part.index, title, key });
    return {
      key,
      textKey,
      index: part.index,
      // Q2, Q3: a row the plan answers is saved with the plan's spelling (the titles differ at most
      // in case, accents or spaces) and the plan's pages.
      title: spelling,
      ownTitle,
      number,
      pages: planned?.pages ?? null,
      fromPlan: planned !== null,
      text,
      words: part.words + (leadJoined ? (input.split.lead?.words ?? 0) : 0),
      opening: part.opening,
      existing: existing ? { id: existing.id } : null,
      clash: null,
      sameTitle: (titles.get(fold(title)) ?? 0) > 1,
      leadJoined,
      joinable,
      repeatOf,
      numberFrom
    };
  });
  // C12: a number held by a written part (other than the row's own) or by another row to create.
  // Each number is read once (a 5 MB paste has thousands of rows).
  const writtenBy = new Map<string, SiblingPart>();
  for (const part of input.parts) {
    const value = valueOf(part.number);
    if (value !== undefined && !writtenBy.has(value)) writtenBy.set(value, part);
  }
  // V2: a row already in the book or answered "Não criar" holds no number.
  const rowValues = rows.map((row) =>
    row.existing || input.skipped?.has(row.key) ? undefined : valueOf(row.number)
  );
  const rowsBy = new Map<string, BulkRow[]>();
  rows.forEach((row, index) => {
    const value = rowValues[index];
    if (value === undefined) return;
    const holders = rowsBy.get(value);
    if (holders) holders.push(row);
    else rowsBy.set(value, [row]);
  });
  // W2, N2: the number a clash can take: held by no written part, no row to be created and no plan
  // slot, past the plan; the k-th clashing row is offered the k-th such number (read only on a clash).
  let nextFree: (() => string) | null = null;
  const freeSlot = () =>
    (nextFree ??= layout.freeAfter(
      new Set([
        ...layout.writtenValues,
        ...rowValues.filter((value): value is string => value !== undefined)
      ])
    ))();
  const clashOf = (
    row: BulkRow,
    kind: NumberClash["kind"],
    holder: { title: string; number: string | null; key?: string }
  ): NumberClash => ({
    kind,
    title: holder.title,
    key: kind === "row" ? (holder.key ?? null) : null,
    number: holder.number,
    otherStyle: styleOf(holder.number) !== styleOf(row.number),
    free: freeSlot()
  });
  return rows.map((row, index) => {
    const value = rowValues[index];
    if (value === undefined) return row;
    const writtenHolder = writtenBy.get(value);
    if (writtenHolder) return { ...row, clash: clashOf(row, "written", writtenHolder) };
    const rowHolder = rowsBy.get(value)?.find((other) => other !== row);
    return rowHolder ? { ...row, clash: clashOf(row, "row", rowHolder) } : row;
  });
}

/** The one plan row a number names (Y1): several of one title with that value name none. */
function onlyOne(rows: ReadonlyArray<{ row: ContentsPlanEntry }>): ContentsPlanEntry | null {
  return rows.length === 1 ? rows[0]!.row : null;
}

/** A number's style for the clash's wording (V5): digits, or roman of either case. */
function styleOf(number: string | null): string | null {
  const style = parsePartNumber(number)?.style ?? null;
  return style === "romanLower" ? "roman" : style;
}

/** A row's state on screen. */
export type RowStatus =
  | { kind: "pending" }
  | { kind: "saving" }
  | { kind: "saved"; id: string }
  /**
   * Answered "Não criar (manter o existente)" on a duplicate the preview showed (K1e): nothing
   * created, never counted; `id` is the source the same text already is, null for a repeat of an
   * earlier row of this paste.
   */
  | { kind: "kept"; id: string | null }
  | { kind: "failed"; reason: MessageKey };

/**
 * Where a row's text already lives in the Library (K1c), found when the preview opens: the source's
 * title and, for a part, its container's title.
 */
export interface LibraryDuplicate {
  id: string;
  title: string;
  parentTitle: string | null;
}

/** A row's answer on a duplicate (K1b): created here anyway (the default) or not created. */
export type DuplicateAnswer = "create" | "skip";

/** What the preview found per row key: a duplicate, or null when the row's text is new. */
export type DuplicateFindings = Readonly<Record<string, LibraryDuplicate | null>>;

/** The rows checked against the Library at most (a 5 MB paste has thousands; one call each). */
export const duplicateCheckLimit = 500;

/** A title as rows are compared (no case, no accents): two rows with one title (M4). */
export const titleKey = (title: string) => fold(title);

/**
 * The rows the preview checks against the Library (K1c, L4a): the first `duplicateCheckLimit` rows
 * that can be duplicates (not a written part, not a repeat of an earlier row), by position; `beyond`
 * counts the rest, which are created without the check and named as not checked.
 */
export function duplicateScope(rows: readonly BulkRow[]): {
  checkable: BulkRow[];
  beyond: number;
} {
  const all = rows.filter((row) => !row.existing && !row.repeatOf);
  return {
    checkable: all.slice(0, duplicateCheckLimit),
    beyond: Math.max(all.length - duplicateCheckLimit, 0)
  };
}

export type DuplicateCheckApi = {
  ingestion: Pick<Window["app"]["ingestion"], "findDuplicate">;
  knowledge: Pick<Window["app"]["knowledge"], "getSourceDetail">;
};

/**
 * K1c: each row's text checked against the Library when the preview opens, before anything is
 * created: one `findDuplicate` per row (the composer's own check), one after the other, at most
 * `duplicateCheckLimit` rows that can be duplicates (`duplicateScope`, by position), and stopped as
 * soon as `cancelled()` says so (a new paste, a save). A row checked already is skipped; a row whose
 * descriptor does not build is checked as new (L4a: no row waits for a check that never comes).
 * A part found is named with its container ("em “Livro”"): the part's own read gives its parent.
 */
export async function findDuplicates(
  api: DuplicateCheckApi,
  input: {
    container: PartContainer;
    parts: readonly SiblingPart[];
    rows: readonly BulkRow[];
    checked: DuplicateFindings;
  },
  onFound: (key: string, found: LibraryDuplicate | null) => void,
  cancelled: () => boolean
): Promise<void> {
  for (const row of duplicateScope(input.rows).checkable) {
    if (cancelled()) return;
    if (row.textKey in input.checked) continue;
    const descriptor = rowDescriptor(input.container, input.parts, row);
    if (!descriptor.success) {
      onFound(row.textKey, null);
      continue;
    }
    let found: LibraryDuplicate | null = null;
    try {
      const candidate = await api.ingestion.findDuplicate({
        descriptor: descriptor.data,
        content: row.text
      });
      if (candidate) {
        const detail = await api.knowledge.getSourceDetail(candidate.id).catch(() => null);
        const parentId = detail?.parentSourceItemId ?? null;
        let parentTitle =
          parentId === null
            ? null
            : (detail?.breadcrumbs.find((crumb) => crumb.id === parentId)?.title ?? null);
        if (parentId !== null && parentTitle === null)
          parentTitle =
            parentId === input.container.id
              ? input.container.title
              : ((await api.knowledge.getSourceDetail(parentId).catch(() => null))?.title ?? null);
        found = { id: candidate.id, title: candidate.title, parentTitle };
      }
    } catch {
      // A check that fails says nothing: the row is created as the default would.
      found = null;
    }
    if (cancelled()) return;
    onFound(row.textKey, found);
  }
}

/**
 * What a row's text duplicates: a source in the Library, or an earlier row of this paste, named by
 * its title (`of`) and identified by its key (`anchor`, T243 R1), never by the title alone.
 */
export type RowDuplicate =
  { kind: "library"; found: LibraryDuplicate } | { kind: "repeat"; of: string; anchor: string };

/**
 * The person's answer on a row's duplicate, frozen by the row's key from the moment it is given
 * (L1), with the duplicate it answered: it survives every re-read and retry, as the numbers do.
 * `of` is null for a row the person left out with no duplicate behind it (T243: "Deixar de fora" on
 * a number that clashes): a "skip" like "Não criar", so it holds no number and nothing is created,
 * and "Incluir de novo" takes the answer back.
 */
export interface FrozenAnswer {
  answer: DuplicateAnswer;
  of: RowDuplicate | null;
}

export type DuplicateAnswers = Readonly<Record<string, FrozenAnswer>>;

export function duplicateOf(
  row: BulkRow,
  found: DuplicateFindings,
  answers: DuplicateAnswers = {}
): RowDuplicate | null {
  if (row.existing) return null;
  const answered = answers[row.key];
  if (answered) return answered.of;
  const library = found[row.textKey];
  if (library) return { kind: "library", found: library };
  if (row.repeatOf) return { kind: "repeat", of: row.repeatOf.title, anchor: row.repeatOf.key };
  return null;
}

/**
 * A row's answer set or taken back (T243 R1): "Não criar", "Criar mesmo assim", "Deixar de fora"
 * (skip, no duplicate) or "Incluir de novo" (null). A row that stops being created drops every
 * answer anchored on it: its repeats become ordinary rows to be created (`released` names the ones
 * whose "Não criar" went, for the line that says why); an answer is never moved to another copy,
 * and taking the row back restores none (its repeats are repeats again, at the default).
 */
export function setAnswer(
  answers: DuplicateAnswers,
  row: Pick<BulkRow, "key">,
  next: FrozenAnswer | null
): { answers: Record<string, FrozenAnswer>; released: string[] } {
  const out: Record<string, FrozenAnswer> = { ...answers };
  if (next) out[row.key] = next;
  else delete out[row.key];
  const released: string[] = [];
  if (next?.answer === "skip")
    for (const [key, each] of Object.entries(out))
      if (each.of?.kind === "repeat" && each.of.anchor === row.key) {
        if (each.answer === "skip") released.push(key);
        delete out[key];
      }
  return { answers: out, released };
}

/** The answers anchored on a row: what leaving it out would change (said before the click, R1 d). */
export const anchoredOn = (answers: DuplicateAnswers, key: string): string[] =>
  Object.entries(answers).flatMap(([other, each]) =>
    each.of?.kind === "repeat" && each.of.anchor === key && each.answer === "skip" ? [other] : []
  );

/** A row answered "Não criar" on its duplicate: it is never sent, whatever a later read finds. */
export const isSkipped = (row: BulkRow, answers: DuplicateAnswers) =>
  !row.existing && answers[row.key]?.answer === "skip";

/** A row the person left out (T243): skipped with no duplicate answered, so a "skip" all the same. */
export const isLeftOut = (row: BulkRow, answers: DuplicateAnswers) =>
  isSkipped(row, answers) && answers[row.key]!.of === null;

/**
 * The join of the text before the first heading (T243 V1): ONE value, held by the panel and passed
 * back here; every sentence about the lead reads `leadOf`, never a flag of the panel's own.
 */
export interface LeadState {
  /** The row the person joined the lead to, by key; null while it is not joined. */
  pin: string | null;
  /**
   * The row whose join was undone because it stopped being created (left out, "Não criar", a written
   * part answers it), by key: said while that row stays out; once it is back the join is NOT made
   * again by itself, and nothing more is said.
   */
  undone: string | null;
}

export const leadApart: LeadState = { pin: null, undone: null };

/**
 * What the person decided on the rows (T243 V1): their answers on duplicates and leave-outs, the
 * rows whose "Não criar" went with its anchor (row key → the anchor's key), and the lead's join.
 */
export interface PasteChoices {
  answers: Readonly<Record<string, FrozenAnswer>>;
  released: Readonly<Record<string, string>>;
  lead: LeadState;
}

export const noChoices: PasteChoices = { answers: {}, released: {}, lead: leadApart };

/** The model's input for this state's join: `bulkRows({ ...input, ...leadInput(lead) })`. */
export const leadInput = (lead: LeadState) => ({ joinLead: lead.pin !== null, leadKey: lead.pin });

/** "Juntar" (R2): the join pinned to the first row that will be created; nothing to join, no pin. */
export function joinLeadTo(input: BulkInput): LeadState {
  const pin = leadCandidate(input);
  return pin === null ? leadApart : { pin, undone: null };
}

/**
 * Another split of the text (a heading-level switch) or a new paste: the rows are others (T243 r3b,
 * m1). Every choice goes with the old split, as the join does (V1): the answers, the leave-outs and
 * the released rows, so nothing frozen names a row the new split does not have (a key can survive a
 * switch while the row it repeated does not). The panel drops the typed numbers with it. The switch
 * is offered only while nothing was attempted, so no saved row is behind it.
 */
export const atNewSplit = (): PasteChoices => noChoices;

/**
 * One answer on a row, set or taken back (T243 R1, R2, R4, V1, V2): a row that stops being created
 * drops the answers anchored on it, a "Não criar" as much as a leave-out (each released row says
 * why, and is asked again against the anchor it has now); a join made to it is undone; taking a row
 * back after an attempt opens it again for "Tentar de novo" (`opened`, the rows kept by a save to
 * open). The join is never made again by itself.
 */
export function answerRow(
  choices: PasteChoices,
  row: Pick<BulkRow, "key">,
  next: FrozenAnswer | null,
  statuses: Readonly<Record<string, RowStatus>> = {}
): { choices: PasteChoices; opened: string[] } {
  const change = setAnswer(choices.answers, row, next);
  const released: Record<string, string> = { ...choices.released };
  delete released[row.key];
  // T243 r3b, M1: a row that will be created again ("Criar aqui mesmo assim", "Incluir de novo")
  // released nothing: its released rows are ordinary repeats again, with no answer (asked again).
  if (next?.answer !== "skip")
    for (const [key, anchor] of Object.entries(released))
      if (anchor === row.key) delete released[key];
  for (const key of change.released) released[key] = row.key;
  const lead: LeadState =
    next?.answer === "skip" && choices.lead.pin === row.key
      ? { pin: null, undone: row.key }
      : next === null && choices.lead.undone === row.key
        ? leadApart
        : choices.lead;
  const opened = [...change.released, ...(next === null ? [row.key] : [])].filter(
    (key) => statuses[key]?.kind === "kept"
  );
  return { choices: { answers: change.answers, released, lead }, opened };
}

/**
 * The join as the rows now stand (V1), whatever moved them (an answer, the parts read again): a pin
 * whose row no longer takes the lead is undone, and an undone row that is back says nothing more.
 * The panel passes its state through this on every read; the rows were made from `lead` itself.
 */
export function settleLead(lead: LeadState, rows: readonly BulkRow[]): LeadState {
  if (lead.pin !== null && !rows.some((row) => row.key === lead.pin && row.leadJoined))
    return { pin: null, undone: lead.pin };
  if (lead.undone !== null && rows.some((row) => row.key === lead.undone && row.joinable))
    return leadApart;
  return lead;
}

/** Why a join was undone: the row is left out, answered "Não criar", or a written part answers it. */
export type LeadUndoneWhy = "leftOut" | "skipped" | "written";

/** What the screen says of the lead (V1), read from the rows the model made with this state. */
export type LeadView =
  | { kind: "none" }
  | { kind: "joined"; row: BulkRow }
  | { kind: "undone"; row: BulkRow | null; why: LeadUndoneWhy }
  /** Not joined: `candidate` is the row "Juntar" would join it to, null when there is none. */
  | { kind: "apart"; candidate: BulkRow | null };

export function leadOf(
  lead: LeadState,
  rows: readonly BulkRow[],
  answers: DuplicateAnswers,
  hasLead: boolean
): LeadView {
  if (!hasLead) return { kind: "none" };
  const joined = rows.find((row) => row.leadJoined);
  if (joined) return { kind: "joined", row: joined };
  const settled = settleLead(lead, rows);
  if (settled.undone !== null) {
    const row = rows.find((each) => each.key === settled.undone) ?? null;
    const why: LeadUndoneWhy =
      row === null || row.existing
        ? "written"
        : answers[row.key]?.answer === "skip" && answers[row.key]!.of !== null
          ? "skipped"
          : isLeftOut(row, answers)
            ? "leftOut"
            : "skipped";
    return { kind: "undone", row, why };
  }
  return {
    kind: "apart",
    candidate: rows.find((row) => row.joinable && !row.existing) ?? null
  };
}

/**
 * The anchor whose leave-out or "Não criar" released this row's "Não criar" (R1 c, V2): said on the
 * row while it is open and not left out, also while it is still a repeat of another row (it is asked
 * again, against its new anchor, never answered for the person). Null when nothing was released.
 * T243 r3b, M1: read from the state as it is now, never remembered: the line says the anchor will
 * not be created, so it is shown only while that is true (the anchor is answered "Não criar" or left
 * out, and no written part answers it) and while the row has no answer of its own.
 */
export function releasedBy(
  choices: PasteChoices,
  rows: readonly BulkRow[],
  row: BulkRow
): BulkRow | null {
  const anchor = choices.released[row.key];
  if (anchor === undefined || choices.answers[row.key] !== undefined) return null;
  const named = rows.find((each) => each.key === anchor) ?? null;
  return named !== null && isSkipped(named, choices.answers) ? named : null;
}

/**
 * The numbers left free (T243 r3b, point 6): a pasted row that will not be created (left out,
 * "Não criar", kept out by a save) whose number no written part and no row to be created holds,
 * below a number that will be created: the numbers created skip it ("13, 15 e 16"), so the screen
 * names it ("o 14 fica livre") instead of leaving a silent hole. No number moves: an act on one row
 * never changes another row's number. By row key, the number as the row holds it.
 */
export function freedNumbers(input: BulkInput, rows: readonly BulkRow[]): Map<string, string> {
  const layout = layoutOf(input);
  const freed = new Map<string, string>();
  if (!layout.numbered) return freed;
  const notCreated = (row: BulkRow) =>
    row.existing === null && input.skipped?.has(row.key) === true;
  const created = rows.filter((row) => row.existing === null && !notCreated(row));
  const held = new Set([
    ...layout.writtenValues,
    ...created.flatMap((row) => {
      const value = layout.valueOf(row.number);
      return value === undefined ? [] : [value];
    })
  ]);
  // In a book with two sequences ("I" beside "1") a number is compared within its own sequence.
  const family = (number: PartNumber) => (layout.mixed ? number.style === "arabic" : true);
  const createdNumbers = created
    .map((row) => parsePartNumber(row.number))
    .filter((number): number is PartNumber => number !== null);
  for (const row of rows) {
    if (!notCreated(row) || row.number === null) continue;
    const value = layout.valueOf(row.number);
    const own = parsePartNumber(row.number);
    if (value === undefined || own === null || held.has(value)) continue;
    if (createdNumbers.some((other) => family(other) === family(own) && other.value > own.value))
      freed.set(row.key, row.number);
  }
  return freed;
}

export type BulkApi = {
  ingestion: Pick<Window["app"]["ingestion"], "createManual" | "process">;
};

export interface BulkSaveResult {
  statuses: Record<string, RowStatus>;
  /** The rows created now: the one `process` call names these. */
  created: string[];
  /** The notes were asked for (`process`), and whether that call failed. */
  processed: "none" | "queued" | "failed";
}

/** The descriptor of one row: the part composer's prefill (parent, inherited fields), its number, title and pages. */
export function rowDescriptor(
  container: PartContainer,
  parts: readonly SiblingPart[],
  row: BulkRow
) {
  const kind = partKindOf(container.type)!;
  const context = buildPartContext(container, parts);
  const numberField = numberFieldOf(kind);
  // The context's pages are the previous part's; a pasted part carries only its own.
  const rest = Object.fromEntries(
    Object.entries(context.values).filter(([name]) => name !== "pageStart" && name !== "pageEnd")
  );
  const values: FormValues = {
    ...rest,
    title: row.title,
    ...(numberField ? { [numberField]: row.number ?? "" } : {}),
    ...(row.pages
      ? { pageStart: row.pages.start, ...(row.pages.end ? { pageEnd: row.pages.end } : {}) }
      : {})
  };
  const provenance = {
    ...Object.fromEntries(
      Object.entries(context.provenance).filter(
        ([name]) => name !== "pageStart" && name !== "pageEnd"
      )
    ),
    // The title, the number and the pages come from the text or the plan, not from typing.
    title: { source: "extracted" as const },
    ...(numberField && row.number ? { [numberField]: { source: "extracted" as const } } : {}),
    ...(row.pages
      ? {
          pageStart: { source: "extracted" as const },
          ...(row.pages.end ? { pageEnd: { source: "extracted" as const } } : {})
        }
      : {})
  };
  return buildDescriptor(kind, values, null, provenance);
}

/** A row still to save: not created, not kept, not answered by a written part. */
export const isOpen = (row: BulkRow, status: RowStatus | undefined) =>
  !row.existing && status?.kind !== "saved" && status?.kind !== "kept";

/**
 * The save scheme A4 kept (scheme 1; the count is in the card's report): each row saved as its own
 * part with the import-only plan (no AI stage), one after the other, the first stop ending the run;
 * then, unless the mode stores only, one `ingestion.process` on the rows created now, with the
 * mode's plan, `missing_stages`, scope `source_only`.
 *
 * Duplicates (K1): the preview found them before this runs (`findDuplicates`) and the person
 * answered there, so nothing stops mid-run for one. A row answered "Não criar" is never sent (it
 * reads "não criado"); every other row is sent as a new source (`version`, the composer's default).
 * As the single composer does, a result main marks `duplicate` under `version` was STORED (a new
 * source beside the one with the same text): it is saved, created, processed and counted. The bulk
 * never sends `update` (it would rewrite another object's descriptor) nor `ignore` (main would keep
 * the other one silently). Nothing here reads or writes a composer draft.
 */
export async function saveBulk(
  api: BulkApi,
  input: {
    container: PartContainer;
    parts: readonly SiblingPart[];
    rows: readonly BulkRow[];
    mode: ImportMode;
    statuses: Readonly<Record<string, RowStatus>>;
    found?: DuplicateFindings;
    answers?: DuplicateAnswers;
  },
  onStatus: (key: string, status: RowStatus) => void = () => undefined
): Promise<BulkSaveResult> {
  const statuses: Record<string, RowStatus> = { ...input.statuses };
  const set = (key: string, status: RowStatus) => {
    statuses[key] = status;
    onStatus(key, status);
  };
  // The answers carry the duplicate each one answered (L1); `found` is the preview's, kept for callers.
  const answers = input.answers ?? {};
  const storeOnly: ProcessingPlanRequest = planOfMode("storeOnly");
  const created: string[] = [];
  for (const row of input.rows) {
    const before = statuses[row.key];
    if (!isOpen(row, before)) continue;
    if (isSkipped(row, answers)) {
      const of = answers[row.key]?.of;
      set(row.key, { kind: "kept", id: of?.kind === "library" ? of.found.id : null });
      continue;
    }
    const descriptor = rowDescriptor(input.container, input.parts, row);
    if (!descriptor.success) {
      set(row.key, { kind: "failed", reason: "errors.common.validationFailed" });
      break;
    }
    set(row.key, { kind: "saving" });
    let result: IngestionResult;
    try {
      result = await api.ingestion.createManual({
        descriptor: descriptor.data,
        content: row.text,
        duplicatePolicy: "version",
        processingPlan: storeOnly
      });
    } catch (error) {
      set(row.key, { kind: "failed", reason: errorMessageKey(error) });
      break;
    }
    // Under `version` main stores a new source even when `duplicate` says the text existed (D46).
    set(row.key, { kind: "saved", id: result.sourceItemId });
    created.push(result.sourceItemId);
  }
  // The rows after a stop wait as they were: "Tentar de novo" sends them.
  let processed: BulkSaveResult["processed"] = "none";
  if (input.mode !== "storeOnly" && created.length > 0) {
    try {
      await api.ingestion.process({
        plan: { ...planOfMode(input.mode), targetSourceItemIds: created, scope: "source_only" },
        runKind: "missing_stages",
        trigger: "interactive_import"
      });
      processed = "queued";
    } catch {
      processed = "failed";
    }
  }
  return { statuses, created, processed };
}

/**
 * What the rows come to: to create (rows answered "Não criar" left out), created, not created,
 * still open, the first stopped one, the clashes.
 */
export function bulkTally(
  rows: readonly BulkRow[],
  statuses: Readonly<Record<string, RowStatus>>,
  found: DuplicateFindings = {},
  answers: DuplicateAnswers = {}
) {
  // A row this paste saved stays counted after the list reads it back as a written part.
  const answered = rows.filter((row) => !row.existing || statuses[row.key] !== undefined);
  const skipped = answered.filter(
    (row) => statuses[row.key]?.kind === "kept" || isSkipped(row, answers)
  );
  const toCreate = answered.filter((row) => !skipped.includes(row));
  const saved = toCreate.filter((row) => statuses[row.key]?.kind === "saved");
  const stopped = toCreate.find((row) => statuses[row.key]?.kind === "failed") ?? null;
  const missing = toCreate.filter((row) => isOpen(row, statuses[row.key]));
  const clashes = toCreate.filter((row) => row.clash !== null && isOpen(row, statuses[row.key]));
  const duplicates = answered.filter(
    (row) => isOpen(row, statuses[row.key]) && duplicateOf(row, found, answers) !== null
  );
  return { toCreate, saved, kept: skipped, stopped, missing, clashes, duplicates };
}
