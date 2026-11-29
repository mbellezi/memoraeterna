import { parseHTML } from "linkedom";
import { afterEach, describe, expect, it, vi } from "vitest";

import { transcriptLimits } from "./config.js";
import {
  pageTranscriptSchema,
  readYouTubeTranscriptInPage,
  type TranscriptLimits
} from "./youtube-transcript.js";

const limits: TranscriptLimits = { ...transcriptLimits, waitMs: 300, pollMs: 20 };

const line = (time: string, text: string) =>
  `<transcript-segment-view-model><div class="ytwTranscriptSegmentViewModelTimestamp">${time}</div>` +
  `<span role="text">${text}</span></transcript-segment-view-model>`;

/**
 * A watch page: the description's "Show transcript" button and, when pressed, YouTube's panel drawing
 * `lines` (after `delayMs`). `stale` lines are already in the page, left from an earlier video.
 */
function page(options: { lines?: string[]; stale?: string[]; button?: boolean; delayMs?: number }) {
  const { document } = parseHTML(
    `<html><body>
      ${options.button === false ? "" : "<ytd-video-description-transcript-section-renderer><button>Show transcript</button></ytd-video-description-transcript-section-renderer>"}
      <ytd-engagement-panel-section-list-renderer id="panel"><div id="header"><div id="visibility-button"><button aria-label="Close">x</button></div></div><div id="body">${(options.stale ?? []).join("")}</div></ytd-engagement-panel-section-list-renderer>
    </body></html>`
  );
  const closed = vi.fn();
  document.querySelector("#visibility-button button")!.addEventListener("click", closed);
  document
    .querySelector("ytd-video-description-transcript-section-renderer button")
    ?.addEventListener("click", () =>
      setTimeout(() => {
        // YouTube draws the panel anew: the stale lines go, the video's lines come.
        document.querySelector("#body")!.innerHTML = (options.lines ?? []).join("");
      }, options.delayMs ?? 30)
    );
  vi.stubGlobal("document", document);
  return { closed };
}

/** Runs the reader as Chrome does: its source alone, in a scope holding only the page's globals. */
function run(override: Partial<TranscriptLimits> = {}) {
  const injected = new Function(
    `return (${readYouTubeTranscriptInPage.toString()})`
  )() as typeof readYouTubeTranscriptInPage;
  return injected({ ...limits, ...override });
}

afterEach(() => vi.unstubAllGlobals());

describe("the transcript read from a YouTube page (F7, the owner's request of 11-29)", () => {
  it("presses “Show transcript”, reads each line's time and text, and closes the panel", async () => {
    const { closed } = page({
      lines: [
        line("0:00", "Tradutor: Leonardo"),
        line("0:12", "Ontem,  eu estava"),
        line("1:02:03", "Fim.")
      ]
    });
    const read = await run();
    expect(read).toEqual({
      segments: [
        { startMs: 0, text: "Tradutor: Leonardo" },
        { startMs: 12_000, text: "Ontem, eu estava" },
        { startMs: 3_723_000, text: "Fim." }
      ]
    });
    expect(pageTranscriptSchema(transcriptLimits).safeParse(read).success).toBe(true);
    expect(closed).toHaveBeenCalledTimes(1);
  });

  it("never reads lines left from an earlier video: only lines drawn after the press count", async () => {
    page({ stale: [line("0:05", "Outro vídeo")], lines: [] });
    expect(await run()).toBeNull();
    page({ stale: [line("0:05", "Outro vídeo")], lines: [line("0:01", "Este vídeo")] });
    expect(await run()).toEqual({ segments: [{ startMs: 1_000, text: "Este vídeo" }] });
  });

  it("is nothing without the button, or when the panel draws nothing in time", async () => {
    page({ button: false });
    expect(await run()).toBeNull();
    page({ lines: [line("0:01", "Tarde demais")], delayMs: 500 });
    expect(await run()).toBeNull();
  });

  it("keeps a line with no time at the time before it, and stops at the most lines", async () => {
    page({
      lines: [line("0:10", "Um"), line("", "Dois"), line("0:30", "Três"), line("0:40", "Quatro")]
    });
    expect(await run({ segmentsMax: 3 })).toEqual({
      segments: [
        { startMs: 10_000, text: "Um" },
        { startMs: 10_000, text: "Dois" },
        { startMs: 30_000, text: "Três" }
      ]
    });
  });
});
