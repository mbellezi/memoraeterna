import { mountSection, type Answers, type Harness } from "./sections/general/test-kit";
import { afterEach, describe, expect, it } from "vitest";
import { createTranslator } from "@app/i18n";

import { settingsRegistryV2 } from "../../shared/settings-registry";
import { describeFixture } from "./sections/general/section-screen";
import { defaultAppSettings } from "../../shared/ipc";
import { entriesOfRepairedKeys, interfaceStateKeys, labelOf } from "./settings-model";
import { repairedNamed } from "./RepairedNotice";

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

describe("a repaired key always names a row, unless it is interface state", () => {
  const leaves = (object: Record<string, unknown>, prefix = ""): string[] =>
    Object.entries(object).flatMap(([key, value]) =>
      typeof value === "object" && value !== null && !Array.isArray(value)
        ? [`${prefix}${key}`, ...leaves(value as Record<string, unknown>, `${prefix}${key}.`)]
        : [`${prefix}${key}`]
    );
  // Every key of the app settings document, nested ones too, as the schema holds it.
  const keys = [
    ...leaves({
      ...defaultAppSettings,
      language: "en",
      updatedAt: "x",
      activeMatchingPresetId: "x",
      processingPresets: []
    })
  ];

  it.each(keys.filter((key) => !interfaceStateKeys.includes(key)))(
    "%s names at least one row",
    (key) => {
      expect(entriesOfRepairedKeys([key]).length, key).toBeGreaterThan(0);
    }
  );

  it("leaves out the interface state, and names every row under a whole object that was repaired", () => {
    expect(entriesOfRepairedKeys([...interfaceStateKeys])).toEqual([]);
    const rows = entriesOfRepairedKeys(["sourceRelationSettings"]).map((found) => found.id);
    expect(rows.length).toBeGreaterThan(repairedNamed);
    expect(rows.every((id) => id.startsWith("sourceRelationSettings."))).toBe(true);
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

  it("names the repaired settings by their labels, one link per list item, and shows no value", async () => {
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
    expect(
      text.startsWith("Some stored settings were invalid and went back to a safe value.")
    ).toBe(true);
    // The second sentence: nothing is required, and when the notice goes away.
    expect(text).toContain("Nothing is required; to check, each name below opens its setting.");
    expect(text).toContain("This notice goes away when you save any setting.");
    expect(text).toContain(labelOf(en, entry("themeMode")));
    // Two keys of one row name it once.
    expect(text.split(labelOf(en, entry("bookLookup")))).toHaveLength(2);
    const items = notice()!.querySelectorAll("ul > li");
    expect(items).toHaveLength(2);
    expect([...items].every((item) => item.querySelectorAll("button").length === 1)).toBe(true);
    // A region named by its first sentence, never an alert.
    expect(notice()!.tagName).toBe("SECTION");
    expect(notice()!.getAttribute("role")).toBeNull();
    const name = h.dom.document.getElementById(notice()!.getAttribute("aria-labelledby")!);
    expect(name?.textContent).toBe(
      "Some stored settings were invalid and went back to a safe value."
    );
    expect(notice()!.querySelector('[role="alert"]')).toBeNull();
    expect(notice()!.querySelector("[data-repaired-more]")).toBeNull();
  });

  it("lists five settings and a button for the others; the button expands the list in place", async () => {
    h = await mountSection({ section: "general", answers: answers(["sourceRelationSettings"]) });
    const all = entriesOfRepairedKeys(["sourceRelationSettings"]);
    expect(all.length).toBeGreaterThanOrEqual(9);
    const links = () => notice()!.querySelectorAll("ul > li button");
    expect(links()).toHaveLength(repairedNamed);
    expect(notice()!.textContent).not.toContain(labelOf(en, all[repairedNamed]!));
    const more = notice()!.querySelector("[data-repaired-more]") as HTMLButtonElement;
    expect(more.textContent).toBe(`Show the other ${all.length - repairedNamed}`);
    expect(more.getAttribute("aria-expanded")).toBe("false");
    await h.click(more);
    await h.settle();
    expect(links()).toHaveLength(all.length);
    const after = notice()!.querySelector("[data-repaired-more]") as HTMLButtonElement;
    expect(after.getAttribute("aria-expanded")).toBe("true");
    expect(notice()!.textContent).toContain(labelOf(en, all[repairedNamed]!));
    // The button is the same element (it kept the focus), now below every link, and closes the list.
    expect(after).toBe(more);
    expect(after.textContent).toBe("Show fewer");
    const order = [...notice()!.querySelectorAll("button")];
    expect(order.indexOf(after)).toBe(all.length);
    expect(order).toHaveLength(all.length + 1);
    await h.click(after);
    await h.settle();
    expect(links()).toHaveLength(repairedNamed);
    expect(after.getAttribute("aria-expanded")).toBe("false");
  });

  it("is written in the person's language", async () => {
    h = await mountSection({
      section: "general",
      locale: "pt-BR",
      answers: answers(["themeMode"])
    });
    expect(notice()!.textContent).toContain(
      "Alguns ajustes guardados estavam inválidos e voltaram a um valor seguro. Não é preciso fazer nada; se quiser conferir, cada nome abaixo leva ao seu ajuste. Este aviso some quando você salvar qualquer ajuste."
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
