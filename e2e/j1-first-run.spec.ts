// J1 first run (F5 T154, spec 5.3, amendments A6 and A7, bar X7): an empty profile starts in the
// first-run view and the person walks its three steps there: the languages, the AI setup in Hybrid
// (the ChatGPT / Codex sign-in included) and the first source, chosen in onboarding's own import
// step (`FirstImportStep`, D20: "Escolher arquivo", then the picker's "Abrir"; the import starts on
// the choice). Choosing it is A6/D9's path (`use-first-run.tsx` onFirstSource -> `App.tsx` openFirstSource
// -> the `firstSource` case of `workspace/state.ts`): the app lands in Explore with that Source
// pushed, the navigator showing the tree being born and then a note row with its path chip. T0 (the
// launch) to T1 (that note row) is recorded: F4 E6's replay bar is 10 minutes for the whole first run.
//
// The one thing a journey cannot play is the browser sign-in: `stubCodexSignIn` swaps the connect
// handler in main for a stand-in that runs the product's own handler with the sign-in's outside world
// answered on this machine (the DEV Codex credential stub, the cassette's writer model), so the
// first-run view's own button signs in and the setup saves the stub in this scratch profile. No model
// is downloaded (the seed folder is checked first; the ranker comes from it through the DEV install
// knob) and every AI call is served by the run's cassette (`journeys-f6` unless
// MEMORA_JOURNEYS_CASSETTE names another); a miss fails the journey. The formula reader's card
// (where MLX runs, ticked by default since 12-10) is unticked: its OCR model has no seed folder
// (`localModelSeedDirectories` in `@app/ai`), so the setup would download it from the model host. The
// OCR route then stays on the remote writer (Hybrid's `remoteFallback`), as on BASE-J, which installs
// no OCR model either: the first source's display formulas are read by the writer.
//
// The first-run import is one generic source written by ONE note-writing call (`descriptorFromFile`
// gives `GenericDocument`, so no structure is detected or divided; `generateAtomicNotes` sends every
// chunk in one call), which answers 8 to 13 notes whatever the text's size: the PLOS paper gave 13 on
// 12-03 and 11 on 12-11. The tree is born from that anyway (the owner, 2026-12-11): below
// `bootstrap.minItems` the build runs once `earlyBootstrap.minItems` notes wait and no import is still
// writing notes. If the import's work settles with no note placed in a topic, the journey stops at
// once, naming the counts, instead of waiting out its timeout.
// The app is made to follow the window's colour scheme before the first scan (dark is the default).
//
// In a record run (`support/record.ts`) the sign-in answers with the real credential, the waits on
// AI-bound work grow, and the import is carried to its settled library whatever the journey's bars
// say: once the import has started, a failed assertion still waits for the work to settle (in
// `finally`) before the knowledge controls are paused and the app quits. A replay runs as before.
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { machineRunsMlx, presetCatalogIds } from "@app/domain";
import { defaultTopicTreeConfig } from "@app/domain/topic-tree";
import { createTranslator, normalizeLanguageCode, type MessageKey } from "@app/i18n";
import { expect, test, type Locator, type Page } from "@playwright/test";

import {
  assertModelsSeeded,
  captureStep,
  cassetteMisses,
  followSystemTheme,
  firstRunRankerEnv,
  firstRunRankerState,
  goldenSource,
  invokeApp,
  launchMemora,
  modelSeedDir,
  recordedWriterModel,
  runCassetteDir,
  setContentSize,
  stepFailures,
  waitForDatabase,
  type ListedLocalModel,
  type MemoraSession
} from "./support/app.js";
import { stubCodexSignIn } from "./support/codex-sign-in.js";
import { stubOpenDialog } from "./support/dialog.js";
import {
  isPendingWork,
  newestSourceSummary,
  openProfileDb,
  readUnfinishedJobs,
  waitForSettled,
  type ProfileDb
} from "./support/db.js";
import { installGestureCounter, readGestures, resetGestures } from "./support/gestures.js";
import { chipAgreesWithLocate } from "./support/path-chip.js";
import { emptyProfile, journeysRun, profileDir } from "./support/profile.js";
import {
  journeysCassette,
  loadRecordRun,
  recordTestTimeoutMs,
  recordTimeout,
  storedCodexCredential
} from "./support/record.js";
import { revealTopicRow, topicShown } from "./support/workspace-steps.js";

/** The first source of FR2 (as `global-setup.ts`). */
const firstSourceKey = "plos-one-murre-dros-2015";
const contentLanguage = "pt-BR";
/**
 * X1 for the first source: 2 gestures from the file choice, the design's bar (design 9.1, row 1:
 * the `#empty` drop zone): "Escolher arquivo", then the picker's "Abrir", which the stubbed dialog
 * plays and the count adds. Hard since T208 swapped the first run to the rebuilt import (D20); J2
 * holds Add to the same bar.
 */
const x1Bar = 2;
const minutes = (count: number) => count * 60_000;
/** Polls in a row (5 s apart) with no pending work before a settled import without a placed note fails. */
const settledPolls = 6;
/** Whether this machine runs MLX, where the first run offers the formula reader (`offeredOcr`). */
const runsMlx = machineRunsMlx({ platform: process.platform, arch: process.arch });
const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

async function until<T>(
  what: string,
  timeoutMs: number,
  pollMs: number,
  probe: () => Promise<T | null>
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await probe();
    if (value !== null) return value;
    if (Date.now() >= deadline) throw new Error(`${what} did not happen in ${timeoutMs / 1000} s`);
    await sleep(pollMs);
  }
}

/** The first-run view's own copy, in the language it marks on its root (`lang`). */
function translatorOf(lang: string | null) {
  const translator = createTranslator(normalizeLanguageCode(lang));
  return (key: MessageKey) => translator(key);
}

const placedRows = (page: Page): Locator =>
  page
    .locator('[data-surface="source"][data-panel-top] [data-note-rows] li')
    .filter({ has: page.locator("[data-path-chip]") });

/** The glyph the Activity pill draws, as it names it in `data-glyph`; null while there is no pill. */
async function pillGlyph(page: Page): Promise<string | null> {
  const pill = page.locator('[data-status] [data-fit="pill"]').first();
  if ((await pill.count()) === 0) return null;
  return pill.getAttribute("data-glyph");
}

/**
 * Waits for the first note row with its path chip. It stops early, with the reason, when the work
 * behind the import failed (a job went to `failed`): a cassette that does not serve the import
 * (misses) ends the import here, and waiting out the timeout would only say less. It also stops when
 * the work has settled (no pending job for `settledPolls` polls) with no note placed in a topic: no
 * later job can place one, and the message gives the note count against the tree's minimum.
 */
async function waitForPlacedRow(
  page: Page,
  db: ProfileDb,
  cassetteDir: string,
  before: { failed: number; misses: number },
  timeoutMs: number
): Promise<Locator> {
  const first = placedRows(page).first();
  const deadline = Date.now() + timeoutMs;
  let quiet = 0;
  for (;;) {
    if (await first.isVisible()) return first;
    const [row] = await db.query<{ failed: number }>(
      "select count(*)::int as failed from jobs where status::text = 'failed'"
    );
    if ((row?.failed ?? 0) > before.failed) {
      const misses = await cassetteMisses(cassetteDir);
      throw new Error(
        `the work behind the import failed (${(row?.failed ?? 0) - before.failed} jobs); ` +
          `${journeysCassette()} missed ${misses.total - before.misses} calls ` +
          `${JSON.stringify(misses.byTask)} (the newest source as the app stored it: ` +
          `${await newestSourceSummary(db)}): if they are misses, record journeys-f6 (R4)`
      );
    }
    const unfinished = await readUnfinishedJobs(db);
    quiet = unfinished.some(isPendingWork) ? 0 : quiet + 1;
    const [counts] =
      quiet >= settledPolls
        ? await db.query<{ notes: number; placed: number }>(
            // Until the tree is built the notes wait at the root (T19): only a topic under it is a place.
            `select (select count(*)::int from atomic_notes) as notes,
                    (select count(*)::int from topic_placements placement
                       join topics topic on topic.id = placement.topic_id
                      where placement.item_kind = 'note' and placement.role = 'primary'
                        and topic.role <> 'root' and topic.retired_at is null) as placed`
          )
        : [];
    // A note placed while the row has not drawn its chip yet is the page's to catch up: wait on.
    if (counts && counts.placed === 0) {
      throw new Error(
        `the import's work settled with ${counts.notes} notes and none placed in a topic, so no ` +
          `note row can show a path chip: a library without topics gets its tree from ` +
          `${defaultTopicTreeConfig.earlyBootstrap.minItems} notes once no import is writing notes; the ` +
          `first source as the app stored it: ${await newestSourceSummary(db)}; left aside: ` +
          JSON.stringify(
            unfinished.map((job) => `${job.type} ${job.status} ${job.blockedClass ?? ""}`)
          )
      );
    }
    if (Date.now() >= deadline) throw new Error("no note row with a path chip appeared in time");
    await page.waitForTimeout(5_000);
  }
}

async function captureAndCheck(session: MemoraSession, index: number | string, step: string) {
  const record = await captureStep(session, "j1", index, step);
  // X12: each scan drawn in the theme it was asked for, and no contrast failure in either.
  expect.soft(stepFailures(record), `${step} (X12)`).toEqual([]);
}

test("J1 first run: the three onboarding steps in the first-run view, the first source opens Explore with its Source", async () => {
  const run = journeysRun();
  // A record run: the real credential (checked again here), longer waits, the import carried to its end.
  const recordRun = await loadRecordRun(run.repoRoot);
  const recording = recordRun !== null;
  test.setTimeout(recording ? recordTestTimeoutMs : 75 * 60_000);
  // Both first-run models come from the seed folder or the journey stops before it starts anything.
  await assertModelsSeeded(modelSeedDir(run));
  const cassetteDir = runCassetteDir(run);
  const missesBefore = await cassetteMisses(cassetteDir);
  const writerModel = await recordedWriterModel(run);
  const userDataDir = await emptyProfile(profileDir(run, "j1"), run.repoRoot);
  const t0 = Date.now();
  const mark: Record<string, number> = {};
  const lap = (name: string) => (mark[name] = Date.now() - t0);
  const session = await launchMemora({
    run,
    userDataDir,
    env: firstRunRankerEnv()
  });
  const { page } = session;
  let db: ProfileDb | null = null;
  let report: Record<string, unknown> = {};
  // A record run carries the import to its settled library before it is paused or the app quits.
  let importStarted = false;
  let settledTake = false;
  const settleTake = async () => {
    if (!recording || !importStarted || settledTake || !db) return;
    settledTake = true;
    await waitForSettled(db, { timeoutMs: recordTimeout(minutes(60), recording) });
  };
  try {
    await waitForDatabase(page, minutes(3));
    lap("databaseReady");
    db = await openProfileDb(userDataDir);

    // The first-run view stands where the shell would: the languages step, then step 2.
    expect(await invokeApp<{ show: boolean }>(page, "onboarding.state")).toMatchObject({
      show: true
    });
    await expect(page.locator('[data-surface="shell"]')).toHaveCount(0);
    await expect(page.locator("main form select")).toHaveCount(2, { timeout: 60_000 });
    // Dark is the default (Q39): the app is made to follow the window's scheme, so every scan is drawn
    // in the theme setTheme asks for and none depends on the default or on what the profile stored.
    // Asked once the first-run view is up: the app has loaded its settings and follows a change.
    await followSystemTheme(session);
    // X12 scans the first-run view too: the languages step stands in both themes.
    await captureAndCheck(session, 0, "first-run-languages");
    await page.locator("main form select").nth(1).selectOption(contentLanguage);
    await page.locator("main form button[type=submit]").click();
    // The step saved: the settings hold the content language the form was given.
    await expect
      .poll(
        async () =>
          (await invokeApp<{ contentLanguage: string }>(page, "settings.getApp")).contentLanguage,
        { timeout: 60_000 }
      )
      .toBe(contentLanguage);
    lap("languagesDone");

    // Step 2 in the first-run view: Hybrid, the ChatGPT / Codex sign-in (the stand-in: no browser,
    // no request leaves the machine), the writer model the cassette was recorded with, then the setup.
    const t = translatorOf(
      await page
        .locator("div[lang]")
        .filter({ has: page.locator("main") })
        .first()
        .getAttribute("lang")
    );
    // The last match: a step's primary button follows its own controls.
    const named = (key: MessageKey) =>
      page.getByRole("button", { name: t(key), exact: true }).last();
    await expect(page.locator('main input[name="onboarding-setup"]')).toHaveCount(3, {
      timeout: 60_000
    });
    await setContentSize(session, 1440, 900);
    // The setups in `presetOrder` (local, hybrid, cloud): the second is Hybrid.
    const hybrid = page
      .locator("main label")
      .filter({ has: page.locator('input[name="onboarding-setup"]') })
      .nth(1);
    await expect(hybrid).toContainText(t("settings.ai.classes.setup.hybrid"));
    await hybrid.locator("input").check();
    // The formula reader's card, where MLX runs: unticked, so the setup asks for no model the seed
    // folder cannot supply (a journey never downloads a model); the writer reads the formulas.
    const ocrOffer = page.locator("main [data-onboarding-ocr-offer] [role=checkbox]");
    if (runsMlx) {
      await expect(ocrOffer, "the formula reader's card is not offered").toBeVisible({
        timeout: 60_000
      });
      if ((await ocrOffer.getAttribute("aria-checked")) !== "false") await ocrOffer.click();
      await expect(ocrOffer).toHaveAttribute("aria-checked", "false");
    } else await expect(ocrOffer).toHaveCount(0);
    await page.locator('main input[name="onboarding-writer-method"]').first().check();
    await stubCodexSignIn(
      session.electronApp,
      [writerModel],
      recordRun ? storedCodexCredential(recordRun.credential) : undefined
    );
    await named("onboarding.mode.writer.signIn").click();
    await expect(page.getByText(t("onboarding.mode.writer.signedIn"), { exact: true })).toBeVisible(
      {
        timeout: 60_000
      }
    );
    // The model list is the sign-in's answer, and the recorded writer is the one chosen.
    await expect(page.locator("main form select")).toHaveValue(writerModel);
    lap("signedIn");
    await captureAndCheck(session, 1, "first-run-signed-in");
    await page.locator("main form button[type=submit]").click();
    // The setup runs in the view: the writer, the embedder from the seed folder, the preset, the tests.
    const done = named("onboarding.continue");
    const doneWithProblems = named("onboarding.setup.continueAnyway");
    await expect(done.or(doneWithProblems)).toBeVisible({
      timeout: recordTimeout(minutes(30), recording)
    });
    lap("setupDone");
    const setupHadProblems = await doneWithProblems.isVisible();
    expect
      .soft(setupHadProblems, "the first-run setup ended with a part failed or a test not passed")
      .toBe(false);
    // Done, the step's title says so ("Tudo pronto"; it stayed "Configurando" before gate U2's
    // interactions reading).
    if (!setupHadProblems)
      await expect(page.locator("main h1")).toHaveText(t("onboarding.setup.titleDone"));
    // The writer the sign-in left is stored: one Codex configuration, holding a credential.
    const [writer] = await db.query<{ count: number; held: number }>(
      "select count(*)::int as count, count(credential_ref)::int as held from ai_provider_configs " +
        "where provider = 'openai-codex'"
    );
    expect(writer, "the sign-in's writer was not saved with its credential").toEqual({
      count: 1,
      held: 1
    });
    await captureAndCheck(session, 2, "first-run-setup-done");
    // With a cassette on the app never asks for the ranker; the DEV install knob puts it in from the
    // seed folder at start, and the import must not begin before it is validated for reranking.
    await until("the first-run ranker", minutes(30), 3_000, async () =>
      firstRunRankerState(await invokeApp<ListedLocalModel[]>(page, "localModels.list"))
    );
    // The unticked formula reader was never asked for: nothing was fetched from the model host.
    const reader = (await invokeApp<ListedLocalModel[]>(page, "localModels.list")).find(
      (model) => model.catalogId === presetCatalogIds.ocrMlx
    );
    expect(reader?.status ?? "not_downloaded", "the formula reader's model was asked for").toBe(
      "not_downloaded"
    );
    await invokeApp(page, "knowledgeControls.update", { paused: false, autonomy: "auto" });
    await (setupHadProblems ? doneWithProblems : done).click();

    // Step 3, onboarding's own import step (`FirstImportStep`, F5's `#empty`): one drop zone with
    // "Escolher arquivo" (the stubbed picker answers it, which is the second gesture, "Abrir"), and
    // the import starts on the choice. Choosing it is A6/D9's first source. The step settles once
    // the writer's readiness is known (its mode is then the one the import uses).
    const firstStep = page.locator('main [data-surface="first-import-step"]');
    await expect(firstStep).toHaveAttribute("data-state", "success", { timeout: 60_000 });
    lap("sourceStep");
    await captureAndCheck(session, 3, "first-run-source");
    const file = await goldenSource(run.repoRoot, firstSourceKey);
    await stubOpenDialog(session.electronApp, [file.path]);
    await installGestureCounter(page);
    const [failedRow] = await db.query<{ failed: number }>(
      "select count(*)::int as failed from jobs where status::text = 'failed'"
    );
    const failedBefore = failedRow?.failed ?? 0;
    await resetGestures(page);
    lap("beforeImport");
    importStarted = true;
    await firstStep.locator("[data-drop-zone] button").click();

    // A6/D9: the first-run view goes, Explore opens with the Source pushed and the navigator beside it.
    const sourcePanel = page.locator('[data-surface="source"][data-panel-top]');
    await expect(sourcePanel).toBeVisible({ timeout: recordTimeout(minutes(5), recording) });
    lap("sourcePushed");
    await expect(page.locator('[data-surface="shell"]')).toHaveCount(1);
    await expect(
      page.locator('[data-surface="rail"] [aria-keyshortcuts="Meta+2"][aria-current="page"]'),
      "the first source did not open Explore"
    ).toBeVisible();
    await expect(page.locator('[data-region="navigator"]')).toBeVisible();
    expect(await invokeApp<{ show: boolean }>(page, "onboarding.state")).toMatchObject({
      show: false
    });
    const destinations = await page
      .locator('[data-surface="rail"] button[aria-keyshortcuts]')
      .evaluateAll(
        (buttons) =>
          buttons
            .map((button) => button.getAttribute("aria-keyshortcuts") ?? "")
            .filter((keys) => /^Meta\+\d+$/u.test(keys)).length
      );
    expect(destinations, "X7: the rail's destinations").toBe(5);
    // X1 from the file choice: the gestures counted since it, plus the picker's Abrir the stub plays.
    const atLanding = await readGestures(page);
    const fromFileChoice = atLanding.total + 1;
    expect(
      fromFileChoice,
      `X1 for the first source (${JSON.stringify(atLanding.log)})`
    ).toBeLessThanOrEqual(x1Bar);
    // A7: no toast over the content at the landing; look again a moment later for a late one.
    await page.waitForTimeout(1_500);
    expect(await page.locator("[data-toast-viewport]").count(), "A7: a toast at the landing").toBe(
      0
    );
    // R3 (F4 RUN, D39): the knowledge controls this journey turned on before step 3 are still on at
    // the landing (nothing in the first run's hand-off resets them), and the Activity pill does not
    // read a hold ("Organização em espera"): while the first source generates it draws the running
    // ring. The pill's counts are queued and blocked work only: work due later (`scheduled`, the
    // daily housekeeping) is not waiting (PILL, `S/app-events.ts`).
    expect(
      await invokeApp<{ paused: boolean; autonomy: string }>(page, "knowledgeControls.get"),
      "R3: the knowledge controls were reset by the first run"
    ).toMatchObject({ paused: false, autonomy: "auto" });
    await expect
      .poll(() => pillGlyph(page), {
        message:
          "R3: the Activity pill never drew the running ring after onboarding (it read a hold)",
        timeout: recordTimeout(minutes(2), recording)
      })
      .toBe("working");
    await captureAndCheck(session, 4, "source-pushed");

    // The first note with its path: T1. The navigator shows the topic the chip names.
    const firstRow = await waitForPlacedRow(
      page,
      db,
      cassetteDir,
      { failed: failedBefore, misses: missesBefore.total },
      recordTimeout(minutes(30), recording)
    );
    lap("firstNoteWithPath");
    const noteAddress = await firstRow.locator("button[data-address]").getAttribute("data-address");
    expect(noteAddress).toMatch(/^memora:\/\/note\//u);
    const { chip, topics } = await chipAgreesWithLocate(
      page,
      noteAddress!,
      recordTimeout(20_000, recording)
    );
    // The chip's first topic is a top-level topic. While the first import settles it may not be
    // named yet, and two or more unnamed siblings fold into one row ("Organizando · N tópicos",
    // gate U2's interactions reading): the tree shows the topic in its branch, or the fold holds it
    // and opens with its own control to show it. The step is captured as a person finds it, the
    // fold closed, before the reveal opens it; an opened fold has a capture of its own.
    const navigator = page.locator('[data-region="navigator"]');
    await topicShown(navigator, topics[0]!.id, null, recordTimeout(60_000, recording));
    await captureAndCheck(session, 5, "first-note-with-path");
    const { via: navigatorRow } = await revealTopicRow(
      navigator,
      topics[0]!.id,
      null,
      recordTimeout(60_000, recording)
    );
    test.info().annotations.push({ type: "navigator row", description: navigatorRow });
    if (navigatorRow === "fold") await captureAndCheck(session, "05b", "organizing-fold-open");

    const t1 = mark.firstNoteWithPath!;
    await settleTake();
    const missesAfter = await cassetteMisses(cassetteDir);
    const missed = missesAfter.total - missesBefore.total;
    await invokeApp(page, "knowledgeControls.update", { paused: true, autonomy: "off" });
    report = {
      t0ToT1Ms: t1,
      t0ToT1: `${Math.floor(t1 / 60_000)}:${String(Math.floor((t1 % 60_000) / 1000)).padStart(2, "0")}`,
      f4E6BarMs: 10 * 60_000,
      laps: mark,
      x1FirstRun: { fromFileChoice, log: atLanding.log },
      chip,
      navigatorRow,
      railDestinations: destinations,
      misses: { count: missed, byTask: missesAfter.byTask }
    };
    test.info().annotations.push(
      { type: "T0 to T1", description: String(report.t0ToT1) },
      {
        type: "X1 first run",
        description: `${fromFileChoice} from the file choice (the picker's Abrir included)`
      }
    );
    expect(
      missed,
      `${journeysCassette()} missed ${missed} calls (${JSON.stringify(missesAfter.byTask)}; the first source as the app stored it: ${await newestSourceSummary(db)}): record journeys-f6 (R4)`
    ).toBe(0);
  } finally {
    // A record run whose journey stopped after the import began still lets the import's work settle.
    await settleTake().catch((error: unknown) => {
      console.error(
        `J1 record: the import did not settle (${error instanceof Error ? error.message : String(error)})`
      );
    });
    const evidence = join(run.evidenceDir, "j1");
    await mkdir(evidence, { recursive: true });
    await writeFile(
      join(evidence, "report.json"),
      `${JSON.stringify({ ...report, laps: mark }, null, 2)}\n`
    );
    await db?.close();
    await session.close();
  }
});
