import {
  RelationsLibraryAnswerSchema,
  RelationsLibraryInputSchema,
  relationsLibraryChannels,
  type RelationsLibraryApi
} from "../shared/ipc-relations-library.js";

/** The slice of `ipcRenderer` the area needs, so tests can stand in for it. */
export interface RelationsLibraryInvoker {
  invoke: (channel: string, payload: unknown) => Promise<unknown>;
}

/**
 * `window.app.relations.library`: the request is validated (its bounds filled in) before it leaves
 * the renderer's process and the answer before the page sees it.
 */
export function createRelationsLibraryApi(ipc: RelationsLibraryInvoker): RelationsLibraryApi {
  return {
    library: async (input) =>
      RelationsLibraryAnswerSchema.parse(
        await ipc.invoke(
          relationsLibraryChannels.library,
          RelationsLibraryInputSchema.parse(input ?? {})
        )
      )
  };
}
