import { mountSection, type Answers, type Harness } from "./sections/general/test-kit";
import { afterEach, describe, expect, it } from "vitest";
import { createTranslator } from "@app/i18n";

import { settingsRegistryV2 } from "../../shared/settings-registry";
import { describeFixture } from "./sections/general/section-screen";
import { entriesOfRepairedKeys, labelOf } from "./settings-model";

// T188 R6: the one quiet notice at the top of Settings while main reports repaired stored settings.

const en = createTranslator("en");
let h: Harness | null = null;
afterEach(async () => {
  await h?.dispose();
  h = null;
});

const answers = (repaired?: string[]): Answers => ({
  "settings.describe": { ...describeFixture({}), ...(repaired ? { repaired } : {}) }
});
const entry = (id: string) => settingsRegistryV2.find((candidate) => candidate.id === id)!;
const notice = () => h!.dom.document.querySelector("[data-repaired-notice]") as HTMLElement | null;

describe("the key paths main sends name registry rows", () => {
  it("maps each key to the row that stores it, once, in the registry's order, and drops a key no row shows", () => {
    const ids = entriesOfRepairedKeys([
      "themeMode",
      "metadataEnrichmentEnabled",
      "bookMetadataProvider",
      "sourceRelationSettings.minImportance",
      "matchingPresets",
      "navigationCollapsed",
      "unknown.key"
    ]).map((found) => found.id);
    expect(ids).toEqual(
      [
        "themeMode",
        "sourceRelationSettings.minImportance",
        "activeMatchingPresetId",
        "bookLookup"
      ].sort(
        (a, b) =>
          settingsRegistryV2.findIndex((e) => e.id === a) -
          settingsRegistryV2.findIndex((e) => e.id === b)
      )
    );
  });
});

describe("the notice", () => {
  it("is not there while nothing was repaired", async () => {
    h = await mountSection({ section: "general", answers: answers() });
    expect(notice()).toBeNull();
    await h.dispose();
    h = await mountSection({ section: "general", answers: answers([]) });
    expect(notice()).toBeNull();
  });

  it("names the repaired settings by their labels, each a link, and shows no value", async () => {
    h = await mountSection({
      section: "general",
      answers: answers([
        "themeMode",
        "bookMetadataProvider",
        "metadataEnrichmentEnabled",
        "navigationCollapsed"
      ])
    });
    const text = notice()!.textContent!;
    expect(text.startsWith("Some saved settings were invalid and went back to a safe value:")).toBe(
      true
    );
    expect(text).toContain(labelOf(en, entry("themeMode")));
    // Two keys of one row name it once.
    expect(text.split(labelOf(en, entry("bookLookup")))).toHaveLength(2);
    expect(notice()!.querySelectorAll("button")).toHaveLength(2);
    expect(text.endsWith(".")).toBe(true);
    expect(notice()!.getAttribute("role")).toBe("status");
  });

  it("is written in the person's language", async () => {
    h = await mountSection({
      section: "general",
      locale: "pt-BR",
      answers: answers(["themeMode"])
    });
    expect(notice()!.textContent).toContain(
      "Alguns ajustes guardados estavam inválidos e voltaram a um valor seguro:"
    );
  });

  it("a link takes the person to its row, in its own section", async () => {
    h = await mountSection({
      section: "general",
      answers: answers(["sourceRelationSettings.minImportance"])
    });
    await h.click(notice()!.querySelector("button"));
    await h.settle();
    const current = h.dom.document.querySelector(
      'nav [aria-current="true"], [aria-current="true"]'
    );
    expect(current?.textContent).toContain("Advanced");
  });

  it("clears when main stops reporting it (the next save)", async () => {
    let repaired: string[] | undefined = ["themeMode"];
    h = await mountSection({
      section: "general",
      answers: {
        "settings.describe": () => ({ ...describeFixture({}), ...(repaired ? { repaired } : {}) })
      }
    });
    expect(notice()).not.toBeNull();
    repaired = undefined;
    await h.emit("settings.changed", { stores: ["app"] });
    expect(notice()).toBeNull();
  });
});
