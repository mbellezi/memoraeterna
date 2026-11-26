// Live screens, gate U2 (F5 T137, D1, spec 5.3): the surfaces a UI card lists, opened in the built
// app and captured in light and dark at 960 and 1440 px, each capture scanned for contrast. The list
// comes from the file named by MEMORA_LIVE_SCREENS (an absolute path; the orchestrator writes it from
// the cards' reports):
//
//   [{ "id": "destination-home", "keys": ["Meta+1"] },
//    { "id": "note", "address": "memora://note/<uuid>" },
//    { "id": "destination-library", "profile": "empty", "keys": ["Meta+3"] },
//    { "id": "settings-ai", "keys": ["Meta+,", "click:[data-section=\"ai\"]"],
//      "ready": "[data-surface=\"settings\"] [data-section=\"ai\"][aria-current=\"true\"]" },
//    { "id": "onboarding", "profile": "first-run", "ready": "main form select" }]
//
// The base is BASE-J, cloned per surface from the run's `profiles/base`: for the gate's captures it is the stub base
// the teardown of the journeys record run made (`<run>/stub/profiles/base`, D79 names the current one), given as
// MEMORA_JOURNEYS_BASE_FROM=<that path>; never a borrowed base of an earlier phase, which holds other topics and no
// overview the cassette serves (F6 T224, FU-05). A BASE-J clone starts with autonomy Off, so a Topic page it opens
// writes no overview on its own: a Topic surface that must draw one asks for it as a person does, with the page's own
// action (`writeOverviewWhenOff`), as a `click:` token and a `wait:` for the section it fills:
//   { "id": "topic", "address": "memora://topic/<the topic J3 walked>",
//     "keys": ["click:[data-surface=\"topic\"][data-panel-top] section[aria-labelledby] button",
//              "wait:[data-surface=\"topic\"][data-panel-top] section[aria-busy=\"false\"][aria-labelledby]"] }
// The cassette serves the writing only for a topic one of the journeys wrote it for. The context panel starts shown
// (D8) on a profile with no stored choice, hidden on one that stored it hidden: a `Meta+Shift+\\` token shows it
// either way (`support/live-screens.ts`, `pressKeyStep`).
//
// `id` is the surface's `data-surface`; it is the frame waited for, unless `ready` names another
// (the first-run view has no frame: it needs `ready`, as above).
// `profile` (`support/live-screens.ts`): `base` a BASE-J clone, `empty` its empty-library twin,
// `first-run` a new, never-onboarded userData. Each surface runs in its own session (its own test),
// opened once and resized between widths.
// `address` takes OBJECT addresses only (the schema's rule: `^memora://[a-z]+/[0-9a-f-]{36}`, with an
// optional anchor such as `#passage=<uuid>`): main opens it the way the system does (`open-url`) and
// refuses a view (`memora://home`, `library?tab=`, `ask`, `settings/...`, D10), so a view is reached
// through `keys`.
// `keys` is a list of tokens, run in order after the address:
//   - a key chord ("Meta+1", "Meta+Shift+\\", "Tab"): `pressShortcut` (`support/shortcuts.ts`) presses
//     it on the page and, for a native-menu accelerator (Cmd-1..5, Cmd-,, Cmd-K, Cmd-Shift-\, ...),
//     also clicks the menu item, because a key Playwright injects never reaches the menu; a chord
//     that is no accelerator is a plain press, except Cmd-[ and Cmd-], which main takes in
//     `before-input-event` and `pressHistoryKey` (same file) feeds to main's own handler;
//   - "wait:<css selector>": waits up to 60 s for the first match to be visible;
//   - "click:<css selector>": clicks the first match (waits up to 60 s for it to be actionable).
// `ready` is a selector to wait for instead of the surface's own
// `[data-surface=<id>]:not([data-state="loading"])`.
//
// Surfaces are independent: one whose frame never shows fails ITS test (reason recorded, a diagnostic
// screenshot taken) and the run goes on with the next. After the last surface the run writes
// `<evidence>/live-screens/report.json` (per surface: opened or not with the reason, the PNG paths,
// the contrast failures) and prints one line per surface. The process exits non-zero when any
// surface failed to open or has a contrast failure. Captures go to
// `.cache/<phase>/journeys/<run>/live-screens/`.
import { readFileSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { isAbsolute, join } from "node:path";

import { expect, test } from "@playwright/test";

import {
  captureStep,
  followSystemTheme,
  launchMemora,
  setContentSize,
  stepFailures,
  unsettledNotes,
  waitForDatabase,
  type MemoraSession
} from "./support/app.js";
import {
  buildLiveScreensReport,
  liveScreenListSchema,
  liveScreenSessions,
  liveScreensSummary,
  liveSurfaceLine,
  liveTokenTimeoutMs,
  parseKeyToken,
  pressKeyStep,
  reasonOf,
  type LiveScreen,
  type LiveSurfaceResult
} from "./support/live-screens.js";
import { cloneProfile, emptyProfile, journeysRun, profileDir } from "./support/profile.js";

function readScreens() {
  const path = process.env.MEMORA_LIVE_SCREENS?.trim();
  if (!path) return null;
  if (!isAbsolute(path)) throw new Error("MEMORA_LIVE_SCREENS must be an absolute path");
  // The whole list is validated before the first launch: one bad token or address stops the run now.
  return liveScreenListSchema.parse(JSON.parse(readFileSync(path, "utf8")));
}

function readySelector(screen: LiveScreen) {
  return screen.ready ?? `[data-surface="${screen.id}"]:not([data-state="loading"])`;
}

function readyLocator(session: MemoraSession, screen: LiveScreen) {
  return session.page.locator(readySelector(screen)).first();
}

async function showReady(session: MemoraSession, screen: LiveScreen) {
  try {
    await expect(readyLocator(session, screen)).toBeVisible({ timeout: liveTokenTimeoutMs });
  } catch {
    throw new Error(`the frame never showed (waited for ${readySelector(screen)})`);
  }
}

/** Opens the surface once: its address, then its keys, then its frame. */
async function open(session: MemoraSession, screen: LiveScreen) {
  if (screen.address)
    await session.electronApp.evaluate(({ app }, url) => {
      app.emit("open-url", { preventDefault: () => undefined }, url);
    }, screen.address);
  for (const [position, token] of screen.keys.entries()) {
    const step = parseKeyToken(token);
    if (!step) throw new Error(`keys[${position}] "${token}" is not a token`);
    try {
      if (step.kind === "wait")
        await session.page
          .locator(step.selector)
          .first()
          .waitFor({ state: "visible", timeout: liveTokenTimeoutMs });
      else if (step.kind === "click")
        await session.page.locator(step.selector).first().click({ timeout: liveTokenTimeoutMs });
      else await pressKeyStep(session, step);
    } catch (error) {
      throw new Error(`keys[${position}] "${token}": ${reasonOf(error)}`, { cause: error });
    }
  }
  await showReady(session, screen);
}

const screens = readScreens();
const run = journeysRun();
const reportFolder = join(run.evidenceDir, "live-screens");
const sessions = screens ? liveScreenSessions(screens) : [];
const results = new Map<number, LiveSurfaceResult>();

if (screens === null)
  test("live-screens: the listed surfaces in the built app", () => {
    test.skip(true, "MEMORA_LIVE_SCREENS names no list");
  });

// One test per listed surface: a surface that never shows fails its own test and the next one runs.
for (const [position, plan] of sessions.entries()) {
  const name = `${String(position + 1).padStart(2, "0")} ${plan.screen.id} (${plan.screen.profile})`;
  test(`live-screens: ${name}, both themes, 960 and 1440 px`, async () => {
    const result: LiveSurfaceResult = {
      opened: false,
      reason: "the surface's test did not finish",
      captures: [],
      diagnostics: []
    };
    results.set(position, result);
    let session: MemoraSession | null = null;
    try {
      const target = profileDir(run, plan.profileName);
      const userDataDir =
        plan.source === null
          ? await emptyProfile(target, run.repoRoot)
          : await cloneProfile(profileDir(run, plan.source), target, run.repoRoot);
      session = await launchMemora({ run, userDataDir });
      await waitForDatabase(session.page, 180_000);
      // Dark is the default (Q39) and a base stores its theme: the app is made to follow the window's scheme, as the
      // journeys do, so each capture is drawn in the theme asked for (the first live run of F6, 2026-11-26, drew
      // every "light" capture in dark and failed all 50 surfaces on it).
      await followSystemTheme(session);
      let reason: string | null = null;
      for (const [index, capture] of plan.captures.entries()) {
        await setContentSize(session, capture.width);
        const entry = {
          width: capture.width,
          shown: false,
          screenshots: [] as string[],
          contrastFailures: [] as string[],
          unsettled: [] as string[]
        };
        result.captures.push(entry);
        try {
          if (index === 0) await open(session, plan.screen);
          else await showReady(session, plan.screen);
        } catch (error) {
          reason ??= `${capture.width} px: ${reasonOf(error)}`;
          const shot = join(
            reportFolder,
            `${String(capture.index).padStart(2, "0")}-${plan.screen.id}-${capture.width}-not-open.png`
          );
          await mkdir(reportFolder, { recursive: true });
          await session.page
            .screenshot({ path: shot })
            .then(() => result.diagnostics.push(shot))
            .catch(() => undefined);
          // The keys ran once, at the first width: a later width cannot do better than this one.
          if (index === 0) break;
          continue;
        }
        entry.shown = true;
        const record = await captureStep(
          session,
          "live-screens",
          capture.index,
          `${plan.screen.id}-${capture.width}`
        );
        entry.screenshots.push(...record.screenshots);
        entry.contrastFailures.push(...stepFailures(record));
        // A deadline hit of the wait for still colours: in report.json and the summary, not a failure.
        entry.unsettled.push(...unsettledNotes(record));
      }
      result.opened = reason === null && result.captures.length === plan.captures.length;
      result.reason = reason;
    } catch (error) {
      result.opened = false;
      result.reason = `setup or capture failed: ${reasonOf(error)}`;
    } finally {
      await session?.close().catch(() => undefined);
    }
    const failures = result.captures.flatMap((capture) => capture.contrastFailures);
    test
      .info()
      .annotations.push({ type: "contrast failures", description: String(failures.length) });
    expect([...(result.opened ? [] : [`did not open: ${result.reason}`]), ...failures]).toEqual([]);
  });
}

// After every surface was tried: the per-surface report and one line each.
test.afterAll(async () => {
  if (screens === null) return;
  const report = buildLiveScreensReport(sessions, results);
  await mkdir(reportFolder, { recursive: true });
  await writeFile(
    join(reportFolder, "report.json"),
    `${JSON.stringify({ run: run.id, ...report }, null, 2)}\n`
  );
  for (const surface of report.surfaces) console.log(liveSurfaceLine(surface));
  console.log(liveScreensSummary(report));
});
