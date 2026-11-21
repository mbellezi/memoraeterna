import type {
  ObjectBacklinksInput,
  ObjectBacklinksResult,
  ObjectGetInput,
  ObjectGetResult,
  ObjectResolveManyInput,
  ObjectResolveManyResult,
  RelationDetailInput,
  RelationDetailResult
} from "@app/domain";

/**
 * The objects area of the desktop API (F5 D11, D30): channels and the renderer's view of
 * `window.app.objects` for the reads of the objects layer. Locate and neighborhood keep their
 * channels in `ipc.ts`; the wave's wiring card merges these into `ipcChannels` and `DesktopApi`.
 */
export const objectsIpcChannels = {
  objectsGet: "app:objects:get",
  objectsResolveMany: "app:objects:resolve-many",
  objectsBacklinks: "app:objects:backlinks",
  objectsRelationDetail: "app:objects:relation-detail"
} as const;

export interface ObjectsApi {
  /** One object by address; `{ status: "missing" }` when it does not exist. */
  get: (input: ObjectGetInput) => Promise<ObjectGetResult>;
  /** Up to 200 unique addresses in one read, keyed by address as requested. */
  resolveMany: (input: ObjectResolveManyInput) => Promise<ObjectResolveManyResult>;
  /** One page of the links into an object, across the kinds of link. */
  backlinks: (input: ObjectBacklinksInput) => Promise<ObjectBacklinksResult>;
  /**
   * The evidence card of up to 20 relations in one read (F6 ND14): type, direction, confidence with
   * the stored probability, both passages, the decider, the stored explanation and its writer.
   * Relations that are not shown (unknown, removed, withdrawn) are listed in `missing`. No AI.
   */
  relationDetail: (input: RelationDetailInput) => Promise<RelationDetailResult>;
}
