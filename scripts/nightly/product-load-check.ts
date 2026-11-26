// The product's load under tsx, as `provision.ts` does it (T194c): the night test
// `ranker-revalidation-real.test.ts` mocks `electron` with `vi.mock`, so it never runs the
// `installElectronStub` (`registerHooks`) load the provisioning uses. This script runs exactly that
// load (`loadProduct`), checks that `electron` resolves to the stub, constructs the `AiService` the
// way the real runtime does (`createProductService`) and disposes it. It starts no helper, no model
// and no database (the pool is never queried: `pg.Pool` connects on its first query) and exits 0.
//
//   npx tsx scripts/nightly/product-load-check.ts
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { closePgPool, createPgPool } from "@app/db";

import { createProductService, loadProduct } from "./ranker-revalidation.ts";

const root = resolve(import.meta.dirname, "../..");
const product = await loadProduct();
const electron = (await import("electron" as string)) as {
  safeStorage?: { isEncryptionAvailable?: unknown };
};
if (typeof electron.safeStorage?.isEncryptionAvailable !== "function")
  throw new Error("electron did not resolve to the product's stub");
const pool = createPgPool({ connectionString: "postgresql://none:none@127.0.0.1:9/none", max: 1 });
const service = createProductService(product, {
  userDataPath: await mkdtemp(join(tmpdir(), "memora-product-load-")),
  pool,
  worktree: root,
  log: (message) => console.info(message)
});
if (typeof service.testLocalModel !== "function")
  throw new Error("the AiService has no testLocalModel");
await service.dispose();
await closePgPool(pool);
console.info("product-load: ok");
process.exit(0);
