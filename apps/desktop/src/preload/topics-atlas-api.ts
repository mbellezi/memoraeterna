import {
  TopicsAtlasAnswerSchema,
  topicsAtlasChannels,
  type TopicsAtlasApi
} from "../shared/ipc-topics-atlas.js";

/** The one call the bridge needs from Electron; `ipcRenderer.invoke` fits it. */
export type TopicsAtlasInvoke = (channel: string, ...args: unknown[]) => Promise<unknown>;

/** `window.app.topics.atlas`: the answer is validated before it reaches the page. */
export function createTopicsAtlasApi(invoke: TopicsAtlasInvoke): TopicsAtlasApi {
  return {
    atlas: async () => TopicsAtlasAnswerSchema.parse(await invoke(topicsAtlasChannels.topicsAtlas))
  };
}
