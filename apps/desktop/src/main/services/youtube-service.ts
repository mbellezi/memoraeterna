import { networkConfig } from "../config/network.js";

export interface YouTubeCaptureResult {
  title: string;
  markdown: string;
  /** The spoken language when the captions say it (an automatic track's code), else "und". */
  language: string;
  transcriptAvailable: boolean;
  /** The transcript's paragraphs alone ("" without one), for a composer that asks for it again. */
  transcript: string;
  /**
   * No transcript because the platform refused the caption reads for now (HTTP 429: too many
   * requests from this address); reading it again later may work (F7, the owner's request).
   */
  transcriptBlocked: boolean;
  metadata: Record<string, unknown>;
}

interface YouTubeInfoLike {
  basic_info?: Record<string, unknown>;
  captions?: { caption_tracks?: unknown };
  getTranscript?: () => Promise<unknown>;
}

/** How a video's captions are read (F7: the transcript is chosen by the person's languages). */
export interface CaptionReading {
  /**
   * The person's languages, the most preferred first (the app's content language, then its
   * interface language). A transcript in one of them is chosen first, then English, then any.
   */
  preferredLanguages?: () => Promise<readonly string[]>;
  /** Fetches a caption track's address; the main process passes its own network stack. */
  fetchCaptions?: (url: string, init: RequestInit) => Promise<Response>;
}

export type YouTubeInfoLoader = (videoId: string) => Promise<YouTubeInfoLike>;

export interface YouTubeLimits {
  infoTimeoutMs: number;
  transcriptTimeoutMs: number;
  /** The caption tracks of a video recorded at most. */
  captionTracksMax: number;
  /** The caption tracks a transcript is chosen from at most. */
  captionTracksScannedMax: number;
  /** The caption tracks fetched at most before the capture goes without a transcript. */
  captionFetchesMax: number;
}

/** A caption track as the platform lists it: its language and whether it is automatic ("asr"). */
export interface CaptionTrack {
  languageCode: string;
  kind: "asr" | "standard";
}

/** A caption track and the platform address its text is read from. */
interface CaptionSource extends CaptionTrack {
  url: string;
}

/** A line of captions: when it is said and what. */
export interface CaptionCue {
  startMs: number;
  text: string;
}

export class YouTubeService {
  public constructor(
    private readonly loadInfo: YouTubeInfoLoader = loadYoutubeInfo,
    private readonly limits: YouTubeLimits = networkConfig.youtube,
    private readonly captions: CaptionReading = {}
  ) {}

  /**
   * Reads a video's details and transcript. Reading the details is bounded and throws
   * `errors.youtube.timeout` or the loader's error; a transcript that is missing, fails or times out
   * leaves the capture without it (`transcriptAvailable: false`). The transcript is a caption track
   * the video lists, chosen in the person's language, then English, then the video's own language,
   * then any (`transcriptOrder`); the platform's transcript panel is the last resort (F7: it now
   * answers 400 to this client).
   */
  public async capture(
    videoId: string,
    fallbackTitle?: string,
    /** The transcript the client read from the video's page (F7): used as it is, no caption read. */
    pageTranscript?: readonly CaptionCue[]
  ): Promise<YouTubeCaptureResult> {
    const info = await withTimeout(this.loadInfo(videoId), this.limits.infoTimeoutMs);
    const basic = info.basic_info ?? {};
    const title = readString(basic.title) ?? fallbackTitle ?? videoId;
    const channel =
      basic.channel && typeof basic.channel === "object"
        ? (basic.channel as Record<string, unknown>)
        : {};
    const author = readString(basic.author) ?? readString(channel.name);
    const channelName = readString(channel.name) ?? author;
    const channelId = readString(channel.id) ?? readString(basic.channel_id);
    const durationSeconds = readNumber(basic.duration);
    const shortDescription = readString(basic.short_description);
    // Every track scanned says the spoken language; the first ones are recorded.
    const scanned = readCaptionTracks(
      info.captions?.caption_tracks,
      this.limits.captionTracksScannedMax
    );
    const tracks = scanned.slice(0, this.limits.captionTracksMax);
    const fromPage = pageTranscript ? transcriptParagraphs(pageTranscript) : [];
    let transcriptSegments: string[] = fromPage;
    let chosen: CaptionTrack | undefined;
    let blocked = false;
    const sources =
      fromPage.length > 0
        ? []
        : readCaptionSources(info.captions?.caption_tracks, this.limits.captionTracksScannedMax);
    for (const source of transcriptOrder(sources, await this.preferredLanguages()).slice(
      0,
      this.limits.captionFetchesMax
    )) {
      try {
        const read = await this.readTrack(source.url);
        // Refused for now: every other track would be too, and asking again prolongs it.
        if (read === "blocked") {
          blocked = true;
          break;
        }
        transcriptSegments = transcriptParagraphs(read);
      } catch {
        transcriptSegments = [];
      }
      if (transcriptSegments.length > 0) {
        chosen = { languageCode: source.languageCode, kind: source.kind };
        break;
      }
    }
    if (transcriptSegments.length === 0 && info.getTranscript) {
      try {
        transcriptSegments = collectTranscriptText(
          await withTimeout(info.getTranscript(), this.limits.transcriptTimeoutMs)
        );
      } catch {
        transcriptSegments = [];
      }
    }
    const transcriptAvailable = transcriptSegments.length > 0;
    const transcriptBlocked = blocked && !transcriptAvailable;
    const sections = [
      `# ${title}`,
      author ? `**Channel:** ${author}` : "",
      shortDescription ? `## Description\n\n${shortDescription}` : "",
      transcriptAvailable ? `## Transcript\n\n${transcriptSegments.join("\n\n")}` : ""
    ].filter(Boolean);
    return {
      title,
      markdown: sections.join("\n\n"),
      language: spokenLanguage(scanned),
      transcriptAvailable,
      transcript: transcriptSegments.join("\n\n"),
      transcriptBlocked,
      metadata: {
        videoId,
        platform: "youtube",
        ...(author ? { author } : {}),
        ...(channelName ? { channel: channelName } : {}),
        ...(channelId ? { channelId } : {}),
        ...(durationSeconds !== undefined ? { durationSeconds } : {}),
        transcriptAvailable,
        // Where the transcript text came from: the page the person had open, the captions, or none.
        transcriptOrigin:
          fromPage.length > 0 ? "youtube_page" : transcriptAvailable ? "youtube_captions" : "none",
        ...(transcriptBlocked ? { transcriptBlocked: true } : {}),
        // The caption track the transcript was read from, when a listed track was.
        ...(chosen ? { transcriptLanguage: chosen.languageCode, transcriptKind: chosen.kind } : {}),
        ...(tracks.length > 0 ? { captionTracks: tracks } : {}),
        metadataEngine: "youtubei.js",
        metadataEngineVersion: "17.2.0"
      }
    };
  }

  /** The person's languages; none when they cannot be read. */
  private async preferredLanguages(): Promise<readonly string[]> {
    try {
      return (await this.captions.preferredLanguages?.()) ?? [];
    } catch {
      return [];
    }
  }

  /** A caption track's lines, read as the platform's JSON captions and bounded in time. */
  private async readTrack(url: string): Promise<CaptionCue[] | "blocked"> {
    const address = new URL(url);
    address.searchParams.set("fmt", "json3");
    const fetcher = this.captions.fetchCaptions ?? ((input, init) => fetch(input, init));
    const response = await withTimeout(
      fetcher(address.toString(), { redirect: "error", headers: { accept: "application/json" } }),
      this.limits.transcriptTimeoutMs
    );
    if (response.status === 429) return "blocked";
    if (!response.ok) return [];
    return captionCues(await withTimeout(response.json(), this.limits.transcriptTimeoutMs));
  }
}

/**
 * The order caption tracks are tried in for a transcript (F7, the owner's rule of 11-29): the
 * person's languages first, then English, then the language the video speaks (its automatic track's),
 * then any. In a language, a person's captions come before automatic ones, and the exact code
 * ("pt-BR") before another of the same language ("pt-PT").
 */
export function transcriptOrder<T extends CaptionTrack>(
  tracks: readonly T[],
  preferred: readonly string[]
): T[] {
  const base = (code: string) => code.toLowerCase().split("-")[0]!;
  const ordered: T[] = [];
  const add = (track: T) => {
    if (!ordered.includes(track)) ordered.push(track);
  };
  const byLanguage = (code: string) => {
    const exact = code.toLowerCase();
    const ranks: ((track: T) => boolean)[] = [
      (track) => track.kind === "standard" && track.languageCode.toLowerCase() === exact,
      (track) => track.kind === "standard" && base(track.languageCode) === base(code),
      (track) => track.kind === "asr" && track.languageCode.toLowerCase() === exact,
      (track) => track.kind === "asr" && base(track.languageCode) === base(code)
    ];
    for (const rank of ranks) for (const track of tracks) if (rank(track)) add(track);
  };
  for (const code of [...preferred, "en"]) if (code.trim()) byLanguage(code.trim());
  const spoken = tracks.find((track) => track.kind === "asr")?.languageCode;
  if (spoken) byLanguage(spoken);
  for (const track of tracks) add(track);
  return ordered;
}

/** The lines of the platform's JSON captions (`fmt=json3`): each event's pieces joined. */
export function captionCues(value: unknown): CaptionCue[] {
  const events =
    value && typeof value === "object" ? (value as { events?: unknown }).events : undefined;
  if (!Array.isArray(events)) return [];
  const cues: CaptionCue[] = [];
  for (const event of events) {
    if (!event || typeof event !== "object") continue;
    const record = event as { tStartMs?: unknown; segs?: unknown };
    if (!Array.isArray(record.segs)) continue;
    const text = record.segs
      .map((seg) =>
        seg && typeof seg === "object" && typeof (seg as { utf8?: unknown }).utf8 === "string"
          ? (seg as { utf8: string }).utf8
          : ""
      )
      .join("")
      .replace(/\s+/gu, " ")
      .trim();
    if (text) cues.push({ startMs: readNumber(record.tStartMs) ?? 0, text });
  }
  return cues;
}

/**
 * Caption lines as paragraphs: the lines run on, and a paragraph ends at a sentence's end once it
 * holds about a paragraph's text, or at a long pause, or when it is long with no sentence's end
 * (automatic captions have no punctuation).
 */
export function transcriptParagraphs(cues: readonly CaptionCue[]): string[] {
  const paragraphs: string[] = [];
  let current = "";
  let lastStart: number | undefined;
  for (const cue of cues) {
    const paused = lastStart !== undefined && cue.startMs - lastStart > 8_000;
    if (current && (paused || current.length >= 1_200)) {
      paragraphs.push(current);
      current = "";
    }
    current = current ? `${current} ${cue.text}` : cue.text;
    lastStart = cue.startMs;
    if (current.length >= 500 && /[.!?…]["”')\]]?$/u.test(current)) {
      paragraphs.push(current);
      current = "";
    }
  }
  if (current) paragraphs.push(current);
  return paragraphs;
}

/** The tracks a transcript may be read from: a listed language and the platform's caption address. */
function readCaptionSources(value: unknown, max: number): CaptionSource[] {
  if (!Array.isArray(value)) return [];
  const sources: CaptionSource[] = [];
  for (const entry of value.slice(0, max)) {
    const [track] = readCaptionTracks([entry], 1);
    const url = readString((entry as { base_url?: unknown } | null)?.base_url);
    if (track && url && isCaptionAddress(url)) sources.push({ ...track, url });
  }
  return sources;
}

/** Only the platform's own caption address is fetched. */
function isCaptionAddress(raw: string): boolean {
  try {
    const url = new URL(raw);
    return (
      url.protocol === "https:" &&
      (url.hostname === "www.youtube.com" || url.hostname === "youtube.com") &&
      url.pathname === "/api/timedtext"
    );
  } catch {
    return false;
  }
}

async function loadYoutubeInfo(videoId: string): Promise<YouTubeInfoLike> {
  const { Innertube } = await import("youtubei.js");
  const client = await Innertube.create({ generate_session_locally: true });
  return (await client.getInfo(videoId)) as unknown as YouTubeInfoLike;
}

/** The spoken language: the automatic track's code (it transcribes the audio), else "und". */
function spokenLanguage(tracks: readonly CaptionTrack[]): string {
  return tracks.find((track) => track.kind === "asr")?.languageCode ?? "und";
}

function readCaptionTracks(value: unknown, max: number): CaptionTrack[] {
  if (!Array.isArray(value)) return [];
  const tracks: CaptionTrack[] = [];
  for (const entry of value.slice(0, max)) {
    if (!entry || typeof entry !== "object") continue;
    const record = entry as Record<string, unknown>;
    const languageCode = readString(record.language_code);
    if (!languageCode || !/^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8}){0,2}$/.test(languageCode)) continue;
    tracks.push({ languageCode, kind: record.kind === "asr" ? "asr" : "standard" });
  }
  return tracks;
}

/** Bounds a platform call; the call itself cannot be aborted, so its late result is ignored. */
function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error("errors.youtube.timeout")), timeoutMs);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

function collectTranscriptText(value: unknown): string[] {
  const result: string[] = [];
  const seen = new Set<unknown>();
  const visit = (current: unknown): void => {
    if (current === null || current === undefined || seen.has(current)) return;
    if (typeof current === "string") return;
    if (typeof current !== "object") return;
    seen.add(current);
    if (Array.isArray(current)) {
      for (const item of current) visit(item);
      return;
    }
    const record = current as Record<string, unknown>;
    const text =
      readString(record.text) ??
      readString(
        record.snippet && typeof record.snippet === "object"
          ? (record.snippet as Record<string, unknown>).text
          : undefined
      );
    const start = readNumber(record.start_ms) ?? readNumber(record.startMs);
    if (text && (start !== undefined || "snippet" in record)) result.push(text.trim());
    for (const nested of Object.values(record)) visit(nested);
  };
  visit(value);
  return [...new Set(result.filter(Boolean))];
}

function readString(value: unknown): string | undefined {
  if (typeof value === "string" && value.trim()) return value.trim();
  if (value && typeof value === "object" && "text" in value) {
    return readString((value as { text?: unknown }).text);
  }
  return undefined;
}

function readNumber(value: unknown): number | undefined {
  const parsed =
    typeof value === "number" ? value : typeof value === "string" ? Number(value) : Number.NaN;
  return Number.isFinite(parsed) ? parsed : undefined;
}
