import type { IpcMain } from "electron";

import {
  ipcChannels,
  structureReadingCancelInputSchema,
  structureReadingDescribeInputSchema,
  structureReadingDescriptionSchema,
  structureReadingRequestInputSchema,
  structureReadingResultSchema
} from "../../shared/ipc.js";
import type { StructureReadingService } from "./structure-reading-service.js";

/**
 * The structure review's model reading over IPC: every request is validated here (the preload
 * validated it first) and every answer before it leaves the main process.
 */
export function registerStructureReadingIpc(
  ipc: Pick<IpcMain, "handle">,
  service: Pick<StructureReadingService, "describe" | "request" | "cancel">
): void {
  ipc.handle(ipcChannels.ingestionStructureReadingDescribe, async (_event, payload: unknown) =>
    structureReadingDescriptionSchema.parse(
      await service.describe(structureReadingDescribeInputSchema.parse(payload))
    )
  );
  ipc.handle(ipcChannels.ingestionStructureReadingRequest, async (_event, payload: unknown) =>
    structureReadingResultSchema.parse(
      await service.request(structureReadingRequestInputSchema.parse(payload))
    )
  );
  ipc.handle(ipcChannels.ingestionStructureReadingCancel, (_event, payload: unknown) =>
    service.cancel(structureReadingCancelInputSchema.parse(payload).requestId)
  );
}
