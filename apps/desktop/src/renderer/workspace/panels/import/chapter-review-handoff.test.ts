import { describe, expect, it, vi } from "vitest";

import { createChapterReviewHandoff, type ChapterReviewRequest } from "./chapter-review-handoff";

const request: ChapterReviewRequest = {
  file: {
    fileToken: "00000000-0000-4000-8000-000000000301",
    fileName: "os-sertoes.pdf",
    mimeType: "application/pdf",
    draft: { values: {}, provenance: {} } as ChapterReviewRequest["file"]["draft"]
  },
  sourceType: "Book"
};

describe("the chapter review handed from a quick add to the import panel", () => {
  it("is taken by the open panel when it is free, and refused when it holds other work", () => {
    const handoff = createChapterReviewHandoff();
    const taken: ChapterReviewRequest[] = [];
    let free = true;
    handoff.onOffer((offered) => {
      if (!free) return false;
      taken.push(offered);
      return true;
    });
    expect(handoff.offer(request)).toBe("taken");
    expect(taken).toEqual([request]);
    free = false;
    expect(handoff.offer(request)).toBe("busy");
    expect(taken).toHaveLength(1);
  });

  it("waits for the panel the app opens, which takes it when it mounts", async () => {
    const handoff = createChapterReviewHandoff();
    const refused = vi.fn();
    expect(handoff.offer(request, refused)).toBe("waiting");
    const listener = vi.fn(() => true);
    handoff.onOffer(listener);
    await Promise.resolve();
    expect(listener).toHaveBeenCalledWith(request);
    expect(refused).not.toHaveBeenCalled();
    // Taken once: a second panel that mounts later is offered nothing.
    const second = vi.fn(() => true);
    handoff.onOffer(second);
    await Promise.resolve();
    expect(second).not.toHaveBeenCalled();
  });

  it("tells the quick add when the panel that mounted could not take it", async () => {
    const handoff = createChapterReviewHandoff();
    const refused = vi.fn();
    handoff.offer(request, refused);
    handoff.onOffer(() => false);
    await Promise.resolve();
    expect(refused).toHaveBeenCalledTimes(1);
  });

  it("tells the quick add when the panel left before it could answer", async () => {
    const handoff = createChapterReviewHandoff();
    const refused = vi.fn();
    handoff.offer(request, refused);
    const stop = handoff.onOffer(() => true);
    stop();
    await Promise.resolve();
    expect(refused).toHaveBeenCalledTimes(1);
  });
});
