import { useEffect, useId, useMemo, useState, type ReactNode } from "react";
import { Eye, EyeOff, ImageOff } from "lucide-react";
import katex from "katex";
import { createTranslator, normalizeLanguageCode, type Translator } from "@app/i18n";

import { cn } from "../../lib/cn";
import { loadAssetDataUrl } from "../../lib/cover-cache";
import { Button } from "../ui/button";
import { LoadingState, Skeleton } from "../ui/skeleton";

/**
 * The parts of a source's reading that are not text: a stored image (a figure, or the crop of a
 * table or a display formula) and a display formula. The Markdown names an image by the id of a
 * stored file (`memora-asset:<uuid>`); the renderer asks the main process for it by id and draws a
 * `data:` URL, never a remote address (`img-src 'self' data:`).
 */

/** The code block's look, for a Markdown code block and for a formula that could not be drawn. */
export const codeBlockClass =
  "overflow-auto rounded-lg border border-border bg-soft p-4 font-mono text-sm leading-6 text-foreground";

const translators = new Map<string, Translator>();

/**
 * The translator for a reading that was given none: the interface language, which `<html lang>`
 * follows (`rules/frontend.md`); English where there is no document.
 */
export function readingTranslator(): Translator {
  const language = normalizeLanguageCode(
    typeof document === "undefined" ? "en" : document.documentElement.lang
  );
  let translator = translators.get(language);
  if (!translator) {
    translator = createTranslator(language);
    translators.set(language, translator);
  }
  return translator;
}

/** The crop of a table or of a display formula, shown on request under it. */
export interface OriginalCrop {
  assetId: string;
  alt: string;
}

type AssetState = { assetId: string; url: string | null } | null;

/** A stored image: a quiet skeleton while it loads, one muted line when it cannot be shown. */
export function AssetImage({
  assetId,
  alt,
  original = false,
  compact = false,
  t
}: {
  assetId: string;
  alt: string;
  /** The crop of a table or formula (named so when it has no alt text of its own). */
  original?: boolean;
  compact?: boolean;
  t: Translator;
}) {
  const [state, setState] = useState<AssetState>(null);
  useEffect(() => {
    let live = true;
    void loadAssetDataUrl(assetId).then((url) => {
      if (live) setState({ assetId, url });
    });
    return () => {
      live = false;
    };
  }, [assetId]);
  const settled = state?.assetId === assetId ? state : null;
  if (!settled)
    return (
      <div data-markdown-image="loading">
        <LoadingState t={t} className="min-h-40 content-start">
          <Skeleton className="h-40 w-full rounded-lg" />
        </LoadingState>
      </div>
    );
  if (settled.url === null)
    return (
      <p
        data-markdown-image="unavailable"
        className="m-0 flex items-center gap-2 rounded-lg bg-soft px-3 py-2 font-sans text-sm text-muted-foreground"
      >
        <ImageOff className="size-4 shrink-0" aria-hidden="true" />
        {t("markdown.asset.unavailable")}
      </p>
    );
  const named = alt.trim();
  return (
    // An image with no alt text keeps `alt=""` and is named by its figure, so a screen reader reads
    // one generic name instead of a file name.
    <figure
      data-markdown-image="ready"
      aria-label={
        named ? undefined : t(original ? "markdown.asset.original" : "markdown.asset.figure")
      }
      className="m-0 min-w-0"
    >
      <img
        src={settled.url}
        alt={named}
        decoding="async"
        className={cn(
          "block h-auto max-w-full rounded-lg border border-border",
          compact && "max-h-72 w-auto"
        )}
      />
    </figure>
  );
}

/**
 * A table or a formula with its original crop kept out of the reading: a quiet "Ver original" under
 * it opens the crop, and it is not fetched until then.
 */
export function WithOriginal({
  original,
  compact = false,
  t,
  children
}: {
  original: OriginalCrop | undefined;
  compact?: boolean;
  t: Translator;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const panel = useId();
  if (!original) return <>{children}</>;
  const Icon = open ? EyeOff : Eye;
  return (
    <div className="grid min-w-0 gap-2" data-markdown-with-original="">
      {children}
      <div className="flex">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          aria-expanded={open}
          aria-controls={panel}
          onClick={() => setOpen((value) => !value)}
          className="font-sans text-xs"
        >
          <Icon className="size-3.5" aria-hidden="true" />
          {t(open ? "markdown.asset.hideOriginal" : "markdown.asset.showOriginal")}
        </Button>
      </div>
      <div id={panel} hidden={!open} className="min-w-0">
        {open ? (
          <AssetImage
            assetId={original.assetId}
            alt={original.alt}
            original
            compact={compact}
            t={t}
          />
        ) : null}
      </div>
    </div>
  );
}

/**
 * KaTeX's markup for a display formula, or null when it cannot be drawn. `throwOnError: false`
 * turns a bad formula into a red `katex-error` span, which is taken as a failure so the reading
 * shows the LaTeX itself; `trust: false` keeps links and raw HTML out of the formula.
 */
export function renderDisplayMath(tex: string): string | null {
  try {
    const html = katex.renderToString(tex, {
      displayMode: true,
      throwOnError: false,
      trust: false,
      strict: "ignore",
      maxSize: 30,
      maxExpand: 500
    });
    return html.includes('class="katex-error"') ? null : html;
  } catch {
    return null;
  }
}

/** A display formula, drawn by KaTeX; the raw LaTeX in the code style when it cannot be. */
export function DisplayMath({ tex }: { tex: string }) {
  const html = useMemo(() => renderDisplayMath(tex), [tex]);
  if (html === null)
    return (
      <pre data-markdown-math="raw" className={codeBlockClass}>
        <code>{tex}</code>
      </pre>
    );
  // KaTeX's own output for a formula it parsed itself (no `trust`, so no link, no raw HTML, no
  // network address), never text written by a model passed on as markup.
  return (
    <div
      data-markdown-math="rendered"
      className="max-w-full overflow-x-auto overflow-y-hidden text-foreground"
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}
