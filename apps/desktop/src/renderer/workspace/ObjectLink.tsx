import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentPropsWithoutRef,
  type MouseEvent,
  type ReactNode,
  type RefObject
} from "react";
import { ArrowRight } from "lucide-react";
import { Slot } from "radix-ui";
import { parseObjectAddress, type ObjectKind } from "@app/domain";
import type { Translator } from "@app/i18n";

import { ObjectKindGlyph, objectKindTextClass } from "../components/ui/glyphs";
import { ErrorState } from "../components/ui/error-state";
import { HoverCard, HoverCardContent, HoverCardTrigger } from "../components/ui/hover-card";
import { Kbd } from "../components/ui/kbd";
import { LoadingState, Skeleton } from "../components/ui/skeleton";
import { cn } from "../lib/cn";
import { useObjectChanged } from "../lib/object-events";
import {
  anchorsPassage,
  cardPlacement,
  cardRun,
  marginOccupiedAttribute,
  countKey,
  isRelationLink,
  kindWordKeys,
  noteRelationOf,
  placeOf,
  previewCounts,
  cardBeside,
  cardEdgePx,
  relationCardBox,
  relationCardWidthRem,
  surfaceState,
  titleOf,
  type CardPlacement,
  type PreviewState
} from "./ObjectLinkModel";
import { PlaceText } from "./PlaceText";
import { RelationCardRead, type ReadRelationDetail } from "./RelationCard";
import { previewBatcher, type PreviewBatcher, type PreviewResult } from "./preview-batcher";

/**
 * The object link (D15, design record §10.1): every place that points at an object (a Markdown
 * `memora://` link, a path crumb, a row that says where something is) is one `ObjectLink`. A click
 * or Enter opens the object beside the panel that holds the link, Option-click in it; the hover
 * card opens after 300 ms of hover or of keyboard focus, stays while the pointer is on it, closes
 * with Esc and never traps focus; Space peeks (quick-look reads the `data-quick-look` attribute).
 * A citation chip or a relation row of the context panel is not an `ObjectLink` and shows no card.
 */

export interface ObjectOpenOptions {
  /** Option-click and Option-Enter: open in this panel, not beside it. */
  replace?: boolean;
}
export type ObjectOpen = (address: string, options?: ObjectOpenOptions) => void;

interface ObjectLinkContextValue {
  t: Translator;
  onOpen: ObjectOpen;
}

const ObjectLinkContext = createContext<ObjectLinkContextValue | null>(null);

/** What a link needs from the panel around it: the translator and where "open beside" goes. */
export function ObjectLinkProvider({
  t,
  onOpen,
  children
}: ObjectLinkContextValue & { children: ReactNode }) {
  return <ObjectLinkContext.Provider value={{ t, onOpen }}>{children}</ObjectLinkContext.Provider>;
}

export function useObjectLinkContext(): ObjectLinkContextValue | null {
  return useContext(ObjectLinkContext);
}

// ---------------------------------------------------------------------------------------------
// The read behind the card and the sheet.

export interface ObjectPreview {
  state: PreviewState;
  /** The state answers the address asked for; false while the next object's read is on its way. */
  current: boolean;
  retry: () => void;
}

const toState = (result: PreviewResult): PreviewState =>
  result.status === "ready" ? { status: "ready", item: result.item } : { status: "missing" };

/**
 * Reads an address through the batcher while `enabled`, and again when the object changes (the
 * bus's `object.changed`; no timer). A new address keeps the last answer on screen, marked not
 * `current`, until its own arrives, so peeking from row to row does not blink.
 */
export function useObjectPreview(
  address: string,
  enabled: boolean,
  batcher?: PreviewBatcher
): ObjectPreview {
  const [held, setHeld] = useState<{ address: string; state: PreviewState } | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!enabled) return undefined;
    let live = true;
    // The first read of an address may share a call already on its way; a re-read after a change
    // (or a retry) must not, since that call may have read before the commit.
    (batcher ?? previewBatcher())
      .request(address, attempt > 0 ? { fresh: true } : undefined)
      .then((result) => {
        if (live) setHeld({ address, state: toState(result) });
      })
      .catch(() => {
        // A failed re-read keeps what is shown; a first read says it failed.
        if (live)
          setHeld((current) =>
            current?.address === address && current.state.status === "ready"
              ? current
              : { address, state: { status: "error" } }
          );
      });
    return () => {
      live = false;
    };
  }, [address, enabled, attempt, batcher]);
  useObjectChanged([address], () => setAttempt((value) => value + 1), enabled);
  return {
    state: held?.state ?? { status: "loading" },
    current: held?.address === address,
    retry: () => {
      setHeld(null);
      setAttempt((value) => value + 1);
    }
  };
}

// ---------------------------------------------------------------------------------------------
// The card.

export { PlaceText };

/** The skeleton in the shape of the card, so it keeps its size when the object arrives. */
function CardSkeleton() {
  return (
    <div className="grid gap-3" data-card-skeleton="">
      <Skeleton className="h-3 w-24" />
      <Skeleton className="h-5 w-4/5" />
      <Skeleton className="h-3 w-3/5" />
      <div className="grid gap-2">
        <Skeleton className="h-3 w-full" />
        <Skeleton className="h-3 w-full" />
        <Skeleton className="h-3 w-2/3" />
      </div>
    </div>
  );
}

/**
 * What the card shows of an object: its kind, title and place, the first lines of its text (the
 * anchored passage when the address has one), its counts and the two keys. It carries its own
 * `data-surface` and `data-state`.
 */
export function ObjectCard({
  t,
  address,
  preview
}: {
  t: Translator;
  address: string;
  preview: Pick<ObjectPreview, "state" | "retry">;
}) {
  const { state, retry } = preview;
  const surface = surfaceState(state);
  const parsed = parseObjectAddress(address);
  const kind: ObjectKind = state.status === "ready" ? state.item.kind : (parsed?.kind ?? "note");
  const relation = isRelationLink(address);

  let body: ReactNode;
  if (state.status === "loading") {
    body = (
      <LoadingState t={t} className="min-w-0">
        <CardSkeleton />
      </LoadingState>
    );
  } else if (state.status === "error") {
    body = (
      <ErrorState
        t={t}
        message={t("preview.card.error")}
        kept={t("preview.card.errorKept")}
        onRetry={retry}
        retryLabel={t("shell.actions.retry")}
      />
    );
  } else if (state.status === "missing") {
    body = (
      <p className="m-0 text-sm text-secondary-foreground [text-wrap:pretty]">
        {t("preview.card.missing")}
      </p>
    );
  } else {
    const { item } = state;
    const place = placeOf(item);
    const counts = previewCounts(item);
    const passage = anchorsPassage(address);
    const status =
      item.status === "retired"
        ? t("preview.card.status.retired")
        : item.status === "redirected"
          ? t("preview.card.status.redirected")
          : null;
    body = (
      <div className="grid min-w-0 gap-2.5">
        <p className="m-0 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-secondary-foreground">
          <span className="inline-flex items-center gap-1.5 font-medium">
            <ObjectKindGlyph kind={kind} size={14} className={objectKindTextClass[kind]} />
            {t(kindWordKeys[kind])}
          </span>
          {[relation ? t("preview.card.relation") : null, status].map((word) =>
            word ? (
              <span key={word} className="inline-flex gap-2 text-muted-foreground">
                <span aria-hidden="true">·</span>
                {word}
              </span>
            ) : null
          )}
        </p>
        <p
          title={titleOf(item, t(kindWordKeys[kind]))}
          className="m-0 line-clamp-2 font-reading text-base leading-snug font-semibold [overflow-wrap:anywhere]"
        >
          {titleOf(item, t(kindWordKeys[kind]))}
        </p>
        {relation ? (
          <div className="grid gap-0.5 rounded-md bg-soft px-3 py-2" data-go-to="">
            <span className="inline-flex items-center gap-1.5 text-xs text-secondary-foreground">
              <ArrowRight aria-hidden="true" className="size-3 text-muted-foreground" />
              {t("preview.card.goTo")}
            </span>
            <PlaceText
              t={t}
              path={item.kind === "topic" ? [...place, item] : place}
              className="text-sm font-semibold text-foreground [text-wrap:pretty]"
            />
          </div>
        ) : place.length > 0 ? (
          // The path opens with the topic glyph, as the ribbon and quick-look's do (gate U2, the
          // interactions' first reading: the card's path was bare text).
          <p
            data-card-path=""
            className="m-0 flex items-start gap-1.5 text-xs leading-5 text-secondary-foreground [text-wrap:pretty]"
          >
            <ObjectKindGlyph kind="topic" size={12} className="mt-1 text-object-topic" />
            <PlaceText t={t} path={place} className="min-w-0" />
          </p>
        ) : null}
        {surface === "empty" ? (
          <p className="m-0 text-sm text-secondary-foreground [text-wrap:pretty]">
            {t("preview.card.empty")}
          </p>
        ) : (
          <div className="grid gap-1">
            {passage ? (
              <span className="text-xs text-muted-foreground">{t("preview.card.passage")}</span>
            ) : null}
            <p
              className={cn(
                "m-0 line-clamp-2 font-reading text-sm leading-snug text-secondary-foreground [text-wrap:pretty]",
                passage && "italic"
              )}
            >
              {item.preview}
            </p>
          </div>
        )}
        {counts.length > 0 ? (
          <p className="m-0 text-xs text-muted-foreground">
            {counts.map((entry, index) => (
              <span key={entry.name}>
                {index > 0 ? <span aria-hidden="true"> · </span> : null}
                {t(countKey(entry, t.locale), { values: { count: entry.count } })}
              </span>
            ))}
          </p>
        ) : null}
      </div>
    );
  }

  return (
    // The card is drawn in the interface font wherever it hangs (in a portal, or inside a reading column).
    <div data-surface="object-card" data-state={surface} className="grid min-w-0 gap-3 font-sans">
      {body}
      <p className="m-0 flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-border pt-2.5 text-xs text-secondary-foreground">
        <span className="inline-flex items-center gap-1.5">
          <Kbd>↵</Kbd>
          {t("preview.card.keys.open")}
        </span>
        <span className="inline-flex items-center gap-1.5">
          <Kbd>{t("preview.quickLook.keys.space")}</Kbd>
          {t("preview.card.keys.peek")}
        </span>
      </p>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// The link.

type AnchorProps = Omit<ComponentPropsWithoutRef<"a">, "href" | "onClick" | "children">;

export interface ObjectLinkProps extends AnchorProps {
  /** `memora://<kind>/<uuid>`, with the anchors the link points at. */
  address: string;
  children: ReactNode;
  /** The panel's translator and opener; absent, the nearest `ObjectLinkProvider`'s. */
  t?: Translator;
  onOpen?: ObjectOpen;
  /**
   * `inline` (default): accent and underlined, for running text. `bare`: only the focus ring, for a
   * place that styles its own link (a path crumb); its class decides the colour, never the base.
   */
  appearance?: "inline" | "bare";
  /** False for a link that must show no card. */
  preview?: boolean;
  /**
   * The link is the one child, which is already an interactive element of its own (a row's
   * button): it takes the card's hover and focus and nothing else (no address, no click, no
   * quick-look), so nothing interactive is nested in anything interactive.
   */
  asChild?: boolean;
  /**
   * Where the card goes. A link in running text hangs it in the margin beside its text block, on
   * this side when it has room and on the other when it has not, and shows none when neither does;
   * a bare link (a crumb) hangs it beside itself.
   */
  side?: "top" | "right" | "bottom" | "left";
  /** Tests and screens: hold the card open, in place and not in a portal. */
  previewOpen?: boolean;
  portal?: boolean;
  /** Tests: the batcher the card reads through. */
  batcher?: PreviewBatcher;
  /**
   * A link into a note's relation (`#relation=`): the note it is read from, so the card's "Vai
   * para" is the other note's path as `objects.relationDetail` gives it (the card falls back to the
   * place of the note the link points at), and the read and the clock its card uses (tests, screens).
   */
  relationFrom?: string;
  readRelation?: ReadRelationDetail;
  now?: Date;
}

/**
 * The object card is `w-80` (a relation's is wider, `relationCardWidthRem`); its gap and its least
 * distance from the window edge match the primitive's.
 */
const cardWidthRem = 20;
const cardGapPx = 8;
/** The height a card is taken to have before it is drawn: a title, a path, a passage and a foot. */
const cardHeightRem = 16;
/** What a relation card is taken to measure before it is drawn: bounded by the window's room. */
const relationCardEstimateRem = 28;

/**
 * Where the card of a link in running text hangs: past the text block the link is in, so it never
 * covers the rest of the sentence. `null` when neither margin holds it.
 */
function placeInMargin(
  anchor: HTMLElement,
  prefer: "left" | "right",
  relation: boolean
): CardPlacement | null {
  const viewportWidth = document.documentElement.clientWidth || window.innerWidth;
  // Without a layout (a test DOM) there is nothing to measure: the card hangs beside the link.
  if (!(viewportWidth > 0) || typeof anchor.getBoundingClientRect !== "function")
    return { side: prefer, sideOffset: cardGapPx };
  const root = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
  const block = anchor.closest("p, li, blockquote, h1, h2, h3, h4, h5, h6, [data-reading-column]");
  const link = anchor.getBoundingClientRect();
  const box = block ? block.getBoundingClientRect() : null;
  const cardWidth = relation
    ? relationCardBox({ width: viewportWidth, height: window.innerHeight }, root).width
    : cardWidthRem * root;
  const placement = cardPlacement({
    link,
    block: box,
    viewportWidth,
    cardWidth,
    gap: cardGapPx,
    edge: cardGapPx,
    prefer
  });
  // The object card shows none where no margin holds it (design record §10.1); a relation card is
  // never absent: it hangs below its link, or above it, inside the panel.
  if (placement === null)
    return relation
      ? cardBeside({ link, viewportHeight: window.innerHeight, gap: cardGapPx })
      : null;
  // What reaches into the margin on the card's side (the relation rows, Evidence) is not covered.
  const from = box ?? link;
  const span =
    placement.side === "right"
      ? { left: from.right + cardGapPx, right: from.right + cardGapPx + cardWidth }
      : { left: from.left - cardGapPx - cardWidth, right: from.left - cardGapPx };
  const scope = anchor.closest("[data-surface]") ?? document;
  const occupied = [...scope.querySelectorAll(`[${marginOccupiedAttribute}]`)].map((element) =>
    element.getBoundingClientRect()
  );
  // A relation card is as tall as its content, up to what the window leaves it (`100vh - 120`).
  const height = relation
    ? Math.min(
        relationCardEstimateRem * root,
        relationCardBox({ width: viewportWidth, height: window.innerHeight }, root).height
      )
    : cardHeightRem * root;
  const run = cardRun({ link, span, occupied, height, gap: cardGapPx });
  return run ? { ...placement, ...run } : placement;
}

const focusRing =
  "rounded-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";
/** A link in running text: accent, underlined. */
export const objectLinkClass = cn(
  focusRing,
  "text-accent underline decoration-1 underline-offset-[3px] [overflow-wrap:anywhere] hover:decoration-2"
);

export function ObjectLink({
  address,
  children,
  t: given,
  onOpen: givenOpen,
  appearance = "inline",
  preview = true,
  asChild = false,
  side = "right",
  previewOpen,
  portal = true,
  batcher,
  relationFrom,
  readRelation,
  now,
  className,
  ...rest
}: ObjectLinkProps) {
  const context = useObjectLinkContext();
  const t = given ?? context?.t;
  const onOpen = givenOpen ?? context?.onOpen;
  const [opened, setOpened] = useState(false);
  const open = previewOpen ?? opened;
  // A link into a note's relation hangs the relation's own card; every other link the object card.
  const relation = noteRelationOf(address) !== null;
  const anchor = useRef<HTMLElement>(null);
  // Where the card hangs, measured when it opens: `undefined` before, `null` when no margin holds it.
  const [placed, setPlaced] = useState<CardPlacement | { side: typeof side } | null | undefined>(
    // A server render (tests) has no layout and no effect: the card hangs beside the link.
    previewOpen && typeof document === "undefined" ? { side } : undefined
  );
  useLayoutEffect(() => {
    if (!open || !preview) return undefined;
    const element = anchor.current;
    if (appearance === "bare" || !element) {
      setPlaced({ side });
      return undefined;
    }
    const measure = () => {
      const next = placeInMargin(element, side === "left" ? "left" : "right", relation);
      // The same place keeps the same object, so a re-measure that changes nothing renders nothing.
      setPlaced((held) =>
        held &&
        next &&
        "sideOffset" in held &&
        held.side === next.side &&
        held.sideOffset === next.sideOffset &&
        held.align === next.align &&
        held.alignOffset === next.alignOffset
          ? held
          : next
      );
    };
    measure();
    // The text can reflow while the card is open (a font arriving, a panel resizing): the margin follows.
    let live = true;
    void document.fonts?.ready.then(() => live && measure());
    const block = element.closest(
      "p, li, blockquote, h1, h2, h3, h4, h5, h6, [data-reading-column]"
    );
    const observer =
      typeof ResizeObserver === "undefined" ? null : new ResizeObserver(() => measure());
    observer?.observe(block ?? element);
    return () => {
      live = false;
      observer?.disconnect();
    };
  }, [open, preview, appearance, side, relation]);
  const card = useObjectPreview(address, open && preview && Boolean(placed) && !relation, batcher);
  // A card the caller turns off (another card took its place) closes, and the next opening
  // measures again; it does not come back by itself when the other card goes.
  const [wasOn, setWasOn] = useState(preview);
  if (wasOn !== preview) {
    setWasOn(preview);
    if (!preview) {
      setOpened(false);
      setPlaced(undefined);
    }
  }

  const activate = (event: MouseEvent<HTMLAnchorElement>) => {
    // The window never navigates to a `memora://` address: the workspace opens it.
    event.preventDefault();
    onOpen?.(address, event.altKey ? { replace: true } : undefined);
  };

  const link = asChild ? (
    <Slot.Root ref={anchor}>{children}</Slot.Root>
  ) : (
    <a
      ref={anchor as RefObject<HTMLAnchorElement>}
      href={address}
      data-object-link={address}
      data-quick-look={address}
      className={cn(appearance === "inline" ? objectLinkClass : focusRing, className)}
      onClick={activate}
      onAuxClick={(event) => event.preventDefault()}
      {...rest}
    >
      {children}
    </a>
  );
  if (!preview || !t) return link;
  return (
    <HoverCard
      open={open}
      onOpenChange={(next) => {
        if (previewOpen !== undefined) return;
        // Closed, the next opening measures again.
        if (!next) setPlaced(undefined);
        setOpened(next);
      }}
    >
      <HoverCardTrigger asChild>{link}</HoverCardTrigger>
      {placed ? (
        <HoverCardContent
          side={placed.side}
          sideOffset={"sideOffset" in placed ? placed.sideOffset : undefined}
          {...("align" in placed && placed.align ? { align: placed.align } : {})}
          {...("alignOffset" in placed && placed.alignOffset !== undefined
            ? { alignOffset: placed.alignOffset }
            : {})}
          portal={portal}
          role="group"
          aria-label={t(relation ? "objectLink.relation.label" : "preview.card.label")}
          {...(relation
            ? {
                style: {
                  width: `min(${relationCardWidthRem}rem, calc(100vw - ${cardEdgePx * 2}px))`
                }
              }
            : {})}
        >
          {relation ? (
            <RelationCardRead
              t={t}
              address={address}
              {...(relationFrom ? { from: relationFrom } : {})}
              {...(batcher ? { batcher } : {})}
              {...(readRelation ? { read: readRelation } : {})}
              {...(now ? { now } : {})}
            />
          ) : (
            <ObjectCard t={t} address={address} preview={card} />
          )}
        </HoverCardContent>
      ) : null}
    </HoverCard>
  );
}
