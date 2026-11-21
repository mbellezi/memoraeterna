import { describe, expect, it } from "vitest";

import { citationOriginOf, questionIdOf } from "./citation-origin";
import {
  paperAddress,
  paperQuestionAddress,
  paperQuestionFixture,
  sourceFixtureAddress
} from "./source-panel-fixtures";
import { quotedQuestion } from "./source-tab-bodies";

// Gate U2, the interactions' first reading (both critics): the source opened from a Question's
// citation said nothing of where it came from. The landing now reads its origin from where the
// panel was reached from (design record 6.4): the Question and the citation's number.

describe("a passage landing's origin", () => {
  it("is the Question the panel was reached from, with the number its chips give the passage", () => {
    expect(questionIdOf(paperQuestionAddress)).toBe(paperQuestionFixture().id);
    expect(citationOriginOf(paperQuestionFixture(), paperAddress)).toEqual({
      question: "How does what we remember fade as time passes after learning something new?",
      number: 2
    });
  });

  it("keeps the Question without a number when its newest answer cites no such passage", () => {
    const running = { ...paperQuestionFixture(), status: "running" as const, answers: [] };
    expect(citationOriginOf(running, paperAddress)).toEqual({
      question: running.text,
      number: null
    });
    const other = `${sourceFixtureAddress}#passage=00000000-0000-4000-8000-0000000000ff`;
    expect(citationOriginOf(paperQuestionFixture(), other)?.number).toBeNull();
  });

  it("is nothing for an address without a passage or an opener that is no Question", () => {
    expect(citationOriginOf(paperQuestionFixture(), sourceFixtureAddress)).toBeNull();
    expect(questionIdOf(sourceFixtureAddress)).toBeNull();
    expect(questionIdOf("memora://explore")).toBeNull();
    expect(questionIdOf(undefined)).toBeNull();
  });

  it("quotes a long Question up to its last whole word, never inside one", () => {
    expect(quotedQuestion("Why do fermented foods keep?")).toBe("Why do fermented foods keep?");
    const long = quotedQuestion(
      "How does what we remember fade as time passes after learning something new?"
    );
    expect(long).toBe("How does what we remember fade as time passes after learning…");
    expect(long.length).toBeLessThanOrEqual(65);
  });
});
