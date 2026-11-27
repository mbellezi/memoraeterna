import {
  TopicsHuesSchema,
  topicsHuesChannels,
  type TopicsHuesApi
} from "../shared/ipc-topics-hues.js";

/** The one call the bridge needs from Electron; `ipcRenderer.invoke` fits it. */
export type TopicsHuesInvoke = (channel: string, ...args: unknown[]) => Promise<unknown>;

/** `window.app.topics.hues`: the answer is validated before it reaches the page. */
export function createTopicsHuesApi(invoke: TopicsHuesInvoke): TopicsHuesApi {
  return {
    hues: async () => TopicsHuesSchema.parse(await invoke(topicsHuesChannels.topicsHues))
  };
}
