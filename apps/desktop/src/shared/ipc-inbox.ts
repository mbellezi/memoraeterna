// The Inbox's read of what was decided (FU-10, T187): "Resolvidas hoje" and "Ver resolvidas". The
// Inbox's other channels (`inbox.list`, `inbox.counts`, `inbox.act`) stay in `ipc.ts`; this area adds
// one read and its own channel, so the schemas, the main handler and the preload bridge agree on one
// source. The wiring card merges `inboxResolvedChannels.resolved` into `ipcChannels`, `resolved` into
// `DesktopApi["inbox"]` and the preload's `inbox` object (the report's patch).
import type { InboxResolved, InboxResolvedInput } from "@app/domain";

/** The channel of the area, `app:inbox:*`. */
export const inboxResolvedChannels = {
  resolved: "app:inbox:resolved"
} as const;
export type InboxResolvedChannel =
  (typeof inboxResolvedChannels)[keyof typeof inboxResolvedChannels];

/** `window.app.inbox.resolved`: the contract itself is `InboxResolvedInputSchema` of `@app/domain`. */
export interface InboxResolvedApi {
  /** The items closed since the given instant, newest first, with the exact total. */
  resolved: (input: InboxResolvedInput) => Promise<InboxResolved>;
}
