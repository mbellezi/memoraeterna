import type { IpcMain } from "electron";

import { createRelationLibraryRepository, type PgPool, type RelationLibraryRead } from "@app/db";

import { relationBranchStance } from "../../shared/ipc-relations-branch.js";
import {
  RelationsLibraryAnswerSchema,
  RelationsLibraryInputSchema,
  relationsLibraryChannels,
  type RelationsLibraryRequest,
  type RelationsLibraryResult
} from "../../shared/ipc-relations-library.js";

/** The read the handler answers with; a test stands in for the repository. */
export type RelationsLibraryReader = (
  request: RelationsLibraryRequest
) => Promise<RelationLibraryRead | null>;

/** The repository on the open library; fails while the database is not ready. */
export function relationsLibraryReader(getPool: () => PgPool | null): RelationsLibraryReader {
  return (request) => {
    const pool = getPool();
    if (!pool) throw new Error("objects.errors.unavailable");
    return createRelationLibraryRepository(pool).read(request);
  };
}

/**
 * `relations.library` (F7, Map › Grafo's whole-library views): the request is validated here (the
 * preload validated it first; no payload asks for the defaults), each edge gets the stance its type
 * is drawn with (the one of `relations.branch`), and the answer is validated before it leaves main.
 * Read-only, without AI.
 */
export async function readRelationsLibrary(
  read: RelationsLibraryReader,
  payload: unknown
): Promise<RelationsLibraryResult | null> {
  const answer = await read(RelationsLibraryInputSchema.parse(payload ?? {}));
  return RelationsLibraryAnswerSchema.parse(
    answer && {
      ...answer,
      edges: answer.edges.map((edge) => ({ ...edge, stance: relationBranchStance(edge.type) }))
    }
  );
}

/** The handler of the area, registered with the library's pool. */
export function registerRelationsLibraryIpc(ipc: IpcMain, read: RelationsLibraryReader) {
  ipc.handle(relationsLibraryChannels.library, (_event, payload: unknown) =>
    readRelationsLibrary(read, payload)
  );
}
