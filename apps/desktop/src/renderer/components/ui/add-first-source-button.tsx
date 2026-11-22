import { FilePlus2 } from "lucide-react";
import type { Translator } from "@app/i18n";

import { Button } from "./button";

/**
 * The one "Adicionar a primeira fonte" button of the empty states (Home's first run, Explore, the
 * Library and the Map's): the same primary button, the same file-plus glyph (the one ⌘N and the
 * drop zone carry) and the same words in every place, so a person who learned it on Home knows it
 * everywhere (gate U2, sixth reading). A place that cannot add a source passes no `onClick`: the
 * button is drawn off, as Home's first run draws it.
 */
export function AddFirstSourceButton({
  t,
  onClick
}: {
  t: Translator;
  onClick?: (() => void) | undefined;
}) {
  return (
    <Button variant="primary" onClick={onClick} disabled={!onClick} data-add-first-source="">
      <FilePlus2 aria-hidden="true" />
      {t("home.firstRun.add")}
    </Button>
  );
}
