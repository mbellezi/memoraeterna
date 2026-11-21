import { networkConfig } from "../config/network.js";

export interface YouTubeCaptureResult {
  title: string;
  markdown: string;
  /** The spoken language when the captions say it (an automatic track's code), else "und". */
  language: string;
  transcriptAvailable: boolean;
  metadata: Record<string, unknown>;
}

interface YouTubeInfoLike {
  basic_info?: Record<string, unknown>;
  captions?: { caption_tracks?: unknown };
  getTranscript?: () => Promise<unknown>;
}

export type YouTubeInfoLoader = (videoId: string) => Promise<YouTubeInfoLike>;

export interface YouTubeLimits {
  infoTimeoutMs: number;
  transcriptTimeoutMs: number;
  /** The caption tracks of a video read and recorded at most. */
  captionTracksMax: number;
}

/** A caption track as the platform lists it: its language and whether it is automatic ("asr"). */
interface CaptionTrack {
  languageCode: string;
  kind: "asr" | "standard";
}

export class YouTubeService {
  public constructor(
    private readonly loadInfo: YouTubeInfoLoader = loadYoutubeInfo,
    private readonly limits: YouTubeLimits = networkConfig.youtube
  ) {}

  /**
   * Reads a video's details and transcript. Reading the details is bounded and throws
   * `errors.youtube.timeout` or the loader's error; a transcript that is missing, fails or times out
   * leaves the capture without it (`transcriptAvailable: false`).
   */
  public async capture(videoId: string, fallbackTitle?: string): Promise<YouTubeCaptureResult> {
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
    const tracks = readCaptionTracks(info.captions?.caption_tracks, this.limits.captionTracksMax);
    let transcriptSegments: string[] = [];
    if (info.getTranscript) {
      try {
        transcriptSegments = collectTranscriptText(
          await withTimeout(info.getTranscript(), this.limits.transcriptTimeoutMs)
        );
      } catch {
        transcriptSegments = [];
      }
    }
    const transcriptAvailable = transcriptSegments.length > 0;
    const sections = [
      `# ${title}`,
      author ? `**Channel:** ${author}` : "",
      shortDescription ? `## Description\n\n${shortDescription}` : "",
      transcriptAvailable ? `## Transcript\n\n${transcriptSegments.join("\n\n")}` : ""
    ].filter(Boolean);
    return {
      title,
      markdown: sections.join("\n\n"),
      language: spokenLanguage(tracks),
      transcriptAvailable,
      metadata: {
        videoId,
        platform: "youtube",
        ...(author ? { author } : {}),
        ...(channelName ? { channel: channelName } : {}),
        ...(channelId ? { channelId } : {}),
        ...(durationSeconds !== undefined ? { durationSeconds } : {}),
        transcriptAvailable,
        // Where the transcript text came from: the platform's caption transcript, or none.
        transcriptOrigin: transcriptAvailable ? "youtube_captions" : "none",
        ...(tracks.length > 0 ? { captionTracks: tracks } : {}),
        metadataEngine: "youtubei.js",
        metadataEngineVersion: "17.2.0"
      }
    };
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
