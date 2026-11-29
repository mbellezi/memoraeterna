import { z } from "zod";

/** The bounds of reading a video's transcript from its page. */
export interface TranscriptLimits {
  /** How long the page's transcript panel may take to show its lines. */
  waitMs: number;
  /** How often the panel is looked at while it loads. */
  pollMs: number;
  /** The lines read at most. */
  segmentsMax: number;
  /** A line's characters at most. */
  segmentMaxChars: number;
}

export interface PageTranscript {
  segments: { startMs: number; text: string }[];
}

/**
 * Runs INSIDE a YouTube watch page, injected on demand by `chrome.scripting.executeScript` (F7, the
 * owner's request of 11-29: the transcript comes from the page he has open, not from the desktop,
 * which YouTube may refuse for a while). It does what a person does: presses the description's
 * "Show transcript" button, waits for the panel's lines, reads their time and text, and closes the
 * panel it opened. Only lines drawn after the press count, so a panel left from another video of
 * this tab is never read; nothing drawn in time is `null` (the desktop then reads the captions).
 * YouTube chooses the transcript's language (the person's, when the video has it).
 *
 * Like `extractPageInPage`, the function is serialized: everything it uses is nested or in `args`.
 */
export async function readYouTubeTranscriptInPage(
  limits: TranscriptLimits
): Promise<PageTranscript | null> {
  const segmentSelector = "transcript-segment-view-model, ytd-transcript-segment-renderer";
  const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
  const collapse = (value: string | null | undefined) => (value ?? "").replace(/\s+/g, " ").trim();
  /** "1:02:03" → milliseconds; anything else is unknown. */
  const startOf = (label: string): number | null => {
    if (!/^\d{1,2}(?::\d{1,2}){1,2}$/.test(label)) return null;
    return label.split(":").reduce((total, part) => total * 60 + Number(part), 0) * 1000;
  };
  const before = new Set(document.querySelectorAll(segmentSelector));
  const fresh = () =>
    [...document.querySelectorAll<HTMLElement>(segmentSelector)].filter(
      (element) => !before.has(element)
    );
  const read = (elements: HTMLElement[]) => {
    const segments: PageTranscript["segments"] = [];
    for (const element of elements) {
      const text = collapse(
        element.querySelector('span[role="text"], .segment-text')?.textContent
      ).slice(0, limits.segmentMaxChars);
      const start = startOf(
        collapse(
          element.querySelector(".ytwTranscriptSegmentViewModelTimestamp, .segment-timestamp")
            ?.textContent
        )
      );
      if (text) segments.push({ startMs: start ?? segments.at(-1)?.startMs ?? 0, text });
      if (segments.length >= limits.segmentsMax) break;
    }
    return segments;
  };

  const button = document.querySelector<HTMLElement>(
    "ytd-video-description-transcript-section-renderer button"
  );
  if (!button) return null;
  button.click();
  let elements: HTMLElement[] = [];
  let count = -1;
  const deadline = Date.now() + limits.waitMs;
  // The lines arrive in one go or a few: read once their count holds still.
  while (Date.now() < deadline) {
    await sleep(limits.pollMs);
    elements = fresh();
    if (elements.length > 0 && elements.length === count) break;
    count = elements.length;
  }
  const segments = read(elements);
  const panel = elements[0]?.closest("ytd-engagement-panel-section-list-renderer");
  panel
    ?.querySelector<HTMLElement>(
      '#header #visibility-button button, #header button[aria-label], button[aria-label*="Close" i]'
    )
    ?.click();
  return segments.length > 0 ? { segments } : null;
}

/** What the injected reader may hand back, checked like the page extractor's result. */
export function pageTranscriptSchema(limits: TranscriptLimits) {
  return z
    .object({
      segments: z
        .array(
          z
            .object({
              startMs: z.number().int().min(0).max(86_400_000),
              text: z.string().min(1).max(limits.segmentMaxChars)
            })
            .strict()
        )
        .min(1)
        .max(limits.segmentsMax)
    })
    .strict();
}
