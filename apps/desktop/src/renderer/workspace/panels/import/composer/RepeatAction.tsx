import { useEffect, useState } from "react";
import { Repeat2 } from "lucide-react";
import type { Translator } from "@app/i18n";

import { cn } from "../../../../lib/cn";
import { Button } from "../../../../components/ui/button";
import { fieldLabelKey } from "../field-registry";
import { composerConfig } from "./composer-config";
import { fieldList, type CarryPlan, type CarrySource } from "./composer-model";

/** The fields a repeat names, as the registry labels them, in lower case and as one list. */
export function carryFieldNames(t: Translator, fields: readonly string[]): string {
  return fieldList(
    t.locale,
    fields.map((name) => t(fieldLabelKey(name)).toLocaleLowerCase(t.locale))
  );
}

interface Offer {
  plan: CarryPlan;
  source: CarrySource;
}

/**
 * Keeps what was offered on screen for the collapse after it stops being offered (120 ms *(cal.)*),
 * so the row folds away instead of jumping.
 */
function useLeaving(offer: Offer | null): { shown: Offer | null; leaving: boolean } {
  const key = offer ? JSON.stringify([offer.source.title, offer.plan.values]) : null;
  const [last, setLast] = useState<{ key: string; offer: Offer } | null>(null);
  if (offer && key !== null && key !== last?.key) setLast({ key, offer });
  const absent = offer === null;
  useEffect(() => {
    if (!absent || !last) return undefined;
    const timer = setTimeout(() => setLast(null), composerConfig.repeatCollapseMs);
    return () => clearTimeout(timer);
  }, [absent, last]);
  return { shown: offer ?? last?.offer ?? null, leaving: absent && last !== null };
}

/**
 * "Repetir da anterior" (D46, `design/import/repeat/`, frames 11a-11d): copies the last saved
 * source's carry values into the kind's carry fields that are still empty. One door per view: on
 * the meta line after "Detalhes" (wrapping to its own row when the line is full), or at the top of
 * the sheet with its hint while the sheet is open. Absent when there is nothing to repeat; no key.
 * Its accessible name starts with the visible label and holds the source's title.
 */
export function RepeatAction({
  t,
  plan,
  source,
  place,
  onRepeat
}: {
  t: Translator;
  plan: CarryPlan | null;
  source: CarrySource | null;
  place: "meta" | "sheet";
  onRepeat: () => void;
}) {
  const offer = plan && source ? { plan, source } : null;
  const { shown, leaving } = useLeaving(offer);
  if (!shown) return null;
  const title = shown.source.title;
  const fields = carryFieldNames(t, shown.plan.fields);
  const button = (
    <Button
      variant={place === "sheet" ? "secondary" : "ghost"}
      // On the meta line it reads as the "Detalhes" disclosure beside it: secondary ink, one line.
      className={cn(place === "meta" && "whitespace-nowrap text-sm text-secondary-foreground")}
      aria-label={t("import.composer.repeatName", { values: { title } })}
      title={t("import.composer.repeatTooltip", { values: { fields, title } })}
      disabled={leaving}
      data-composer-repeat={place}
      onClick={onRepeat}
    >
      <Repeat2 aria-hidden="true" />
      {t("import.composer.repeat")}
    </Button>
  );
  if (place === "meta")
    return (
      <span
        className={cn(
          // Never squeezed: when the meta line is full it takes a row of its own under the chips,
          // its icon on the kind chip's left edge (the margin takes back the button's padding).
          "-ml-3 inline-flex shrink-0 transition-opacity duration-[120ms] motion-reduce:transition-none",
          leaving && "opacity-0"
        )}
      >
        {button}
      </span>
    );
  return (
    <div
      className={cn(
        "grid transition-[grid-template-rows,opacity] duration-[120ms] motion-reduce:transition-none",
        leaving ? "grid-rows-[0fr] opacity-0" : "grid-rows-[1fr]"
      )}
    >
      <div className="min-h-0 overflow-hidden">
        <div className="mb-4 grid justify-items-start gap-1.5 border-b border-border pb-4">
          {button}
          <p className="m-0 text-xs leading-5 text-secondary-foreground [text-wrap:pretty]">
            {t("import.composer.repeatHint", { values: { fields, title } })}
          </p>
        </div>
      </div>
    </div>
  );
}
