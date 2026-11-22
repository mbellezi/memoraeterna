import type { ObjectResolveManyInput, ObjectResolveManyResult } from "@app/domain";

import { cn } from "../lib/cn";
import { createPreviewBatcher } from "./preview-batcher";
import { ObjectLink } from "./ObjectLink";
import { previewAddresses, previewFixtures } from "./preview-screen-fixtures";
import {
  defaultRelationCard,
  defaultRelationCardPt,
  relationCardAddress,
  relationCardIds,
  relationDetailAnswer,
  relationObjectOf,
  screenNow,
  type RelationCardFixture
} from "./relation-card-fixtures";
import { screenLocale, screenTranslator } from "./screen-locale";
import { screenVariant } from "./screen-variant";
import type { ScreenModule } from "./surfaces";

export const surface = "object-card";

const t = screenTranslator();

/**
 * The relation the link into a note's relation reads: the run's `--variant relation-*` (pt-BR and
 * English text, `scripts/screens/fixtures/relation.ts`), else the design record's own example.
 */
const scenario = (): RelationCardFixture =>
  screenVariant<RelationCardFixture>("relation")?.data ??
  (screenLocale() === "pt-BR" ? defaultRelationCardPt : defaultRelationCard);

/** The plain link's note in Portuguese, so a pt-BR capture holds one language (the person's text too). */
const plainNotePt = {
  title: "O ácido lático baixa o pH e inibe patógenos",
  preview:
    "Quando as bactérias lácticas consomem os açúcares de um alimento, o ácido que produzem leva o pH a cerca de 4, onde a maioria das bactérias de deterioração não se multiplica.",
  path: [
    {
      kind: "topic" as const,
      id: "00000000-0000-4000-8000-000000000002",
      title: "Ciências da vida"
    },
    { kind: "topic" as const, id: "00000000-0000-4000-8000-000000000003", title: "Microbiologia" },
    { kind: "topic" as const, id: "00000000-0000-4000-8000-000000000005", title: "Fermentação" }
  ]
};

/** The library of the hover card's screens, with the relation's note and facts of the scenario. */
function answers(empty: boolean) {
  const library = previewFixtures(empty);
  return {
    ...library,
    "objects.resolveMany": (input: ObjectResolveManyInput): ObjectResolveManyResult => {
      const base = library["objects.resolveMany"](input);
      const plain = base.items[previewAddresses.note];
      const answer =
        plain && screenLocale() === "pt-BR"
          ? {
              ...base,
              items: {
                ...base.items,
                [previewAddresses.note]: {
                  ...plain,
                  ...plainNotePt,
                  // An empty run keeps the note without its text.
                  ...(empty ? { preview: "" } : {})
                }
              }
            }
          : base;
      if (!input.addresses.includes(relationCardAddress)) return answer;
      const note = relationObjectOf(scenario());
      return {
        items: {
          ...answer.items,
          [relationCardAddress]: empty ? { ...note, preview: "", counts: {} } : note
        },
        missing: answer.missing.filter((missing) => missing !== relationCardAddress)
      };
    },
    "objects.relationDetail": (input: { relationIds: string[]; noteId?: string }) =>
      relationDetailAnswer(scenario(), input, empty)
  };
}

export const fixtures: ScreenModule["fixtures"] = {
  success: answers(false),
  empty: answers(true)
};

/** The calls go to the fake `window.app` of the mode: a fresh batcher per mount shares no pending read. */
function screenBatcher() {
  return createPreviewBatcher({
    resolveMany: (input) => window.app.objects.resolveMany(input)
  });
}

/**
 * Two links in running text with their hover cards held open: a plain object link (the card shows
 * the place, the first lines and the counts) and a link into a note's relation (the relation's
 * card: its kind, how sure, who decided, where it goes and the text each note rests on). The text
 * is a reading column at its measure and each card hangs in the margin beside it, past the end of
 * the paragraph, so no running text is covered. A run with a `relation-*` variant draws only the
 * relation's paragraph.
 */
export function render() {
  const batcher = screenBatcher();
  const variant = screenVariant<RelationCardFixture>("relation");
  const pt = screenLocale() === "pt-BR";
  const relationLink = (
    <ObjectLink
      t={t}
      address={previewAddresses.relatedNote}
      onOpen={() => undefined}
      previewOpen
      portal={false}
      batcher={batcher}
      relationFrom={relationCardIds.thisNote}
      now={screenNow}
    >
      {pt ? "sobre o século XIX" : "on the 19th century"}
    </ObjectLink>
  );
  if (variant)
    return (
      // The narrow panel's run reads in a 700 px column: no margin of a 960 px page holds a card.
      <div
        className={cn(
          "font-reading text-reading leading-relaxed",
          variant.data.variant === "relation-narrow" ? "w-175" : "max-w-(--measure)"
        )}
      >
        <p className="m-0">
          {pt
            ? "A despensa antiga dependia de sal e acidez, como diz a nota "
            : "The old pantry relied on salt and acid, as the note "}
          {relationLink}
          {pt ? "." : " says."}
        </p>
      </div>
    );
  return (
    <div className="grid max-w-(--measure) gap-80 font-reading text-reading leading-relaxed">
      <p className="m-0">
        {pt
          ? "O chucrute dura semanas fora da geladeira porque "
          : "Sauerkraut keeps for weeks outside the fridge because "}
        <ObjectLink
          t={t}
          address={previewAddresses.note}
          onOpen={() => undefined}
          previewOpen
          portal={false}
          batcher={batcher}
        >
          {pt
            ? "o ácido lático baixa o pH e inibe patógenos"
            : "lactic acid lowers the pH and inhibits pathogens"}
        </ObjectLink>
        {pt
          ? ", e a mesma barreira explica a despensa antiga."
          : ", and the same barrier explains the old pantry."}
      </p>
      <p className="m-0">
        {pt
          ? "A despensa antiga dependia de sal e acidez, como diz a nota "
          : "The old pantry relied on salt and acid, as the note "}
        {relationLink}
        {pt ? "." : " says."}
      </p>
    </div>
  );
}
