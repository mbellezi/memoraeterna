import type { IpcMain } from "electron";

import { createTopicHueRepository, type PgPool } from "@app/db";

import {
  TopicsHuesSchema,
  topicsHuesChannels,
  type TopicsHues
} from "../../shared/ipc-topics-hues.js";

export interface TopicsHuesService {
  hues(): Promise<TopicsHues>;
}

/** Validates the answer of the hue read. It only reads: nothing here writes or calls AI. */
export function createTopicsHuesService(options: {
  getPool: () => PgPool | null;
}): TopicsHuesService {
  return {
    async hues() {
      const pool = options.getPool();
      if (!pool) throw new Error("topics.errors.unavailable");
      return TopicsHuesSchema.parse(await createTopicHueRepository(pool).readHues());
    }
  };
}

/** The read takes no input. */
export function registerTopicsHuesIpc(ipc: IpcMain, service: TopicsHuesService) {
  ipc.handle(topicsHuesChannels.topicsHues, () => service.hues());
}
