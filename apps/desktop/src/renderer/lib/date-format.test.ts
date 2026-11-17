import { createTranslator } from "@app/i18n";
import { describe, expect, it } from "vitest";

import { formatNoteDate } from "../components/note-page/note-page-model";
import { whenText } from "../workspace/destinations/home/home-text";
import { dateTime, shortDate } from "./date-format";

const now = new Date(2026, 10, 17, 4, 0);
const at = new Date(2026, 10, 3, 18, 20);

describe("the app's one date", () => {
  it("is the day and month without filler, the year only in another year", () => {
    expect(shortDate("pt-BR", at, now)).toBe("3 nov");
    expect(shortDate("en", at, now)).toBe("Nov 3");
    expect(shortDate("pt-BR", new Date(2025, 10, 3), now)).toBe("3 nov 2025");
    expect(dateTime("pt-BR", at, now)).toBe("3 nov, 18:20");
  });

  it("reads the same on the note page and on Home", () => {
    const note = formatNoteDate(at.toISOString(), "pt-BR", now.getTime());
    expect(note).toBe("3 nov, 18:20");
    expect(whenText(createTranslator("pt-BR"), at, now.getTime())).toBe(note);
  });
});
