import { mountSection, type Harness } from "./test-kit";
import { afterEach, describe, expect, it } from "vitest";

import { settingsRegistryV2 } from "../../../../shared/settings-registry";
import { describeFixture } from "./section-screen";
import { fixtures as screenFixtures } from "./general.screen";
import {
  contentLanguageOptions,
  languageName,
  languageNameFor,
  languageOptions
} from "./general-model";

let h: Harness | null = null;
afterEach(async () => {
  await h?.dispose();
  h = null;
});

const ids = (harness: Harness) =>
  [...harness.dom.document.querySelectorAll("[data-setting-id]")].map((element) =>
    element.getAttribute("data-setting-id")
  );

describe("General, drawn from the registry", () => {
  it("renders every registry entry of the section and only those, in the registry's order", async () => {
    h = await mountSection({ section: "general" });
    expect(h.frame().getAttribute("data-surface")).toBe("settings");
    expect(h.frame().getAttribute("data-state")).toBe("success");
    const expected = settingsRegistryV2
      .filter((entry) => entry.section === "general")
      .map((entry) => entry.id);
    expect(ids(h)).toEqual(expected);
    expect(expected).toEqual(["language", "contentLanguage", "themeMode"]);
  });

  it("has no density, open-in or reduced-motion row (S13)", async () => {
    h = await mountSection({ section: "general", locale: "pt-BR" });
    for (const word of ["Densidade", "Abrir em", "Reduzir animações"])
      expect(h.text()).not.toContain(word);
    expect(ids(h).some((id) => /density|openIn|motion/iu.test(id ?? ""))).toBe(false);
  });

  it("shows the theme as three choices with the saved one pressed, in the person's language", async () => {
    h = await mountSection({
      section: "general",
      locale: "pt-BR",
      answers: {
        "settings.describe": describeFixture({
          themeMode: { value: "light", default: "dark", changed: true }
        })
      }
    });
    const group = h.row("themeMode")!.querySelector('[role="group"][aria-label="Tema"]')!;
    const items = [...group.querySelectorAll("button")];
    expect(items.map((item) => item.textContent)).toEqual(["Sistema", "Claro", "Escuro"]);
    expect(items.map((item) => item.getAttribute("aria-pressed"))).toEqual([
      "false",
      "true",
      "false"
    ]);
    expect(h.row("themeMode")!.textContent).toContain("Padrão:Escuro");
  });

  it("saves a theme through main and keeps it on screen at once", async () => {
    h = await mountSection({
      section: "general",
      answers: { "settings.updateApp": (update: unknown) => Promise.resolve(update) }
    });
    await h.click(h.button("Light", h.row("themeMode")!));
    expect(
      h.calls.filter((call) => call.path === "settings.updateApp").map((call) => call.args[0])
    ).toEqual([{ themeMode: "light" }]);
    expect(h.button("Light", h.row("themeMode")!)?.getAttribute("aria-pressed")).toBe("true");
  });

  it("puts the saved value back and says so in one line when a save fails", async () => {
    h = await mountSection({
      section: "general",
      answers: { "settings.updateApp": () => Promise.reject(new Error("closed")) }
    });
    await h.click(h.button("Light", h.row("themeMode")!));
    await h.settle();
    expect(h.button("Dark", h.row("themeMode")!)?.getAttribute("aria-pressed")).toBe("true");
    expect(h.row("themeMode")!.textContent).toContain(
      "This could not be saved. Nothing was changed."
    );
  });

  it("lists the five languages by their own names and saves the notes language", async () => {
    expect(languageOptions().map((option) => option.label)).toEqual([
      "English",
      "Português (Brasil)",
      "Italiano",
      "Français",
      "Español"
    ]);
    expect(languageName("pt-BR")).toBe("Português (Brasil)");
    h = await mountSection({
      section: "general",
      answers: {
        "settings.updateApp": (update: unknown) => Promise.resolve(update)
      }
    });
    const select = h.row("contentLanguage")!.querySelector("select")!;
    await h.dom.act(
      () =>
        void (
          Object.entries(select).find(([name]) =>
            name.startsWith("__reactProps$")
          )![1] as unknown as {
            onChange: (event: unknown) => void;
          }
        ).onChange({ target: { value: "es" }, currentTarget: { value: "es" } })
    );
    expect(
      h.calls.filter((call) => call.path === "settings.updateApp").map((call) => call.args[0])
    ).toEqual([{ contentLanguage: "es" }]);
  });

  it("names the macOS language as the default of both languages, and points the changed notes language at Knowledge", async () => {
    h = await mountSection({
      section: "general",
      locale: "pt-BR",
      answers: {
        "settings.describe": describeFixture({
          contentLanguage: { value: "en", default: "pt-BR", changed: true },
          language: { value: "pt-BR", default: "pt-BR" }
        })
      }
    });
    const notes = h.row("contentLanguage")!;
    expect(notes.textContent).toContain("Padrão:igual ao do macOS, Português (Brasil)");
    expect(notes.textContent).toContain("Conhecimento › Descrições das conexões");
    // The app language is at its default: no marker, no pointer.
    expect(h.row("language")!.hasAttribute("data-changed")).toBe(false);
    expect(h.row("language")!.textContent).not.toContain("Conhecimento");
  });

  it("names the notes' language for the window's language, with its own name in brackets, and the app's language by its own name only", async () => {
    expect(languageNameFor("en", "pt-BR")).toBe("Inglês (English)");
    expect(languageNameFor("pt-BR", "pt-BR")).toBe("Português (Brasil)");
    expect(languageNameFor("en", "en")).toBe("English");
    expect(languageNameFor("es", "en")).toBe("Spanish (Español)");
    expect(contentLanguageOptions("pt-BR").find((option) => option.value === "en")?.label).toBe(
      "Inglês (English)"
    );
    expect(languageOptions().find((option) => option.value === "en")?.label).toBe("English");
    h = await mountSection({ section: "general", locale: "pt-BR" });
    const options = (id: string) =>
      [...h!.row(id)!.querySelectorAll("option")].map((option) => option.textContent);
    expect(options("contentLanguage")).toContain("Inglês (English)");
    expect(options("language")).toContain("English");
    expect(options("language")).not.toContain("Inglês (English)");
  });

  it("reads again nothing of its own: the values come from settings.describe alone", async () => {
    h = await mountSection({ section: "general" });
    expect(h.calls.map((call) => call.path)).toEqual(["settings.describe"]);
  });

  it("shows the default theme on its screen: dark chosen, no changed marker on that row", () => {
    // The screen's theme row follows the theme the capture is drawn in (dark by default, here).
    const described = (
      screenFixtures.success?.["settings.describe"] as () => ReturnType<typeof describeFixture>
    )();
    const theme = described.entries.find((entry) => entry.id === "themeMode");
    expect(theme).toMatchObject({ value: "dark", default: "dark", changed: false });
    // The row that carries the marker on that screen is the notes language.
    expect(described.entries.filter((entry) => entry.changed).map((entry) => entry.id)).toEqual([
      "contentLanguage"
    ]);
  });
});
