import { useEffect, useState } from "react";
import { parseObjectAddress } from "@app/domain";

import type { QuestionView } from "../../../../shared/ipc-questions";
import { numberCitations, storedParagraphs } from "../ask/answer-model";

/**
 * Where a passage landing came from (design record 6.4, "Passage landing"): the Question whose
 * citation opened the source on this passage, and that citation's number as the answer's chips
 * show it. The landing is not told: it is read from where the panel was reached from (the previous
 * entry of its own history, or the panel to its left), so Back (⌘[) walks to the answer and a
 * restored stack lands the same way. A passage the newest answer does not cite under that number
 * (an answer still being written, a later version) keeps the Question without a number.
 */
export interface CitationOrigin {
  /** The Question's own text. */
  question: string;
  /** The citation's number in the newest stored answer; null when it cites no such passage. */
  number: number | null;
}

/** The passage a source address names, or null when it names none. */
function passageAnchorOf(address: string): { sourceId: string; passage: string } | null {
  const parsed = parseObjectAddress(address);
  if (parsed?.kind !== "source" || !parsed.anchor?.passage) return null;
  return { sourceId: parsed.id, passage: parsed.anchor.passage };
}

/** The Question an opener names, or null when the panel was not reached from a Question. */
export function questionIdOf(opener: string | undefined): string | null {
  const parsed = opener ? parseObjectAddress(opener) : null;
  return parsed?.kind === "question" ? parsed.id : null;
}

/** The origin of a landing on `address` from `question`; null when the address names no passage. */
export function citationOriginOf(question: QuestionView, address: string): CitationOrigin | null {
  const landed = passageAnchorOf(address);
  if (!landed) return null;
  const newest = question.answers.at(-1);
  const { sources } = numberCitations(newest ? storedParagraphs(newest) : []);
  const entry = sources.find((candidate) => {
    const cited = candidate.open ? passageAnchorOf(candidate.open) : null;
    return cited?.sourceId === landed.sourceId && cited.passage === landed.passage;
  });
  return { question: question.text, number: entry?.number ?? null };
}

/**
 * Reads the Question a source panel was reached from, once per address and opener, while the panel
 * is on screen: null while nothing is known, when the address names no passage, when the opener is
 * no Question, or when the read fails (the landing then reads as a plain cited passage).
 */
export function useCitationOrigin(
  address: string,
  opener: string | undefined,
  active: boolean
): CitationOrigin | null {
  const questionId = passageAnchorOf(address) ? questionIdOf(opener) : null;
  const key = questionId ? `${questionId} ${address}` : null;
  const [read, setRead] = useState<{ key: string; origin: CitationOrigin | null } | null>(null);
  useEffect(() => {
    if (!key || !questionId || !active || read?.key === key) return undefined;
    let live = true;
    const done = (origin: CitationOrigin | null) => {
      if (live) setRead({ key, origin });
    };
    const get = async () => window.app.questions.get({ id: questionId });
    get()
      .then((question) => done(question ? citationOriginOf(question, address) : null))
      .catch(() => done(null));
    return () => {
      live = false;
    };
  }, [key, questionId, address, active, read?.key]);
  return key && read?.key === key ? read.origin : null;
}
