import { useLayoutEffect, useRef, useState } from "react";
import type { Translator } from "@app/i18n";

/** What a cut leaves dangling at its end: a dash or a mark, and a one- or two-letter word. */
const dangling = /(?:[\s—–\-,:;.]+|\s+\p{L}{1,2})$/u;

/**
 * The title cut at a word boundary until the sentence fits: the ellipsis (U+2026) glued to the last
 * word kept, never a cut inside a word, never a dash, a mark or "e" / "de" left hanging. `fits`
 * says whether a candidate title leaves the whole sentence on its line; the title itself comes back
 * when it fits, and the first word alone when nothing does.
 */
export function fitTitle(title: string, fits: (candidate: string) => boolean): string {
  if (fits(title)) return title;
  const words = title.trim().split(/\s+/u);
  let candidate = title;
  for (let count = words.length - 1; count >= 1; count -= 1) {
    let kept = words.slice(0, count).join(" ");
    while (dangling.test(kept) && kept.length > 1) kept = kept.replace(dangling, "");
    candidate = `${kept}…`;
    if (fits(candidate)) return candidate;
  }
  return candidate;
}

/** Measures text in the canvas, in the footer's own font; null where there is no canvas. */
function measurer(element: HTMLElement): {
  width: (text: string, bold?: boolean) => number;
} | null {
  if (typeof document === "undefined") return null;
  const context = document.createElement("canvas").getContext?.("2d") ?? null;
  if (!context) return null;
  const style = getComputedStyle(element);
  return {
    width: (text, bold = false) => {
      context.font = `${style.fontStyle} ${bold ? 600 : style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
      return context.measureText(text).width;
    }
  };
}

/**
 * "Next: save “Title” and process it as <mode>." on one line. A title too long for the footer is
 * cut by words (`fitTitle`), so the quote follows the ellipsis and the mode name is never clipped.
 * The sentence is the key's, split at the title.
 */
export function NextNote({
  t,
  title,
  modeName
}: {
  t: Translator;
  title: string;
  modeName: string;
}) {
  const marker = "\u0000";
  const [before, after, ...rest] = t("import.confirm.nextAs", { values: { title: marker } }).split(
    marker
  );
  const host = useRef<HTMLSpanElement>(null);
  const [fitted, setFitted] = useState<{ title: string; text: string } | null>(null);
  const split = after !== undefined && rest.length === 0;
  useLayoutEffect(() => {
    const element = host.current;
    if (!element || !split || typeof ResizeObserver === "undefined") return undefined;
    const measure = () => {
      const ruler = measurer(element);
      if (!ruler) return;
      const room = element.clientWidth;
      const tail = ruler.width(`${after} `) + ruler.width(modeName, true) + ruler.width(".");
      const text = fitTitle(title, (candidate) => ruler.width(before + candidate) + tail <= room);
      setFitted((current) =>
        current?.title === title && current.text === text ? current : { title, text }
      );
    };
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [title, modeName, before, after, split]);
  if (!split)
    return (
      <span>
        {t("import.confirm.nextAs", { values: { title } })} <strong>{modeName}</strong>.
      </span>
    );
  const shown = fitted?.title === title ? fitted.text : title;
  return (
    <span ref={host} className="flex min-w-0 items-baseline whitespace-nowrap">
      <span className="shrink-0">{before}</span>
      <span className="min-w-0 truncate">{shown}</span>
      <span className="shrink-0">
        {after} <strong>{modeName}</strong>.
      </span>
    </span>
  );
}
