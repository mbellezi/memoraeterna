import { createWorker } from "./worker.js";

// The service worker: every listener is registered synchronously at start-up, as Manifest V3
// requires, so the browser can wake the worker for any event.
createWorker({ chrome }).register();
