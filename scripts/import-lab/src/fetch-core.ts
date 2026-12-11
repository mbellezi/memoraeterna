/**
 * One download of the import lab's fetch step, with its network injected so it can be tested:
 * HTTPS only on every hop, at most five redirects, public addresses only, a pause between requests
 * to the same host, a byte cap and a time cap, and nothing read past the first bytes (the format's
 * magic number).
 */
import { BlockList, isIP } from "node:net";

export const labUserAgent = "memora-import-lab/1.0";

export interface FetchLimits {
  maxBytes: number;
  timeoutMs: number;
  maxRedirects: number;
}

export type Fetcher = (
  url: string,
  init: { redirect: "manual"; headers: Record<string, string>; signal: AbortSignal }
) => Promise<Response>;

export interface FetchDependencies {
  fetcher: Fetcher;
  /** Every address the host name resolves to. */
  resolve: (hostname: string) => Promise<string[]>;
  /** Waits until the host may be asked again. */
  pace: (hostname: string) => Promise<void>;
  limits: FetchLimits;
}

export type DownloadStatus =
  | "downloaded"
  | "http-error"
  | "too-large"
  | "bad-magic"
  | "insecure-url"
  | "private-address"
  | "too-many-redirects"
  | "timeout"
  | "error";

export interface DownloadResult {
  status: DownloadStatus;
  bytes?: Uint8Array;
  finalUrl: string;
  httpStatus: number | null;
  contentType: string | null;
  error?: string;
}

const privateRanges = new BlockList();
for (const [network, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["224.0.0.0", 3]
] as const)
  privateRanges.addSubnet(network, prefix, "ipv4");
for (const [network, prefix] of [
  ["::", 127],
  ["fc00::", 7],
  ["fe80::", 10],
  ["ff00::", 8],
  ["64:ff9b::", 96]
] as const)
  privateRanges.addSubnet(network, prefix, "ipv6");

/** Whether an address is loopback, private, link-local, shared, multicast or reserved. */
export function isPrivateAddress(address: string): boolean {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address);
  if (mapped) return privateRanges.check(mapped[1]!, "ipv4");
  const family = isIP(address);
  if (family === 4) return privateRanges.check(address, "ipv4");
  if (family === 6) return privateRanges.check(address, "ipv6");
  return true;
}

/** Whether the first bytes are those of the format. */
export function hasMagic(format: "pdf" | "epub", head: Uint8Array): boolean {
  const text = Buffer.from(head.subarray(0, 5)).toString("latin1");
  return format === "pdf" ? text === "%PDF-" : text.startsWith("PK");
}

export async function downloadEntry(
  entry: { url: string; format: "pdf" | "epub" },
  dependencies: FetchDependencies
): Promise<DownloadResult> {
  const { limits } = dependencies;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), limits.timeoutMs);
  let url = entry.url;
  let httpStatus: number | null = null;
  let contentType: string | null = null;
  const result = (status: DownloadStatus, extra: Partial<DownloadResult> = {}): DownloadResult => ({
    status,
    finalUrl: url,
    httpStatus,
    contentType,
    ...extra
  });
  try {
    for (let hop = 0; ; hop += 1) {
      let parsed: URL;
      try {
        parsed = new URL(url);
      } catch {
        return result("insecure-url", { error: "not a URL" });
      }
      if (parsed.protocol !== "https:")
        return result("insecure-url", { error: `${parsed.protocol} is not https:` });
      if (parsed.username || parsed.password)
        return result("insecure-url", { error: "credentials in the URL" });
      const hostname = parsed.hostname.replace(/^\[|\]$/g, "");
      const addresses = isIP(hostname) ? [hostname] : await dependencies.resolve(hostname);
      if (!addresses.length || addresses.some(isPrivateAddress))
        return result("private-address", { error: `${hostname} resolves to a non-public address` });
      await dependencies.pace(hostname);
      const response = await dependencies.fetcher(url, {
        redirect: "manual",
        headers: {
          "User-Agent": labUserAgent,
          Accept: "application/pdf, application/epub+zip, */*;q=0.1"
        },
        signal: controller.signal
      });
      httpStatus = response.status;
      contentType = response.headers.get("content-type");
      if (response.status >= 300 && response.status < 400 && response.headers.get("location")) {
        await response.body?.cancel();
        if (hop >= limits.maxRedirects)
          return result("too-many-redirects", {
            error: `more than ${limits.maxRedirects} redirects`
          });
        url = new URL(response.headers.get("location")!, url).toString();
        continue;
      }
      if (!response.ok || !response.body) {
        await response.body?.cancel();
        return result("http-error", { error: `HTTP ${response.status}` });
      }
      const declared = Number(response.headers.get("content-length"));
      if (Number.isFinite(declared) && declared > limits.maxBytes) {
        await response.body.cancel();
        return result("too-large", { error: `declares ${declared} bytes` });
      }
      const chunks: Uint8Array[] = [];
      let total = 0;
      const reader = response.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > limits.maxBytes) {
          await reader.cancel();
          return result("too-large", { error: `more than ${limits.maxBytes} bytes` });
        }
        chunks.push(value);
        if (chunks.length === 1 && total >= 5 && !hasMagic(entry.format, value)) {
          await reader.cancel();
          return result("bad-magic", { error: `does not start like a ${entry.format}` });
        }
      }
      const bytes = Buffer.concat(chunks);
      if (!hasMagic(entry.format, bytes))
        return result("bad-magic", { error: `does not start like a ${entry.format}` });
      return result("downloaded", { bytes: new Uint8Array(bytes) });
    }
  } catch (error) {
    if (controller.signal.aborted)
      return result("timeout", { error: `over ${limits.timeoutMs} ms` });
    return result("error", { error: error instanceof Error ? error.message : String(error) });
  } finally {
    clearTimeout(timer);
  }
}

/** Per host: wait until 2-3 s (random) have passed since the previous request to it. */
export function createPacer(
  minMs = 2_000,
  maxMs = 3_000,
  now: () => number = Date.now,
  sleep: (ms: number) => Promise<void> = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
): (hostname: string) => Promise<void> {
  const last = new Map<string, number>();
  return async (hostname) => {
    const previous = last.get(hostname);
    if (previous !== undefined) {
      const wait = previous + minMs + Math.random() * (maxMs - minMs) - now();
      if (wait > 0) await sleep(wait);
    }
    last.set(hostname, now());
  };
}
