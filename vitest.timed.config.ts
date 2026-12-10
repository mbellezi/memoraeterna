import { readFileSync } from "node:fs";

import { defineConfig } from "vitest/config";

import base from "./vitest.config";

/**
 * The timed tests alone (`npm run test:timed` names them): they bound how long their statements
 * take, so they never share the machine with the parallel run. `check:changed` runs the ones a
 * change touches with this configuration, one worker.
 */
const timed: string[] =
  (
    JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8")) as {
      scripts: Record<string, string>;
    }
  ).scripts["test:timed"]?.match(/\S+\.test\.ts/gu) ?? [];

export default defineConfig({ ...base, test: { ...base.test, include: timed } });
