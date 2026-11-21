import { InboxResolvedInputSchema, InboxResolvedSchema } from "@app/domain";

import { inboxResolvedChannels, type InboxResolvedApi } from "../shared/ipc-inbox.js";

/** The one call the bridge needs from Electron; `ipcRenderer.invoke` fits it. */
export type InboxResolvedInvoke = (channel: string, ...args: unknown[]) => Promise<unknown>;

/**
 * The Inbox's read of what was decided (FU-10): the request is validated before it leaves the
 * renderer's process and the answer before it reaches the page. The preload index spreads it into
 * `window.app.inbox`.
 */
export function createInboxResolvedApi(invoke: InboxResolvedInvoke): InboxResolvedApi {
  return {
    resolved: async (input) =>
      InboxResolvedSchema.parse(
        await invoke(inboxResolvedChannels.resolved, InboxResolvedInputSchema.parse(input))
      )
  };
}
