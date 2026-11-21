import { describe, expect, it } from "vitest";

import { YouTubeService } from "./youtube-service.js";

describe("YouTubeService", () => {
  it("normalizes mocked metadata and transcript to Markdown", async () => {
    const service = new YouTubeService(async () => ({
      basic_info: { title: "A video", author: "A channel", duration: 42 },
      getTranscript: async () => ({
        transcript: {
          segments: [
            { start_ms: 0, snippet: { text: "First idea." } },
            { start_ms: 1000, snippet: { text: "Second idea." } }
          ]
        }
      })
    }));
    const result = await service.capture("dQw4w9WgXcQ");
    expect(result.markdown).toContain("## Transcript");
    expect(result.markdown).toContain("First idea.");
    expect(result.metadata.transcriptAvailable).toBe(true);
  });

  it("keeps the capture useful when a transcript is unavailable", async () => {
    const service = new YouTubeService(async () => ({
      basic_info: { title: "No captions" },
      getTranscript: async () => {
        throw new Error("unavailable");
      }
    }));
    const result = await service.capture("dQw4w9WgXcQ");
    expect(result.markdown).toBe("# No captions");
    expect(result.metadata.transcriptAvailable).toBe(false);
    expect(result.metadata.transcriptOrigin).toBe("none");
  });

  it("records the video id, platform, channel, spoken language and transcript origin", async () => {
    const service = new YouTubeService(async () => ({
      basic_info: {
        title: "A talk",
        author: "Author name",
        channel: { id: "UC123", name: "The channel" },
        duration: 90
      },
      captions: {
        caption_tracks: [
          { language_code: "en", kind: undefined },
          { language_code: "pt-BR", kind: "asr" },
          { language_code: "../bad", kind: "asr" }
        ]
      },
      getTranscript: async () => ({ segments: [{ start_ms: 0, snippet: { text: "Olá." } }] })
    }));
    const result = await service.capture("dQw4w9WgXcQ");
    expect(result.language).toBe("pt-BR");
    expect(result.metadata).toMatchObject({
      videoId: "dQw4w9WgXcQ",
      platform: "youtube",
      channel: "The channel",
      channelId: "UC123",
      author: "Author name",
      durationSeconds: 90,
      transcriptAvailable: true,
      transcriptOrigin: "youtube_captions",
      captionTracks: [
        { languageCode: "en", kind: "standard" },
        { languageCode: "pt-BR", kind: "asr" }
      ]
    });
  });

  it("leaves the language unknown without an automatic caption track", async () => {
    const service = new YouTubeService(async () => ({
      basic_info: { title: "Manual captions" },
      captions: { caption_tracks: [{ language_code: "fr" }] }
    }));
    expect((await service.capture("dQw4w9WgXcQ")).language).toBe("und");
  });

  it("bounds reading the details and the transcript", async () => {
    const never = new Promise<never>(() => undefined);
    const slowInfo = new YouTubeService(async () => never, {
      infoTimeoutMs: 20,
      transcriptTimeoutMs: 20,
      captionTracksMax: 20
    });
    await expect(slowInfo.capture("dQw4w9WgXcQ")).rejects.toThrow("errors.youtube.timeout");
    const slowTranscript = new YouTubeService(
      async () => ({ basic_info: { title: "Slow" }, getTranscript: () => never }),
      { infoTimeoutMs: 1_000, transcriptTimeoutMs: 20, captionTracksMax: 20 }
    );
    const result = await slowTranscript.capture("dQw4w9WgXcQ");
    expect(result.transcriptAvailable).toBe(false);
    expect(result.markdown).toBe("# Slow");
  });
});
