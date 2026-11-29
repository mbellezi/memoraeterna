import { describe, expect, it, vi } from "vitest";

import {
  captionCues,
  transcriptOrder,
  transcriptParagraphs,
  YouTubeService,
  type CaptionTrack
} from "./youtube-service.js";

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
      captionTracksMax: 20,
      captionTracksScannedMax: 200,
      captionFetchesMax: 3
    });
    await expect(slowInfo.capture("dQw4w9WgXcQ")).rejects.toThrow("errors.youtube.timeout");
    const slowTranscript = new YouTubeService(
      async () => ({ basic_info: { title: "Slow" }, getTranscript: () => never }),
      {
        infoTimeoutMs: 1_000,
        transcriptTimeoutMs: 20,
        captionTracksMax: 20,
        captionTracksScannedMax: 200,
        captionFetchesMax: 3
      }
    );
    const result = await slowTranscript.capture("dQw4w9WgXcQ");
    expect(result.transcriptAvailable).toBe(false);
    expect(result.markdown).toBe("# Slow");
  });
});

const track = (languageCode: string, kind: CaptionTrack["kind"] = "standard") => ({
  languageCode,
  kind
});
const codes = (tracks: readonly CaptionTrack[]) =>
  tracks.map((entry) => `${entry.languageCode}${entry.kind === "asr" ? "*" : ""}`);
const timedtext = (lang: string, kind?: string) =>
  `https://www.youtube.com/api/timedtext?v=dQw4w9WgXcQ&lang=${lang}${kind ? `&kind=${kind}` : ""}`;
const json3 = (...lines: string[]) => ({
  events: [
    { tStartMs: 0, dDurationMs: 9_000 },
    ...lines.map((line, at) => ({ tStartMs: at * 2_000, segs: [{ utf8: line }] }))
  ]
});

describe("the video's transcript, chosen by the person's languages (F7, the owner's rule of 11-29)", () => {
  it("tries the person's language, then English, then the video's own, then any", () => {
    const tracks = [
      track("sq"),
      track("en", "asr"),
      track("fr"),
      track("pt-PT"),
      track("en"),
      track("pt-BR")
    ];
    expect(codes(transcriptOrder(tracks, ["pt-BR"]))).toEqual([
      "pt-BR",
      "pt-PT",
      "en",
      "en*",
      "sq",
      "fr"
    ]);
    // No caption in the person's language: English, a person's before the automatic one.
    expect(
      codes(transcriptOrder([track("en", "asr"), track("de"), track("en")], ["pt-BR"]))
    ).toEqual(["en", "en*", "de"]);
    // Neither: the language the video speaks (its automatic track's), its person's captions first.
    expect(
      codes(transcriptOrder([track("de"), track("ja", "asr"), track("ja")], ["pt-BR", "pt-BR"]))
    ).toEqual(["ja", "ja*", "de"]);
    // The interface's language is the next choice when the content language has none.
    expect(codes(transcriptOrder([track("en"), track("es")], ["pt-BR", "es"]))).toEqual([
      "es",
      "en"
    ]);
  });

  it("reads the chosen track's captions as the transcript, past the tracks it records", async () => {
    const listed = [
      ...Array.from({ length: 24 }, (_, at) => ({
        language_code: `x${String.fromCharCode(97 + (at % 26))}${String.fromCharCode(97 + Math.floor(at / 26))}`,
        base_url: timedtext(`x${at}`)
      })),
      { language_code: "en", kind: "asr", base_url: timedtext("en", "asr") },
      { language_code: "pt-BR", base_url: timedtext("pt-BR") }
    ];
    const fetched: string[] = [];
    const service = new YouTubeService(
      async () => ({ basic_info: { title: "A talk" }, captions: { caption_tracks: listed } }),
      undefined,
      {
        preferredLanguages: async () => ["pt-BR", "en"],
        fetchCaptions: async (url) => {
          fetched.push(url);
          return Response.json(json3("Olá a todos.", "Hoje falo de\nfermentação."));
        }
      }
    );
    const result = await service.capture("dQw4w9WgXcQ");
    expect(fetched).toHaveLength(1);
    expect(new URL(fetched[0]!).searchParams.get("lang")).toBe("pt-BR");
    expect(new URL(fetched[0]!).searchParams.get("fmt")).toBe("json3");
    expect(result.markdown).toContain("## Transcript\n\nOlá a todos. Hoje falo de fermentação.");
    expect(result.transcript).toBe("Olá a todos. Hoje falo de fermentação.");
    expect(result.metadata).toMatchObject({
      transcriptAvailable: true,
      transcriptOrigin: "youtube_captions",
      transcriptLanguage: "pt-BR",
      transcriptKind: "standard"
    });
    expect(result.language).toBe("en");
  });

  it("tries the next track when one fails or is empty, and the panel last", async () => {
    const service = new YouTubeService(
      async () => ({
        basic_info: { title: "A talk" },
        captions: {
          caption_tracks: [
            { language_code: "pt", base_url: timedtext("pt") },
            { language_code: "en", base_url: timedtext("en") },
            { language_code: "fr", base_url: timedtext("fr") },
            { language_code: "de", base_url: "https://example.com/api/timedtext?lang=de" }
          ]
        },
        getTranscript: async () => ({ segments: [{ start_ms: 0, snippet: { text: "Painel." } }] })
      }),
      undefined,
      {
        preferredLanguages: async () => ["pt-BR"],
        fetchCaptions: async (url) => {
          const lang = new URL(url).searchParams.get("lang");
          if (lang === "pt") return new Response("", { status: 403 });
          if (lang === "en") return Response.json({ events: [] });
          return Response.json(json3("Bonjour."));
        }
      }
    );
    const result = await service.capture("dQw4w9WgXcQ");
    expect(result.markdown).toContain("Bonjour.");
    expect(result.metadata.transcriptLanguage).toBe("fr");

    const none = new YouTubeService(
      async () => ({
        basic_info: { title: "A talk" },
        captions: {
          caption_tracks: [{ language_code: "de", base_url: "https://example.com/x?lang=de" }]
        },
        getTranscript: async () => ({ segments: [{ start_ms: 0, snippet: { text: "Painel." } }] })
      }),
      undefined,
      { fetchCaptions: async () => Response.json(json3("never")) }
    );
    const panel = await none.capture("dQw4w9WgXcQ");
    expect(panel.markdown).toContain("Painel.");
    expect(panel.markdown).not.toContain("never");
    expect(panel.metadata.transcriptLanguage).toBeUndefined();
  });

  it("joins caption lines into paragraphs", () => {
    expect(
      captionCues({
        events: [
          { tStartMs: 5, segs: [{ utf8: "a" }, { utf8: " b\n" }] },
          { segs: [{ utf8: "\n" }] }
        ]
      })
    ).toEqual([{ startMs: 5, text: "a b" }]);
    const sentence = "Uma frase com algumas palavras.";
    const cues = Array.from({ length: 40 }, (_, at) => ({ startMs: at * 2_000, text: sentence }));
    const paragraphs = transcriptParagraphs(cues);
    expect(paragraphs.length).toBeGreaterThan(1);
    for (const paragraph of paragraphs) expect(paragraph.length).toBeLessThan(700);
    expect(paragraphs.join(" ")).toBe(cues.map((cue) => cue.text).join(" "));
    // A long pause starts a paragraph; automatic captions with no punctuation are cut when long.
    expect(
      transcriptParagraphs([
        { startMs: 0, text: "um" },
        { startMs: 20_000, text: "dois" }
      ])
    ).toEqual(["um", "dois"]);
    const bare = Array.from({ length: 200 }, (_, at) => ({
      startMs: at * 1_000,
      text: "palavras sem ponto"
    }));
    for (const paragraph of transcriptParagraphs(bare))
      expect(paragraph.length).toBeLessThan(1_300);
  });

  it("says the captions were refused for now on a 429, and asks no further track", async () => {
    let asked = 0;
    const service = new YouTubeService(
      async () => ({
        basic_info: { title: "A talk" },
        captions: {
          caption_tracks: [
            { language_code: "pt-BR", base_url: timedtext("pt-BR") },
            { language_code: "en", base_url: timedtext("en") }
          ]
        }
      }),
      undefined,
      {
        fetchCaptions: async () => {
          asked += 1;
          return new Response("", { status: 429 });
        }
      }
    );
    const result = await service.capture("dQw4w9WgXcQ");
    expect(asked).toBe(1);
    expect(result).toMatchObject({
      transcriptAvailable: false,
      transcriptBlocked: true,
      transcript: ""
    });
    expect(result.metadata.transcriptBlocked).toBe(true);
  });

  it("is not blocked when the video lists no captions", async () => {
    const service = new YouTubeService(async () => ({ basic_info: { title: "Silent" } }));
    expect(await service.capture("dQw4w9WgXcQ")).toMatchObject({
      transcriptBlocked: false,
      transcript: ""
    });
  });

  it("uses the transcript read from the page as it is, and reads no caption", async () => {
    const fetchCaptions = vi.fn(async () => Response.json(json3("never")));
    const service = new YouTubeService(
      async () => ({
        basic_info: { title: "A talk" },
        captions: { caption_tracks: [{ language_code: "en", base_url: timedtext("en") }] }
      }),
      undefined,
      { fetchCaptions }
    );
    const result = await service.capture("dQw4w9WgXcQ", undefined, [
      { startMs: 0, text: "Olá a todos." },
      { startMs: 2_000, text: "Hoje falo de fermentação." }
    ]);
    expect(fetchCaptions).not.toHaveBeenCalled();
    expect(result.transcript).toBe("Olá a todos. Hoje falo de fermentação.");
    expect(result.metadata).toMatchObject({
      transcriptAvailable: true,
      transcriptOrigin: "youtube_page"
    });
    expect(result.metadata.transcriptLanguage).toBeUndefined();
  });
});
