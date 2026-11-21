// Builds the five final mockups and checks them: no label over a label, a dot, a plate or a line it does not own,
// nothing outside its frame or container, no title cut mid-word. `node gen-mocks.mjs [name…]`; exits 1 on a defect.
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { page } from "./gen-common.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const builders = {
  relations: async () => (await import("./gen-relations.mjs")).buildRelations(),
  shape: async () => (await import("./gen-shape.mjs")).buildShape(),
  branch: async () => (await import("./gen-branch.mjs")).buildBranch(),
  atlas: async () => (await import("./gen-atlas.mjs")).buildAtlas(),
  diff: async () => (await import("./gen-diff.mjs")).buildDiff(),
};
const titles = {
  relations: "Grafo centrado numa nota",
  shape: "Árvore",
  branch: "Ramo",
  atlas: "Atlas",
  diff: "Diferença da árvore",
};
const want = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(builders);
let bad = 0;
for (const name of want) {
  const { frames } = await builders[name]();
  const errs = frames.flatMap((f) => f.board.errors);
  const labels = frames.map((f) => `${f.board.name}: ${f.board.stats.labels} text boxes`).join("; ");
  writeFileSync(
    join(here, `mock-${name}.html`),
    page(
      `Memora · ${titles[name]}`,
      frames.map((f) => f.html),
    ),
  );
  console.log(`mock-${name}.html  ${errs.length ? errs.length + " DEFECTS" : "0 defects"}  (${labels})`);
  for (const e of errs.slice(0, 40)) console.log("   " + e);
  bad += errs.length;
}
process.exit(bad ? 1 : 0);
