// What X1's end asks of a Source panel's note row (F5 T154, spec 5.2): its path chip is the path of
// `objects.locate(primary)`, and that path has a topic under the tree's root. The chip carries the
// crumbs' words (`data-path`), not their addresses, so words are compared. Equal strings are not
// enough on their own: a locate with no topic and an empty chip are two empty strings that agree, and
// so are a topic not named yet (an empty title in `objects.locate`) and a chip that prints nothing
// for it. A topic with no title must read as the app words it: "Lugar em definição"
// (`panelFrame.ribbon.placing`, gate U2's interactions reading; it read "Tópico sem nome" before).
import { createTranslator, normalizeLanguageCode } from "@app/i18n";
import { expect, type Page } from "@playwright/test";

import { invokeApp } from "./app.js";

export interface Ref {
  kind: string;
  id: string;
  title: string;
}

export interface Located {
  object: Ref;
  primaryPath: Ref[];
}

/**
 * The topics of a located object's primary path as the chip shows them: without the object itself
 * and without the tree's untitled root (the first entry of a topic path).
 */
export function chipTopics(located: Located): Ref[] {
  return located.primaryPath.filter(
    (ref, index) =>
      ref.kind === "topic" &&
      !(ref.kind === located.object.kind && ref.id === located.object.id) &&
      !(index === 0 && ref.title === "")
  );
}

/** The app's words for a crumb whose topic has no title yet, in an interface language. */
export function unnamedCrumb(language: string): string {
  return createTranslator(normalizeLanguageCode(language))("panelFrame.ribbon.placing");
}

export type ChipVerdict = { agree: true; topics: Ref[] } | { agree: false; reason: string };

/**
 * Whether a chip (null: the row shows none) and a locate answer agree on a placed path. `unnamed` is
 * the app's words for a topic with no title yet, which the chip must show in its place.
 */
export function chipVerdict(
  chip: string | null,
  located: Located | null,
  unnamed: string
): ChipVerdict {
  if (chip === null) return { agree: false, reason: "the row shows no path chip" };
  if (!located) return { agree: false, reason: "objects.locate found no note for the row" };
  const topics = chipTopics(located);
  if (topics.length === 0)
    return { agree: false, reason: `the located note has no topic path (chip "${chip}")` };
  const words = topics.map((topic) => (topic.title === "" ? unnamed : topic.title));
  if (words.some((word) => word.trim() === "") || chip.split(" › ").some((c) => c.trim() === ""))
    return { agree: false, reason: `a crumb has no words (chip "${chip}")` };
  const expected = words.join(" › ");
  return chip === expected
    ? { agree: true, topics }
    : { agree: false, reason: `the chip reads "${chip}", objects.locate gives "${expected}"` };
}

/**
 * Reads the chip of one note row of the top Source panel (found by the note's address: newer rows
 * arrive above it) against `objects.locate(primary)` until they agree. The chip is drawn from the
 * locate answer the panel had and is read again on a pushed tree change, so the two may differ for
 * the moment the Gardener moves the note between the panel's read and this one; past `timeoutMs`
 * the last difference fails the journey.
 */
export async function chipAgreesWithLocate(
  page: Page,
  noteAddress: string,
  timeoutMs: number
): Promise<{ chip: string; topics: Ref[] }> {
  const chipOf = page
    .locator('[data-surface="source"][data-panel-top] [data-note-rows] li')
    .filter({ has: page.locator(`button[data-address="${noteAddress}"]`) })
    .locator("[data-path-chip]")
    .first();
  // The chip is worded in the app's interface language.
  const { language } = await invokeApp<{ language: string }>(page, "settings.getApp");
  const unnamed = unnamedCrumb(language);
  let last: { chip: string; topics: Ref[] } = { chip: "", topics: [] };
  await expect
    .poll(
      async () => {
        const chip = await chipOf.getAttribute("data-path", { timeout: 1_000 }).catch(() => null);
        // What the person reads: the crumbs' own text, not the separators or the glyph.
        const shown = await chipOf
          .evaluate(
            (element) =>
              [...element.children]
                .filter((child) => child.tagName === "SPAN" && !child.hasAttribute("aria-hidden"))
                .map((child) => child.textContent ?? "")
                .join(" › "),
            undefined,
            { timeout: 1_000 }
          )
          .catch(() => null);
        if (chip !== null && shown !== chip)
          return `the chip shows "${shown ?? ""}" but carries data-path "${chip}"`;
        const located = await invokeApp<Located | null>(page, "objects.locate", {
          address: noteAddress
        });
        const verdict = chipVerdict(chip, located, unnamed);
        if (!verdict.agree) return verdict.reason;
        last = { chip: chip ?? "", topics: verdict.topics };
        return "agree";
      },
      { message: "the chip differs from objects.locate (primary)", timeout: timeoutMs }
    )
    .toBe("agree");
  return last;
}
