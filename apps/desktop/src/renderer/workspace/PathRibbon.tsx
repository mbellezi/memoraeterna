import { Fragment, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import {
  formatObjectAddress,
  parseObjectAddress,
  type ObjectLocateResult,
  type ObjectRef
} from "@app/domain";
import type { Translator } from "@app/i18n";

import { ObjectKindGlyph } from "../components/ui/glyphs";
import { Skeleton } from "../components/ui/skeleton";
import { useAppEvent } from "../lib/app-events";
import { cn } from "../lib/cn";
import { useObjectChanged } from "../lib/object-events";
import { ObjectLink, type ObjectOpen } from "./ObjectLink";

/**
 * The path ribbon (design record §9; D8, X2): where an object sits in the topic tree, above the
 * title of every object panel, read with no click from `objects.locate`. Each crumb opens its topic
 * beside the panel (an `ObjectLink`, so it has the hover card and the peek); the middle crumbs fold into "…" when
 * the ribbon would take more than two lines, and the root and the leaf are never cut.
 */

/** One crumb: a topic of the object's primary path. */
export interface RibbonSegment {
  /** `memora://topic/<id>`: what J3 compares with `objects.locate`. */
  address: string;
  id: string;
  /** Empty for a topic that is not named yet; the ribbon writes its own label. */
  title: string;
}

/** How the place is known: placed, tentative while a source or an answer is still being made. */
export type RibbonPlace =
  "placed" | "tentativeSource" | "tentativeQuestion" | "byCitations" | "mostCited";

const topicAddress = (ref: ObjectRef) => formatObjectAddress({ kind: "topic", id: ref.id });

/**
 * The crumbs of a located object: the topics of its primary path from the root down, without the
 * tree's untitled root (the first entry of a topic path) and without the object itself. A source
 * chain and the note at the end are not part of the tree, so they are not crumbs. A Topic page's
 * crumbs are its ancestors.
 */
export function ribbonSegments(located: ObjectLocateResult): RibbonSegment[] {
  const path = located.primaryPath;
  const own = (ref: ObjectRef) => ref.kind === located.object.kind && ref.id === located.object.id;
  return path
    .filter((ref, index) => ref.kind === "topic" && !own(ref) && !(index === 0 && ref.title === ""))
    .map((ref) => ({ address: topicAddress(ref), id: ref.id, title: ref.title }));
}

/**
 * Whether a located object has no place in the tree: no read result, or a primary path with no
 * topic but the object itself. A top-level topic (its path is the root and itself) is placed: its
 * only ancestor is the untitled root, so it has no crumbs, but it is never drawn as unsorted. Any
 * other object whose only topic is the untitled root waits for a place: the root's own items are
 * the navigator's "Sem lugar" group, and a path with no crumb would be an empty chip.
 */
export function isUnsorted(located: ObjectLocateResult | null): boolean {
  if (!located) return true;
  const { object } = located;
  if (object.kind !== "topic") return ribbonSegments(located).length === 0;
  return !located.primaryPath.some(
    (ref) => ref.kind === "topic" && !(ref.kind === object.kind && ref.id === object.id)
  );
}

/** A run of crumbs folded into the "…" button. */
export interface FoldedCrumbs {
  folded: number;
}

/**
 * The crumbs with `hidden` middle crumbs folded into one "…" entry. The first crumb (the root of
 * the shown path) and the last one (the leaf) always stay; at most every crumb between them folds.
 */
export function foldMiddle<T>(segments: readonly T[], hidden: number): (T | FoldedCrumbs)[] {
  const foldable = Math.max(0, segments.length - 2);
  const count = Math.min(Math.max(0, Math.floor(hidden)), foldable);
  if (count === 0) return [...segments];
  // Fold from the crumb just after the root, so the crumbs nearest the leaf stay readable.
  return [segments[0] as T, { folded: count }, ...segments.slice(1 + count)];
}

const isFolded = (entry: unknown): entry is FoldedCrumbs =>
  typeof entry === "object" && entry !== null && "folded" in entry;

/** The ribbon's read of `objects.locate`. */
export type Located =
  | { status: "loading" }
  | { status: "error" }
  | { status: "ready"; located: ObjectLocateResult | null };

/**
 * Reads `objects.locate` for an address. It returns the read, a retry that shows the skeleton, and
 * a quiet re-read that keeps the shown place until the new one arrives.
 */
function useLocated(address: string, active: boolean): [Located, () => void, () => void] {
  const [state, setState] = useState<Located>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!active) return undefined;
    let live = true;
    const objects = typeof window === "undefined" ? undefined : window.app?.objects;
    const read = objects
      ? objects.locate({ address })
      : Promise.reject(new Error("objects.locate is not available"));
    read
      .then((located) => {
        if (live) setState({ status: "ready", located });
      })
      .catch(() => {
        // A failed re-read keeps the place that is shown; a first read says it failed.
        if (live)
          setState((current) => (current.status === "ready" ? current : { status: "error" }));
      });
    return () => {
      live = false;
    };
  }, [address, active, attempt]);
  return [
    state,
    () => {
      setState({ status: "loading" });
      setAttempt((value) => value + 1);
    },
    () => setAttempt((value) => value + 1)
  ];
}

export interface PathRibbonProps {
  t: Translator;
  /** The object's address (an anchor is ignored: a passage sits where its source sits). */
  address: string;
  /** The previous panel's compact form: 12 px. */
  compact?: boolean;
  place?: RibbonPlace;
  /** A hidden panel listens to nothing and reads again when it is shown. */
  active?: boolean;
  /** Opens a crumb's topic beside the panel, or in it (Option-click). */
  onOpen: ObjectOpen;
  /** "Escolher lugar" on an unplaced object; absent, the ribbon only says "Sem lugar". */
  onChoosePlace?: () => void;
}

/** A clause that sits lower than the item before it has wrapped to a line of its own. */
export function clauseWrapped(previousTop: number, clauseTop: number): boolean {
  return clauseTop > previousTop + 1;
}

/**
 * Marks the trailing clause `data-wrapped` when it has wrapped to a line of its own, which hides its
 * "·" and indents it under the crumbs. The mark is taken off first so the clause is measured at the
 * width it has beside the path; it is set on the element and not in state, so it costs no render.
 */
export function settleClause(clause: ClauseBox | null): void {
  if (!clause) return;
  clause.removeAttribute("data-wrapped");
  const before = clause.previousElementSibling;
  if (before && clauseWrapped(before.offsetTop, clause.offsetTop))
    clause.setAttribute("data-wrapped", "");
}

/** The part of an element `settleClause` reads and writes. */
export interface ClauseBox {
  offsetTop: number;
  previousElementSibling: { offsetTop: number } | null;
  removeAttribute: (name: string) => void;
  setAttribute: (name: string, value: string) => void;
}

/** The ribbon's line height in px per size: two lines at most before the middle folds. */
const lineHeight = { regular: 20, compact: 16 } as const;

export function PathRibbon(props: PathRibbonProps) {
  const { address, active = true } = props;
  const parsed = parseObjectAddress(address);
  const objectAddress = parsed
    ? formatObjectAddress({ kind: parsed.kind, id: parsed.id })
    : address;
  const [located, retry, reread] = useLocated(objectAddress, active);
  // The place follows the object and every topic of its path: a renamed or moved ancestor, or a
  // tree change that places the object elsewhere, reads the place again.
  const crumbs =
    located.status === "ready" && located.located ? ribbonSegments(located.located) : [];
  useObjectChanged([objectAddress, ...crumbs.map((crumb) => crumb.address)], reread, active);
  useAppEvent("tree.changed", reread, active);
  return <PathRibbonView {...props} located={located} onRetry={retry} />;
}

/** The ribbon for a read of the place (`PathRibbon` reads it; a test passes its own). */
export function PathRibbonView({
  t,
  address,
  compact = false,
  place = "placed",
  onOpen,
  onChoosePlace,
  located,
  onRetry: retry
}: PathRibbonProps & { located: Located; onRetry: () => void }) {
  const parsed = parseObjectAddress(address);
  const segments =
    located.status === "ready" && located.located ? ribbonSegments(located.located) : [];
  const isTopic = parsed?.kind === "topic";

  // Folding: the crumb line may take two lines; past that the middle folds, one crumb at a time.
  const line = useRef<HTMLSpanElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [width, setWidth] = useState(0);
  const segmentKey = segments.map((segment) => segment.id).join(",");
  // A fallback font is wider than the interface font: the path measures again once fonts load.
  const [fonts, setFonts] = useState(0);
  useEffect(() => {
    const faces = typeof document === "undefined" ? undefined : document.fonts;
    if (!faces) return undefined;
    let live = true;
    const loaded = () => {
      if (live) setFonts((value) => value + 1);
    };
    void faces.ready.then(loaded);
    faces.addEventListener("loadingdone", loaded);
    return () => {
      live = false;
      faces.removeEventListener("loadingdone", loaded);
    };
  }, []);
  // A new width, path, size or font measures again from the whole path.
  const foldKey = `${width}|${segmentKey}|${compact ? "compact" : "regular"}|${fonts}`;
  const [fold, setFold] = useState({ key: foldKey, hidden: 0 });
  const hidden = fold.key === foldKey ? fold.hidden : 0;
  useEffect(() => {
    const node = line.current;
    if (!node || typeof ResizeObserver === "undefined") return undefined;
    const observer = new ResizeObserver(([entry]) => {
      const next = Math.round(entry?.contentRect.width ?? 0);
      setWidth((current) => (current === next ? current : next));
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [located.status]);
  useLayoutEffect(() => {
    const node = line.current;
    if (!node || expanded) return;
    const limit = 2 * (compact ? lineHeight.compact : lineHeight.regular) + 2;
    if (node.getBoundingClientRect().height > limit && hidden < segments.length - 2)
      setFold({ key: foldKey, hidden: hidden + 1 });
  }, [hidden, expanded, segments.length, compact, foldKey]);

  // The trailing clause: whether it wrapped to a line of its own (see `settleClause`).
  const clauseNode = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => settleClause(clauseNode.current as ClauseBox | null));

  const size = compact ? "text-xs leading-4" : "text-sm leading-5";
  const shell = cn(
    "mb-2 flex min-w-0 flex-wrap items-start gap-x-1 text-secondary-foreground",
    size
  );

  if (located.status === "loading")
    return (
      <nav
        aria-label={t("panelFrame.ribbon.label")}
        aria-busy="true"
        data-path-ribbon=""
        data-ribbon-state="loading"
        className={cn(shell, "h-5 items-center")}
      >
        <span className="sr-only">{t("panelFrame.ribbon.loading")}</span>
        <Skeleton className="h-3 w-40" />
      </nav>
    );

  if (located.status === "error")
    return (
      <nav
        aria-label={t("panelFrame.ribbon.label")}
        data-path-ribbon=""
        data-ribbon-state="error"
        className={shell}
      >
        <span>{t("panelFrame.ribbon.error")}</span>
        <span aria-hidden="true" className="text-muted-foreground">
          ·
        </span>
        <button
          type="button"
          onClick={retry}
          className="rounded-sm text-accent underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          {t("panelFrame.ribbon.retry")}
        </button>
      </nav>
    );

  if (located.status === "ready" && isUnsorted(located.located))
    return (
      <nav
        aria-label={t("panelFrame.ribbon.label")}
        data-path-ribbon=""
        data-ribbon-state="unsorted"
        className={shell}
      >
        <ObjectKindGlyph kind="topic" size={14} className="mt-[3px] text-muted-foreground" />
        {/* An entity is not placed by anyone: with no note under a topic, it says so, with no task. */}
        {place === "mostCited" ? (
          <span className="min-w-0 flex-1 basis-0 text-muted-foreground">
            {t("panelFrame.ribbon.mostCitedNone")}
          </span>
        ) : place === "tentativeQuestion" ? (
          // A Question being answered has no citations yet: its place comes with them (S4).
          <span className="min-w-0 flex-1 basis-0 text-secondary-foreground">
            {t("panelFrame.ribbon.tentativeQuestionNone")}
          </span>
        ) : place === "tentativeSource" ? (
          // A source still being read has no probable topic yet: its place is being chosen, which
          // "Sem lugar" (the unsorted state) read as a failure (gate U2, the interactions' first
          // reading, j1/04).
          <span className="min-w-0 flex-1 basis-0 text-secondary-foreground italic">
            {t("panelFrame.ribbon.placing")}
          </span>
        ) : (
          <span>{t("panelFrame.ribbon.unsorted")}</span>
        )}
        {onChoosePlace && place !== "mostCited" && place !== "tentativeQuestion" ? (
          <>
            <span aria-hidden="true" className="text-muted-foreground">
              ·
            </span>
            <button
              type="button"
              onClick={onChoosePlace}
              className="rounded-sm text-accent underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            >
              {t("panelFrame.ribbon.choosePlace")}
            </button>
          </>
        ) : null}
      </nav>
    );

  const tentative = place === "tentativeSource" || place === "tentativeQuestion";
  const dashed = "border-b border-dashed border-border-strong italic";
  // A placed object with no crumbs is a top-level topic: its only ancestor is the root.
  if (segments.length === 0 && !tentative)
    return (
      <nav
        aria-label={t("panelFrame.ribbon.label")}
        data-path-ribbon=""
        data-ribbon-state="placed"
        className={shell}
      >
        <ObjectKindGlyph
          kind="topic"
          size={compact ? 12 : 14}
          className={cn("text-object-topic", compact ? "mt-[2px]" : "mt-[3px]")}
        />
        <span>{t("panelFrame.ribbon.topLevel")}</span>
      </nav>
    );
  // A source whose probable topics are none of them named yet: "Lugar provável: Tópico sem nome"
  // told nothing (gate U2, the interactions' first reading, j1/05). The place is being chosen.
  if (place === "tentativeSource" && segments.every((entry) => entry.title === ""))
    return (
      <nav
        aria-label={t("panelFrame.ribbon.label")}
        data-path-ribbon=""
        data-ribbon-state="tentative"
        className={shell}
      >
        <ObjectKindGlyph kind="topic" size={14} className="mt-[3px] text-muted-foreground" />
        <span className="min-w-0 flex-1 basis-0 text-secondary-foreground italic">
          {t("panelFrame.ribbon.placing")}
        </span>
      </nav>
    );
  const clause =
    place === "tentativeSource"
      ? t("panelFrame.ribbon.tentativeSource")
      : place === "tentativeQuestion"
        ? t("panelFrame.ribbon.tentativeQuestion")
        : place === "byCitations"
          ? t("panelFrame.ribbon.placedByCitations")
          : null;

  const shown = expanded ? segments : foldMiddle(segments, hidden);
  // A separator belongs to the crumb before it ("Microbiology ›" is one item that never breaks), so
  // a line that wraps always starts with a crumb's name, never with a lone "›".
  const joined = (entry: (typeof shown)[number], index: number, crumb: ReactNode) => {
    const key = isFolded(entry) ? "folded" : entry.id;
    if (index === shown.length - 1) return <Fragment key={key}>{crumb}</Fragment>;
    // The separator follows the crumb's last word on its line, bound to it by a no-break space,
    // even when a long crumb wraps ("Esquecimento e retenção / da memória ›").
    return (
      <span key={key} className="max-w-full">
        {crumb}
        <span aria-hidden="true" className="text-muted-foreground">
          {"\u00a0›"}
        </span>
      </span>
    );
  };
  const crumbs = shown.map((entry, index) => {
    if (isFolded(entry))
      return joined(
        entry,
        index,
        <button
          type="button"
          aria-label={t("panelFrame.ribbon.expand")}
          title={t("panelFrame.ribbon.expand")}
          onClick={() => setExpanded(true)}
          className={cn(
            "rounded-sm px-0.5 hover:text-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent",
            tentative && dashed
          )}
        >
          …
        </button>
      );
    const last = index === shown.length - 1;
    const leaf = !isTopic && last;
    // A topic the Gardener has not named yet: where it sits is still being chosen.
    const label = entry.title === "" ? t("panelFrame.ribbon.placing") : entry.title;
    return joined(
      entry,
      index,
      <ObjectLink
        t={t}
        address={entry.address}
        onOpen={onOpen}
        appearance="bare"
        data-segment={entry.address}
        aria-current={leaf ? "location" : undefined}
        className={cn(
          "max-w-full text-left [overflow-wrap:anywhere] underline-offset-[3px] hover:text-accent hover:underline",
          // The leaf is where the object sits ("aqui"): the charts' "aqui" is the accent, so the ribbon's is
          // too (design record 5.6); --accent holds 4.5:1 on every surface in both themes.
          leaf && "font-semibold text-accent",
          entry.title === "" && "italic",
          tentative && dashed
        )}
      >
        {label}
      </ObjectLink>
    );
  });

  const others = located.status === "ready" ? (located.located?.alsoIn ?? []) : [];
  const otherCount = located.status === "ready" ? (located.located?.counts.alsoIn ?? 0) : 0;
  // The previous panel keeps to the place itself: where else an entity is cited is the top panel's.
  const first = compact && place === "mostCited" ? undefined : others[0];
  return (
    <nav
      aria-label={t("panelFrame.ribbon.label")}
      data-path-ribbon=""
      data-ribbon-state={tentative ? "tentative" : "placed"}
      className={cn("mb-2 min-w-0 max-w-(--measure)", size)}
    >
      <span ref={line} className="flex min-w-0 items-start gap-x-1 text-secondary-foreground">
        <ObjectKindGlyph
          kind="topic"
          size={compact ? 12 : 14}
          className={cn("mr-0.5 flex-none text-object-topic", compact ? "mt-[2px]" : "mt-[3px]")}
        />
        {/* The glyph keeps its column and the path wraps beside it, a hanging indent as the
            context panel's path lines have: a crumb too long for the glyph's line never leaves the
            glyph alone above it (gate U2, sixth reading, the compact topic panel). */}
        <span data-ribbon-path="" className="flex min-w-0 flex-1 flex-wrap items-start gap-x-1">
          {tentative ? (
            <span className="text-muted-foreground">{t("panelFrame.ribbon.tentative")}</span>
          ) : place === "mostCited" ? (
            // An entity sits where most of its notes are: its ribbon says so before the path.
            <span className="text-muted-foreground">{t("panelFrame.ribbon.mostCited")}</span>
          ) : null}
          {crumbs}
          {clause ? (
            // A trailing clause wraps whole, and its "·" travels with it: when the clause has
            // wrapped to a line of its own, `settleClause` marks it and the dot goes, so no line
            // ever starts or ends with a separator (design record 9). It lines up under the crumbs.
            <span
              ref={clauseNode}
              data-ribbon-clause=""
              className="group/clause whitespace-normal text-muted-foreground [text-wrap:pretty]"
            >
              <span aria-hidden="true" className="group-data-[wrapped]/clause:hidden">
                ·&nbsp;
              </span>
              {clause}
            </span>
          ) : null}
        </span>
      </span>
      {first ? (
        <span
          className={cn(
            "block text-muted-foreground [text-wrap:pretty]",
            compact ? "text-xs leading-4" : "text-xs leading-5"
          )}
        >
          {t("panelFrame.ribbon.alsoIn")}{" "}
          <ObjectLink
            t={t}
            address={topicAddress(first)}
            onOpen={onOpen}
            appearance="bare"
            data-also-in={topicAddress(first)}
            className="text-secondary-foreground underline-offset-[3px] hover:text-accent hover:underline"
          >
            {first.title === "" ? t("panelFrame.ribbon.untitled") : first.title}
          </ObjectLink>
          {otherCount > 1 ? (
            <> {t("panelFrame.ribbon.andMore", { values: { count: otherCount - 1 } })}</>
          ) : null}
        </span>
      ) : null}
    </nav>
  );
}
