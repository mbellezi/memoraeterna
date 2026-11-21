// J5 read-back (F6 T225, D28): the verdicts J5 gave in the Inbox, read back through the label export.
//
// It runs after J5 on the same run's clone (`profiles/j5`), in the same invocation:
//
//   npm run journeys -- --grep "J5 Inbox triage|J5 readback"
//
// (`--grep readback` alone needs a run whose `profiles/j5` exists: set MEMORA_JOURNEYS_RUN to that run, or
// MEMORA_JOURNEYS_READBACK_FROM to the absolute path of a J5 clone whose sibling `base` is its BASE-J.)
// J5 itself is not edited: this spec starts no app. The app that J5 drove has quit, so it starts the
// clone's own PostgreSQL (`scripts/lib/profile-server.ts`: only a scratch profile is accepted), runs the
// export read-only (`scripts/calibration/export-labels.ts`, `memora-labels/v1`) and stops the server.
//
// "Nothing else appears" is a difference: the export of a clone of J5's BASE-J, made first, is the
// baseline, and what J5's clone adds to it must be exactly J5's verdicts, each once and with its value
// (`support/readback.ts` holds the check and its test):
//
//   `a` keeps the suggestion at 0.64                                  -> noteRelations kept, inbox.suggestion
//   Backspace removes the suggestion with no probability              -> noteRelations removed, inbox.suggestion
//   `x` dismisses the topic proposal and the relation pass            -> changeSets declined, inbox.review
//   `x` dismisses the duplicate finding                               -> findings declined, inbox.duplicate
//   the seed's own match pass (`journeys-seed`), finished and applied -> changeSets applied (not J5's verdict)
//
// `x` pressed on a suggestion wrote nothing: that relation holds its seed event and its one `removed`
// event, no other. The seeded relations carry the decider key `journeys-seed`. What the clone adds that
// is not an owner's verdict (`changeSets[].ownerVerdict` false, a finding with `by` null, an engine-rejected
// rebuild in `excluded`) is listed in the test's annotations and never fails the spec.
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, join } from "node:path";

import { expect, test } from "@playwright/test";

import {
  exportLabelsFromConnection,
  openReadOnlyClient,
  type ExportLabelsOptions
} from "../scripts/calibration/export-labels.js";
import type { LabelsDocument } from "../scripts/calibration/labels-format.js";
import { startProfileServer } from "../scripts/lib/profile-server.js";
import { cloneProfile, journeysRun, profileDir, type JourneysRun } from "./support/profile.js";
import { j5Readback } from "./support/readback.js";

const readbackFromKnob = "MEMORA_JOURNEYS_READBACK_FROM";

/** What a clone's database says: the export twice (it must not change between reads) and relation events. */
interface Reading {
  first: LabelsDocument;
  second: LabelsDocument;
  eventKinds: (relationId: string) => string[];
}

/** Starts the clone's PostgreSQL, reads it, stops it. */
async function readClone(
  run: JourneysRun,
  dir: string,
  name: string,
  relationIds: (document: LabelsDocument) => string[]
): Promise<Reading> {
  const server = await startProfileServer(dir, { repoRoot: run.repoRoot, allowIncomplete: true });
  try {
    const options: ExportLabelsOptions = { profile: name, commit: "journeys-readback" };
    const first = await exportLabelsFromConnection(server.connectionString, options);
    const second = await exportLabelsFromConnection(server.connectionString, options);
    const events = new Map<string, string[]>();
    // The same read-only, loopback-only session as the export; a refused connection says its code.
    const client = await openReadOnlyClient(server.connectionString);
    try {
      for (const id of relationIds(first)) {
        const { rows } = await client.query<{ kind: string }>(
          `select e.kind from relation_events e where e.relation_id = $1::uuid order by e.seq`,
          [id]
        );
        events.set(
          id,
          rows.map((row) => row.kind)
        );
      }
    } finally {
      await client.end();
    }
    return { first, second, eventKinds: (id) => events.get(id) ?? [] };
  } finally {
    await server.stop();
  }
}

/** Without the volatile field: two reads of the same state are equal. */
const stable = (document: LabelsDocument) => ({ ...document, exportedAt: "" });

test("J5 readback: each Inbox verdict of J5 is exported once with its value, and nothing else appears", async () => {
  test.setTimeout(10 * 60_000);
  const run = journeysRun();
  const given = process.env[readbackFromKnob]?.trim();
  if (given && !isAbsolute(given)) throw new Error(`${readbackFromKnob} must be an absolute path`);
  const j5Dir = given || profileDir(run, "j5");
  if (!existsSync(join(j5Dir, "database")))
    throw new Error(
      `There is no J5 clone at ${j5Dir}: run J5 first, in the same invocation ` +
        `(npm run journeys -- --grep "J5 Inbox triage|J5 readback"), or point ${readbackFromKnob} at one.`
    );
  const baseDir = join(dirname(j5Dir), "base");
  if (!existsSync(join(baseDir, "database")))
    throw new Error(
      `J5's BASE-J is not beside its clone (${baseDir}): the baseline cannot be read`
    );

  // The baseline: a clone of BASE-J, as J5 cloned it before seeding, read the same way.
  const baselineDir = await cloneProfile(
    baseDir,
    profileDir(run, "j5-readback-base"),
    run.repoRoot
  );
  const baseline = await readClone(run, baselineDir, "j5-readback-base", () => []);
  const j5 = await readClone(run, j5Dir, "j5", (document) =>
    document.noteRelations.flatMap((entry) => (entry.relationId ? [entry.relationId] : []))
  );

  const exported = join(run.evidenceDir, "labels-j5.json");
  await mkdir(run.evidenceDir, { recursive: true });
  await writeFile(exported, `${JSON.stringify(j5.first, null, 2)}\n`);
  test.info().annotations.push({ type: "labels", description: exported });

  expect(stable(j5.second), "two reads of J5's clone differ").toEqual(stable(j5.first));
  expect(stable(baseline.second), "two reads of the baseline differ").toEqual(
    stable(baseline.first)
  );
  // "Nothing else appears" is about the owner's verdicts; what is added and is not the owner's (the
  // seed's automatic pass, a Gardener-resolved finding, an engine-rejected rebuild) is only listed.
  const { problems, notes } = j5Readback({
    baseline: baseline.first,
    document: j5.first,
    eventKinds: j5.eventKinds
  });
  test.info().annotations.push({ type: "added, not the owner's", description: notes.join("\n") });
  expect(problems, "what J5's clone adds to its baseline in the label export").toEqual([]);
});
