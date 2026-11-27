import { Fragment, useEffect, useId, useState } from "react";
import { formatObjectAddress } from "@app/domain";
import type { Translator } from "@app/i18n";

import { graphTopicTokenName } from "../../../components/graph/graph-tokens";
import { topicHueIndices } from "../../../components/graph/topic-hue";
import { useTopicHues } from "../../../components/graph/topic-hue-store";
import { ObjectKindGlyph, objectKindTextClass } from "../../../components/ui/glyphs";
import { AddFirstSourceButton } from "../../../components/ui/add-first-source-button";
import { ErrorState } from "../../../components/ui/error-state";
import { Kbd } from "../../../components/ui/kbd";
import { LoadingState, Skeleton } from "../../../components/ui/skeleton";
import { nodeNotes } from "../../../components/topics/topic-navigation";
import { cn } from "../../../lib/cn";
import { destinationRoots } from "../../destinations";
import { navigatorIsEmpty } from "../../NavigatorHost";
import type { PanelProps } from "../../PanelStack";
import type { NavigatorTree } from "../../shell-stores";
import { useNavigatorTree } from "../../use-shell-data";
import { useAddSource } from "../../workspace-bridge";
import { WrappedLabel } from "./FittedLabel";

/**
 * Explore's root surface (design record 7.2, 8 rule 7): what the stack shows when no panel is open.
 * It replaces the Wiki screen. In an empty library it leads with the first source (words, the one
 * button) and then teaches the three keys; otherwise it shows the areas overview, the top level of the tree as cards that open beside.
 * It reads the same top level the navigator host reads (one shared store) and frames itself with
 * the four states, since the stack's frame draws only panels.
 */

export const kind = "destination-explore";

export function match(address: string): boolean {
  return address === destinationRoots.explore;
}

/** The stack names a root by its destination. */
export function title(): string {
  return "";
}

/** Explore's root has no compact form: where it would be the previous panel it is a spine. */
export const compact = false;

const count = (t: Translator, value: number) => new Intl.NumberFormat(t.locale).format(value);

/**
 * The words under an area's name: its notes (as Home and the Map count them, T233 round 3) and its
 * subtopics.
 */
export function areaFacts(
  t: Translator,
  area: { items: number; noteItems?: number | undefined; children: number }
): string[] {
  const notes = nodeNotes(area);
  const parts = [
    notes === 1
      ? t("topics.page.counts.notesOne")
      : t("topics.page.counts.notes", { values: { count: count(t, notes) } })
  ];
  if (area.children > 0)
    parts.push(
      area.children === 1
        ? t("topics.page.counts.subtopicsOne")
        : t("topics.page.counts.subtopics", { values: { count: count(t, area.children) } })
    );
  return parts;
}

/** The three keys; the list is named by the heading that stands over it (`labelledBy`). */
function Keys({ t, labelledBy }: { t: Translator; labelledBy: string }) {
  const rows: [string, string][] = [
    ["↵", t("explore.root.keyOpen")],
    [t("explore.root.keySpace"), t("explore.root.keyPeek")],
    ["⌘W", t("explore.root.keyClose")]
  ];
  return (
    <ul
      aria-labelledby={labelledBy}
      className="m-0 grid max-w-(--measure) list-none gap-0 p-0 text-sm text-secondary-foreground"
    >
      {rows.map(([key, what]) => (
        <li key={key} className="flex items-center gap-3 border-t border-border py-2 last:border-b">
          <span className="w-16 shrink-0">
            {/* One size for the three caps: a symbol (↵, ⌘W) draws small at 12 px, so all three step up to 14 px. */}
            <Kbd className="h-6 min-w-8 px-1.5 text-sm">{key}</Kbd>
          </span>
          <span>{what}</span>
        </li>
      ))}
    </ul>
  );
}

export function Nothing({ t }: { t: Translator }) {
  const onAddSource = useAddSource();
  const keysId = useId();
  // An empty library leads with its first step: what to do, the one button, and only then the keys
  // that matter once there is something to open (review of the seventh reading).
  return (
    <div className="grid max-w-(--measure) gap-5">
      <h2 className="m-0 font-reading text-2xl font-semibold text-foreground [text-wrap:balance]">
        {t("explore.root.emptyHeadline")}
      </h2>
      <p className="m-0 text-sm leading-6 text-secondary-foreground [text-wrap:pretty]">
        {t("explore.root.emptyBody")}
      </p>
      {onAddSource ? (
        <div>
          <AddFirstSourceButton t={t} onClick={onAddSource} />
        </div>
      ) : null}
      <h3 id={keysId} className="m-0 mt-3 text-xs font-semibold text-muted-foreground">
        {t("explore.root.keysHeading")}
      </h3>
      <Keys t={t} labelledBy={keysId} />
    </div>
  );
}

/** A lead's sentences, each ended by its stop: "Escolha… ao lado." and "O que… do outro." */
export function leadSentences(text: string): string[] {
  return text
    .split(/(?<=[.!?])\s+/u)
    .map((sentence) => sentence.trim())
    .filter((sentence) => sentence !== "");
}

/**
 * The areas as cards, in the tree's own order: the navigator beside lists the same topics, and two
 * lists of the same names in two orders make the eye hunt (gate U2, 11-17). The Map sorts by size
 * (design record 7.5); the tree and these cards keep the order the tree gives.
 */
export function Areas({
  t,
  tree,
  unplaced = null,
  onOpen
}: {
  t: Translator;
  tree: NavigatorTree;
  /** The first notes with no place (`useUnplacedNotes`); null while they load. */
  unplaced?: readonly UnplacedNote[] | null;
  onOpen: PanelProps["onOpen"];
}) {
  // Each area's own hue from the one hue map (finding 1).
  useTopicHues();
  const hueOf = topicHueIndices(
    tree.topics.map((area) => ({ id: area.id, parentId: null, title: area.title }))
  );
  return (
    <section aria-labelledby="explore-areas" className="grid gap-5">
      <header className="grid max-w-(--measure) gap-1">
        <h2
          id="explore-areas"
          className="m-0 font-reading text-2xl font-semibold text-foreground [text-wrap:balance]"
        >
          {t("explore.root.areasTitle")}
        </h2>
        {/* One sentence a line, each at the reading measure: balancing the whole lead wrapped it
            at about 300 px over the wide grid, breaking after "O que" (gate U2, fifth reading). */}
        <p className="m-0 text-sm leading-6 text-secondary-foreground">
          {leadSentences(t("explore.root.areasLead")).map((sentence, at) => (
            <Fragment key={sentence}>
              {at > 0 ? " " : null}
              <span className="block [text-wrap:pretty]">{sentence}</span>
            </Fragment>
          ))}
        </p>
      </header>
      <ul className="m-0 grid list-none grid-cols-[repeat(auto-fill,minmax(14rem,1fr))] gap-3 p-0">
        {tree.topics.map((area) => {
          const name = area.title ?? t("topics.navigator.unnamed");
          const hue = hueOf.get(area.id);
          return (
            <li key={area.id} className="min-w-0">
              <button
                type="button"
                title={name}
                aria-label={t("workspace.navigator.rowLabel", {
                  values: { title: name, count: count(t, nodeNotes(area)) }
                })}
                onClick={() => onOpen(formatObjectAddress({ kind: "topic", id: area.id }))}
                className={cn(
                  "grid h-full w-full min-w-0 content-start gap-2 rounded-lg border border-border bg-surface p-4 text-left",
                  "transition-colors hover:border-border-strong hover:bg-surface-hover",
                  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                )}
              >
                <span className="flex items-start gap-2">
                  {/* The topic's own hue on its mark (ruling 1), never on its words. */}
                  <span
                    data-topic-hue={hue === undefined ? undefined : hue + 1}
                    className={cn(
                      "mt-1 inline-flex",
                      hue === undefined && objectKindTextClass.topic
                    )}
                    style={
                      hue === undefined ? undefined : { color: `var(${graphTopicTokenName(hue)})` }
                    }
                  >
                    <ObjectKindGlyph kind="topic" size={16} />
                  </span>
                  {/* Whole words on up to three lines: a long name never ends inside a word. */}
                  <WrappedLabel
                    text={name}
                    maxLines={3}
                    className={cn(
                      "text-base font-semibold text-foreground",
                      area.title === null && "text-muted-foreground italic"
                    )}
                  />
                </span>
                <span className="pl-6 text-xs text-secondary-foreground tabular-nums">
                  {areaFacts(t, area).join(" · ")}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      {tree.unsortedNotes > 0 ? (
        <Unplaced t={t} count={tree.unsortedNotes} notes={unplaced} onOpen={onOpen} />
      ) : null}
    </section>
  );
}

/** Up to this many notes with no place are listed on Explore's root; the rest are counted. */
export const unplacedListMax = 8;

/** A note with no place, as Explore's root lists it. */
export interface UnplacedNote {
  id: string;
  title: string;
}

/**
 * The notes with no place (T233 round 3): the current notes whose primary placement is the tree's
 * root, the number Home, the Map's Árvore and the navigator print as "Sem lugar". Listed here, the
 * first few by name, each opening beside, so every "sem lugar" link of the app lands on the notes it
 * counts (Home's opens Explore). The sources with no place keep their own list in the Library.
 */
function Unplaced({
  t,
  count: total,
  notes,
  onOpen
}: {
  t: Translator;
  count: number;
  notes: readonly UnplacedNote[] | null;
  onOpen: PanelProps["onOpen"];
}) {
  const headingId = useId();
  const words = t(
    total === 1 ? "workspace.navigator.unsortedOne" : "workspace.navigator.unsortedMany",
    { values: { count: count(t, total) } }
  );
  const shown = notes ?? [];
  const more = notes === null ? 0 : Math.max(0, total - shown.length);
  return (
    <section
      aria-labelledby={headingId}
      data-explore-unplaced=""
      // The rule spans the cards' width, the words keep the reading measure.
      className="grid gap-2 border-t border-border pt-4 [&>*]:max-w-(--measure)"
    >
      <h3 id={headingId} className="m-0 text-sm font-semibold text-foreground">
        {words}
      </h3>
      <p className="m-0 text-xs text-secondary-foreground">{t("explore.root.unplacedLead")}</p>
      {shown.length > 0 ? (
        <ul aria-labelledby={headingId} className="m-0 grid list-none gap-0.5 p-0">
          {shown.map((note) => {
            const title = note.title === "" ? t("topics.navigator.untitled") : note.title;
            return (
              <li key={note.id} className="min-w-0">
                <button
                  type="button"
                  title={title}
                  onClick={() => onOpen(formatObjectAddress({ kind: "note", id: note.id }))}
                  className={cn(
                    "flex w-full min-w-0 items-center gap-2 rounded-sm px-1 py-1 text-left text-sm text-foreground",
                    "hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                  )}
                >
                  <ObjectKindGlyph kind="note" className={objectKindTextClass.note} />
                  <span className="min-w-0 flex-1 truncate">{title}</span>
                </button>
              </li>
            );
          })}
        </ul>
      ) : null}
      {more > 0 ? (
        <p className="m-0 text-xs text-secondary-foreground">
          {t(more === 1 ? "explore.root.unplacedMoreOne" : "explore.root.unplacedMore", {
            values: { count: count(t, more) }
          })}
        </p>
      ) : null}
    </section>
  );
}

/** The first notes with no place, read once per count while the root is shown. */
function useUnplacedNotes(
  rootId: string | null,
  total: number,
  active: boolean
): readonly UnplacedNote[] | null {
  const [notes, setNotes] = useState<readonly UnplacedNote[] | null>(null);
  useEffect(() => {
    const app = typeof window === "undefined" ? undefined : window.app;
    if (!active || rootId === null || total === 0 || !app) return;
    let live = true;
    app.topics
      .notes({ id: rootId, scope: "direct", kind: "note", limit: unplacedListMax })
      .then((page) => {
        if (!live) return;
        setNotes(
          (page?.items ?? [])
            .filter((leaf) => leaf.kind === "note")
            .map((leaf) => ({ id: leaf.id, title: leaf.title }))
        );
      })
      .catch(() => {
        // The count stays; the names are a convenience the next read may bring.
        if (live) setNotes([]);
      });
    return () => {
      live = false;
    };
  }, [rootId, total, active]);
  return notes;
}

function Loading({ t }: { t: Translator }) {
  return (
    // The same container and grid as the areas, so the cards do not jump wider when they arrive.
    <LoadingState t={t} className="gap-5">
      <Skeleton className="h-7 w-48" />
      <Skeleton className="w-2/3 max-w-(--measure)" />
      <div className="m-0 grid grid-cols-[repeat(auto-fill,minmax(14rem,1fr))] gap-3 p-0">
        {Array.from({ length: 6 }, (_, index) => (
          <div key={index} className="grid gap-3 rounded-lg border border-border p-4">
            <Skeleton className="h-4 w-3/4" />
            <Skeleton className="w-1/2" />
          </div>
        ))}
      </div>
    </LoadingState>
  );
}

export function Component({ t, active, onState, onOpen }: PanelProps) {
  const tree = useNavigatorTree(active);
  const ready = tree.status === "ready" ? tree.value : null;
  const unplaced = useUnplacedNotes(ready?.rootId ?? null, ready?.unsortedNotes ?? 0, active);
  const state =
    tree.status === "loading"
      ? "loading"
      : tree.status === "error"
        ? "error"
        : navigatorIsEmpty(tree.value)
          ? "empty"
          : "success";
  useEffect(() => onState(state), [onState, state]);
  return (
    <div
      data-surface={kind}
      data-state={state}
      data-root=""
      className="h-full min-h-0 overflow-auto bg-surface px-8 pt-8 pb-12"
    >
      <div className="mx-auto max-w-4xl">
        {tree.status === "loading" ? <Loading t={t} /> : null}
        {tree.status === "error" ? (
          <ErrorState
            t={t}
            className="max-w-(--measure)"
            message={t("explore.root.error")}
            kept={t("explore.root.errorKept")}
            retryLabel={t("shell.actions.retry")}
            onRetry={tree.retry}
          />
        ) : null}
        {tree.status === "ready" && state === "empty" ? <Nothing t={t} /> : null}
        {tree.status === "ready" && state === "success" ? (
          <Areas t={t} tree={tree.value} unplaced={unplaced} onOpen={onOpen} />
        ) : null}
      </div>
    </div>
  );
}
