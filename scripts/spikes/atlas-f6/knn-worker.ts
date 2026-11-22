// Worker of knn.ts: one range of rows.
import { parentPort } from "node:worker_threads";

import { knnRange } from "./knn.js";
import type { KnnTask } from "./knn.js";

parentPort!.once("message", (task: KnnTask) => {
  parentPort!.postMessage(knnRange(task));
});
