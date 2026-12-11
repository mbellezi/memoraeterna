// The structure reading (F7, the owner's ruling of 12-11, "Pode oferecer como alternativa"): in the
// structure review of a paper's import the person asks the AI for its own reading of the divisions
// and chooses between it and the automatic one. A golden paper no other journey imports
// (`transinformacao-esquecimento-destruicao-2025`, Portuguese, its sections set as headings, no PDF
// outline) is added on a BASE-J clone through Add's "Mais opções de importação…" with the default
// plan and the structure review kept on, chosen as an academic paper on its details page, and walked
// by clicks and keys only:
//   - the offer under the review's title; its disclosure names the reader, the number of lines that
//     leave this Mac (`data-lines`) and the cost line of the route's billing (`data-billing`; the
//     journeys' writer is the ChatGPT / Codex subscription: the DEV stub in a replay, the real sign-in
//     in a record); Escape from inside it and its Cancel close it with the focus back on its toggle;
//     the request goes only by its send button (↵ on it). ⌘↵ always imports, the disclosure open or
//     not (the DOM tests cover it), so the journey never presses it there;
//   - while it reads (a record only: a replay answers at once) the cancel line shows and the tree
//     stays usable: the arrow keys move its selection;
//   - on arrival the first tab stays open, the arrival line shows, the AI tab carries its "nova" mark
//     and the focus never falls to the page; the comparison line says where the readings differ; the
//     AI's tab (opened with the arrow keys) loses its mark, marks the reading as the AI's with its
//     model (`data-structure-place`), tags what differs (`data-reading-difference`), quotes the AI's
//     note in the content language (its `lang`), and ⌘G walks to the next difference; when the AI
//     read the same units with the same titles, the identical line shows instead, and the run says
//     which happened (annotation `outcome`);
//   - each reading keeps its own edits across tab changes and ⌘Z undoes only the open one's;
//   - one difference is decided on its own: in the first tab ⌘J takes the AI's version of the point
//     ⌘G went to, the point stops being a difference and the reading says it is mixed, and ⌘Z
//     gives the tab back as it was;
//   - the footer names the AI's reading and says what "Continuar depois" keeps; the AI's reading is
//     imported: its units become the stored divisions, each placed by the AI (`ai-proposal`
//     provenance, read through `ingestion.getStructure`), and its child sources are queued like any
//     structured import's.
// The paper's conversion describes its picture (one `text-generation` call) before the review opens;
// the reading is one `structured-output` call (the catalog prompt `structure.propose`); the child
// sources' work under the default plan follows the import. A record run launches this profile
// (`f7-structure`, `recordProfiles` in `support/record.ts`) with the real writer and lets the clone's
// work settle before the app quits. A replay serves the calls from the cassette, and every miss fails
// the launch; until a record holds the reading, a replay proves the walk up to the send and stops on
// the failed reading, naming the launch's misses.
// Not a gating journey: replay it with its own `--grep "F7 structure reading"`.
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

import {
  createTranslator,
  normalizeLanguageCode,
  type MessageKey,
  type Translator
} from "@app/i18n";
import { expect, test, type Locator, type Page } from "@playwright/test";

import {
  captureStep,
  cassetteMisses,
  followSystemTheme,
  formatByTask,
  goldenSource,
  invokeApp,
  missFileTimes,
  missesWrittenSince,
  openClone,
  runCassetteDir,
  setContentSize,
  stepFailures,
  waitForDatabase,
  type MemoraSession
} from "./support/app.js";
import { openProfileDb, waitForSettled, type ProfileDb } from "./support/db.js";
import { stubOpenDialog } from "./support/dialog.js";
import { journeysRun } from "./support/profile.js";
import { recordMode, recordTestTimeoutMs, recordTimeout } from "./support/record.js";

/** The golden paper this journey imports (no other journey adds it, so no duplicate stands in the way). */
const sourceKey = "transinformacao-esquecimento-destruicao-2025";
const profile = "f7-structure";

/** A page of the rebuilt import (`data-import-page`: start, compose, structure, confirm...). */
const importPage = (page: Page, name: string): Locator =>
  page.locator(`[data-import-page="${name}"]`);
/** A page's primary button: the one footer button that carries the ⌘↵ key. */
const pagePrimary = (page: Page, name: string): Locator =>
  importPage(page, name).locator("footer button").filter({ hasText: "⌘↵" });

const escapeRegex = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");

/**
 * A message of the app as a pattern, in the profile's language: each named value becomes the given
 * group, the rest is matched as written; `^…$` around it when `whole`.
 */
function messagePattern(
  t: Translator,
  key: MessageKey,
  groups: Readonly<Record<string, string>>,
  whole = true
): RegExp {
  const names = Object.keys(groups);
  const marks = names.map((_, index) => `\u0001${index}\u0001`);
  let source = escapeRegex(
    t(key, { values: Object.fromEntries(names.map((name, index) => [name, marks[index]!])) })
  );
  names.forEach((name, index) => {
    source = source.replace(marks[index]!, groups[name]!);
  });
  return new RegExp(whole ? `^${source}$` : source, "u");
}

/** One step in both themes, dark first, contrast scanned (X12, soft: every step is walked). */
async function captureAndCheck(session: MemoraSession, index: number, step: string) {
  const record = await captureStep(session, profile, index, step, ["dark", "light"]);
  expect.soft(stepFailures(record), `${step} (X12)`).toEqual([]);
}

/**
 * The reading bar's state: the first `data-ai-reading` of the review (the bar comes before the
 * note): offer, disclosure, reading, failed, same, arrived.
 */
async function barState(review: Locator): Promise<string | null> {
  const first = review.locator("[data-ai-reading]").first();
  return (await first.count()) === 0 ? null : first.getAttribute("data-ai-reading");
}

/** What has the focus: the page's body, an element inside the review, or somewhere else. */
async function focusPlace(page: Page): Promise<"body" | "review" | "elsewhere"> {
  return page.evaluate(() => {
    const active = document.activeElement;
    if (!active || active === document.body) return "body";
    return active.closest('[data-import-page="import-structure"]') ? "review" : "elsewhere";
  });
}

/**
 * Moves the focus with Tab (or Shift+Tab) until it is on an element matching `selector`, as a person
 * walks the page; fails after `limit` presses.
 */
async function tabTo(page: Page, selector: string, backward = false, limit = 30): Promise<void> {
  const matches = () =>
    page.evaluate((wanted) => Boolean(document.activeElement?.matches(wanted)), selector);
  for (let press = 0; press < limit; press += 1) {
    if (await matches()) return;
    await page.keyboard.press(backward ? "Shift+Tab" : "Tab");
  }
  if (!(await matches()))
    throw new Error(
      `${limit} presses of ${backward ? "Shift+Tab" : "Tab"} never reached ${selector}`
    );
}

/** The index of the tree's selected row among its rows, -1 when none is selected. */
async function selectedRowIndex(tree: Locator): Promise<number> {
  return tree.evaluate((node) =>
    [...node.querySelectorAll('[role="treeitem"]')].findIndex(
      (row) => row.getAttribute("aria-selected") === "true"
    )
  );
}

/** A tab's count of units ("Automática · 10 capítulos" → 10). */
async function tabCount(tab: Locator): Promise<number> {
  const text = (await tab.textContent()) ?? "";
  const found = /·\s*(\d+)/u.exec(text);
  if (!found) throw new Error(`The tab "${text}" carries no count`);
  return Number(found[1]);
}

/** The difference tags a tree shows, by kind (`data-reading-difference`). */
async function differenceKinds(tree: Locator): Promise<Record<string, number>> {
  return tree.evaluate((node) => {
    const kinds: Record<string, number> = {};
    for (const tag of node.querySelectorAll("[data-reading-difference]")) {
      const kind = tag.getAttribute("data-reading-difference") ?? "";
      kinds[kind] = (kinds[kind] ?? 0) + 1;
    }
    return kinds;
  });
}

const total = (counts: Readonly<Record<string, number>>) =>
  Object.values(counts).reduce((sum, count) => sum + count, 0);

/** A stored division as `ingestion.getStructure` gives it (the fields this journey reads). */
interface StoredDivision {
  isProcessable: boolean;
  reviewStatus: string;
  childSourceItemId: string | null;
  evidence: Array<{ kind?: string; source?: string }>;
  metadata?: Record<string, unknown>;
}

/** Renames the tree row that has the focus by its own keys (↵, the title, ↵); returns the new title. */
async function renameFocusedRow(page: Page, tree: Locator, suffix: string): Promise<string> {
  await page.keyboard.press("Enter");
  const field = tree.locator("input");
  await expect(field).toBeFocused();
  const title = `${await field.inputValue()} ${suffix}`;
  await field.fill(title);
  await page.keyboard.press("Enter");
  await expect(field).toHaveCount(0);
  await expect(tree.getByRole("treeitem").filter({ hasText: title })).toHaveCount(1);
  return title;
}

test("F7 structure reading: a paper's review asks the AI for its reading, compares both, keeps each one's edits and imports the AI's", async () => {
  // A record run (global setup checked its credential): longer waits, the clone's work settled at the end.
  const recording = recordMode();
  test.setTimeout(recording ? recordTestTimeoutMs : 30 * 60_000);
  const run = journeysRun();
  const sourcePath = join(run.repoRoot, ".cache", "golden", "sources", `${sourceKey}.pdf`);
  const sourceHere = existsSync(sourcePath);
  // A record run must make this launch (its take is void without it): it says why here, where a
  // skip would leave only record.json's missing launch to say it.
  if (recording && !sourceHere)
    throw new Error(`A record run needs the golden paper ${sourcePath} (npm run golden:fetch)`);
  test.skip(!sourceHere, `the golden paper ${sourceKey} is not on this machine`);
  const file = await goldenSource(run.repoRoot, sourceKey);
  // The misses this launch leaves, named when the reading fails (the launch's close fails on them too).
  const cassetteDir = runCassetteDir(run);
  const missesAtStart = await missFileTimes(cassetteDir);
  const launchMisses = async () =>
    cassetteMisses(
      cassetteDir,
      missesWrittenSince(missesAtStart, await missFileTimes(cassetteDir))
    );
  const session = await openClone(run, profile);
  const { page } = session;
  let db: ProfileDb | null = null;
  let importStarted = false;
  let settledTake = false;
  const report: Record<string, unknown> = {};
  try {
    await waitForDatabase(page, 180_000);
    await setContentSize(session, 1440, 900);
    await expect(page.locator('[data-surface="shell"]').first()).toBeVisible({ timeout: 60_000 });
    await followSystemTheme(session);
    db = await openProfileDb(session.userDataDir);
    const { language, contentLanguage } = await invokeApp<{
      language: string;
      contentLanguage: string;
    }>(page, "settings.getApp");
    const t = createTranslator(normalizeLanguageCode(language));
    const reading = (key: string) => t(`import.structureEditor.aiReading.${key}` as MessageKey);
    const readingKey = (key: string) => `import.structureEditor.aiReading.${key}` as MessageKey;

    // 1. Add > "Mais opções de importação…": the default plan (the reading needs one that writes)
    // and the structure review kept on, so the paper stops at its details and then at its review.
    await page.getByRole("button", { name: t("workspace.titleBar.addMore"), exact: true }).click();
    await page.getByRole("menuitem", { name: t("addFlow.menu.more"), exact: true }).click();
    const start = importPage(page, "import-start");
    await expect(start).toBeVisible({ timeout: 60_000 });
    await start.locator("button[aria-expanded]").first().click();
    await page.locator(`[data-field="options-mode-secondBrain"]`).click();
    const reviewOption = page.locator(`[data-field="options-review"]`);
    if ((await reviewOption.getAttribute("aria-checked")) !== "true") await reviewOption.click();
    await expect(reviewOption).toHaveAttribute("aria-checked", "true");
    await page.keyboard.press("Escape");

    const sourcesBefore = await db.query<{ id: string }>("select id::text as id from source_items");
    await stubOpenDialog(session.electronApp, [file.path]);
    await start.locator("[data-drop-zone] button").click();
    const compose = importPage(page, "import-compose");
    await expect(compose, "a file read with the review kept on stops at its details").toBeVisible({
      timeout: recordTimeout(180_000, recording)
    });
    // The kind, as a person sets it: the chip, then "Artigo acadêmico".
    const kindChip = compose.locator('[data-field="compose-kind"]');
    await kindChip.click();
    await page
      .getByRole("menuitemradio", {
        name: new RegExp(`^${escapeRegex(t("import.sourceTypes.AcademicPaper"))}`, "u")
      })
      .click();
    await expect(kindChip).toHaveAttribute("data-kind", "AcademicPaper");
    await expect(
      page.getByRole("button", { name: t("import.flow.reviewStructure") }),
      "the paper's details offer no structure review"
    ).toBeVisible();
    await pagePrimary(page, "import-compose").click();
    const structure = importPage(page, "import-structure");
    await expect(
      structure,
      "the structure review did not open: the app found no divisions in the paper"
    ).toBeVisible({ timeout: recordTimeout(180_000, recording) });
    const tree = structure.getByRole("tree", { name: t("import.structureEditor.title") });
    await expect(tree.getByRole("treeitem").first()).toBeVisible();
    const detectedRows = await tree.getByRole("treeitem").count();
    await expect(
      structure.locator('[data-structure-place][data-read-by="detector"]'),
      "the review does not say the structure was detected"
    ).toBeVisible();

    // 2. The offer, then its disclosure: who reads, what leaves this Mac, the cost.
    const trigger = structure.locator("[data-ai-reading-trigger]");
    await expect(trigger).toBeVisible({ timeout: 60_000 });
    await expect(trigger).toHaveAttribute("aria-expanded", "false");
    await expect(trigger).toHaveText(reading("ask"));
    await expect(structure.getByText(reading("askHint"), { exact: true })).toBeVisible();
    // The offer is never among the import's buttons.
    await expect(structure.locator("footer [data-ai-reading-trigger]")).toHaveCount(0);
    await captureAndCheck(session, 0, "offer");

    const disclosure = structure.getByRole("region", { name: reading("disclosureLabel") });
    const row = (name: "who" | "evidence" | "cost") =>
      disclosure.locator(`[data-ai-reading-row="${name}"]`);
    /** Opens the disclosure (a click, or ↵ on its toggle) and waits for what it says. */
    const openDisclosure = async (how: "click" | "key") => {
      if (how === "click") await trigger.click();
      else {
        await expect(trigger).toBeFocused();
        await page.keyboard.press("Enter");
      }
      await expect(trigger).toHaveAttribute("aria-expanded", "true");
      // The toggle keeps its name, open or closed.
      await expect(trigger).toHaveText(reading("ask"));
      await expect(disclosure).toBeVisible();
      // "Verificando o que a IA receberia…" gives way to the three rows.
      await expect(disclosure.locator("[data-ai-reading-row]")).toHaveCount(3, {
        timeout: 60_000
      });
    };
    await openDisclosure("click");
    await expect(
      structure.locator('[data-ai-reading="unavailable"], [data-ai-reading="checkFailed"]'),
      "the reading is not offered on this paper"
    ).toHaveCount(0);
    // A remote reader: what leaves this Mac, never "what the AI reads".
    expect(await disclosure.locator("dt").allTextContents()).toEqual([
      reading("who"),
      reading("whatSent"),
      reading("cost")
    ]);
    // Who reads: its first span is the reader's sentence ("Trocar" and the route's note follow it).
    const whoText = ((await row("who").locator("dd > span").first().textContent()) ?? "").trim();
    const who = messagePattern(t, readingKey("whoProvider"), {
      model: "(?<model>.+?)",
      provider: "(?<provider>.+?)"
    }).exec(whoText);
    expect(who, `the reader is not named: "${whoText}"`).not.toBeNull();
    const readerModel = who!.groups!.model!.trim();
    const evidenceValue = row("evidence").locator("dd[data-lines]");
    const lines = Number(await evidenceValue.getAttribute("data-lines"));
    expect(lines, "the disclosure counts no line to send").toBeGreaterThan(0);
    const evidenceText = ((await evidenceValue.textContent()) ?? "").trim();
    const evidenceSaid = ["evidenceHeadings", "evidenceOutline"].some((key) =>
      messagePattern(t, readingKey(key), { lines: String(lines), chars: "\\d+" }).test(evidenceText)
    );
    expect(evidenceSaid, `what leaves this Mac is not said: "${evidenceText}"`).toBe(true);
    // The journeys' writer is the ChatGPT / Codex subscription: no per-use charge, a token bound.
    const costValue = row("cost").locator("dd[data-billing]");
    await expect(costValue).toHaveAttribute("data-billing", "subscription");
    const costText = ((await costValue.textContent()) ?? "").trim();
    expect(costText).toMatch(messagePattern(t, readingKey("costSubscription"), { tokens: ".+?" }));
    await expect(disclosure.locator("[data-ai-reading-send]")).toHaveText(reading("send"));
    report.disclosure = { readerModel, lines, evidence: evidenceText, cost: costText };
    test.info().annotations.push({
      type: "disclosure",
      description: `${readerModel}; ${lines} lines; ${costText}`
    });
    await captureAndCheck(session, 1, "disclosure");

    // Escape from inside it closes it and gives the focus back to its toggle; so does its Cancel.
    await page.keyboard.press("Tab");
    expect(
      await page.evaluate(() => Boolean(document.activeElement?.closest("section[aria-label]"))),
      "Tab from the toggle did not enter the disclosure"
    ).toBe(true);
    await page.keyboard.press("Escape");
    await expect(trigger).toHaveAttribute("aria-expanded", "false");
    await expect(disclosure).toHaveCount(0);
    await expect(trigger).toBeFocused();
    await expect(structure, "Escape in the disclosure left the review").toBeVisible();
    await openDisclosure("key");
    await disclosure.getByRole("button", { name: reading("cancel"), exact: true }).click();
    await expect(trigger).toHaveAttribute("aria-expanded", "false");
    await expect(trigger).toBeFocused();
    expect(await barState(structure), "closing the disclosure sent a request").toBe("offer");

    // The request goes by its send button only: Tab to it, ↵. (⌘↵ would import the reading shown.)
    await openDisclosure("key");
    await tabTo(page, "[data-ai-reading-send]");
    await page.keyboard.press("Enter");
    await expect
      .poll(() => barState(structure), { message: "the send button sent no request" })
      .not.toBe("disclosure");
    await expect(structure, "sending the request left the review").toBeVisible();
    const sourcesNow = await db.query<{ id: string }>("select id::text as id from source_items");
    expect(sourcesNow.length, "sending the request imported the paper").toBe(sourcesBefore.length);

    // 3. While it reads (only a live call is slow enough to see it), the cancel line shows, with the
    // focus on its cancel; the tree stays usable either way: the arrow keys move its selection.
    const readingSeen = (await barState(structure)) === "reading";
    if (readingSeen) {
      const cancel = structure.locator("[data-ai-reading-cancel]");
      await expect(cancel).toHaveText(reading("cancelReading"));
      await expect(cancel).toBeFocused();
    }
    test.info().annotations.push({
      type: "reading line",
      description: readingSeen ? "seen, with its cancel" : "the answer came before it could be seen"
    });
    await tree.getByRole("treeitem").first().click();
    const before = await selectedRowIndex(tree);
    await page.keyboard.press("ArrowDown");
    if (detectedRows > 1)
      await expect
        .poll(() => selectedRowIndex(tree), { message: "↓ did not move" })
        .toBe(before + 1);
    await expect(tree.locator('[role="treeitem"][aria-selected="true"]')).toBeFocused();

    // 4. The answer: two readings, the same one, or a failure (in a replay, a call the cassette lacks).
    await expect
      .poll(() => barState(structure), {
        message: "the AI's reading never came back",
        timeout: recordTimeout(180_000, recording)
      })
      .toMatch(/^(?:arrived|same|failed)$/u);
    const outcome = await barState(structure);
    if (outcome === "failed") {
      const said = (await structure.locator('[data-ai-reading="failed"]').textContent()) ?? "";
      const misses = await launchMisses();
      report.outcome = { failed: said, misses };
      await captureAndCheck(session, 2, "failed");
      throw new Error(
        `The AI's reading came back failed ("${said.trim()}"); this launch missed ${misses.total} ` +
          `cassette calls (${formatByTask(misses.byTask)}): record them (the record run of support/record.ts)`
      );
    }
    // The tab that was open stays open, and the focus stays where the person had it (the tree).
    expect(await focusPlace(page), "the focus fell to the page when the reading arrived").toBe(
      "review"
    );
    test.info().annotations.push({
      type: "outcome",
      description: outcome === "same" ? "identical" : "two readings"
    });

    let importedKind: "ai" | "auto" = "auto";
    let expectedUnits: number;
    const tablist = structure.getByRole("tablist", { name: reading("tabs") });
    const autoTab = structure.locator('[data-reading-tab="auto"]');
    const aiTab = structure.locator('[data-reading-tab="ai"]');
    if (outcome === "same") {
      // Nothing to choose: one line says so, no tabs, the offer asks for another reading.
      await expect(tablist).toHaveCount(0);
      const same = structure.locator('[data-ai-reading="same"]');
      const identical = messagePattern(
        t,
        readingKey("compare.identical"),
        { count: "(\\d+)", unit: ".+?", name: ".+?" },
        false
      );
      await expect(same.filter({ hasText: identical })).toBeVisible();
      await expect(trigger).toHaveText(reading("askAgain"));
      await captureAndCheck(session, 2, "identical");
      expectedUnits = Number(identical.exec((await same.first().textContent()) ?? "")?.[1]);
      report.outcome = { identical: true, units: expectedUnits };
    } else {
      // The first tab stays open; the arrival line and the AI tab's "nova" say a reading came.
      await expect(tablist).toBeVisible();
      await expect(autoTab).toHaveAttribute("aria-selected", "true");
      await expect(aiTab).toHaveAttribute("aria-selected", "false");
      await expect(aiTab).toContainText(reading("generated"));
      await expect(aiTab.locator("[data-reading-tab-new]")).toHaveText(reading("tabNew"));
      const autoCount = await tabCount(autoTab);
      const aiCount = await tabCount(aiTab);
      const arrived = structure.locator("[data-ai-reading-arrived]");
      await expect(arrived).toHaveText(
        messagePattern(t, readingKey("arrived"), { count: String(aiCount), unit: ".+?" })
      );
      // The line that says where they differ, and the navigator when they differ at several points.
      const compare = structure.locator("[data-reading-compare]");
      await expect(compare).toBeVisible();
      const points = Number(await compare.getAttribute("data-points"));
      expect(points, "two readings that differ nowhere").toBeGreaterThan(0);
      const navigator = compare.locator("[data-reading-next-difference]");
      if (points > 1) await expect(navigator).toHaveAttribute("data-total", String(points));
      else await expect(navigator).toHaveCount(0);
      const sentence = ((await compare.textContent()) ?? "").trim();
      const autoTags = await differenceKinds(tree);
      await captureAndCheck(session, 2, "arrival-first-tab");

      // The AI's tab, by the keyboard: back to the tab list (Shift+Tab), then →.
      await tabTo(page, '[role="tab"][aria-selected="true"]', true);
      await expect(autoTab).toBeFocused();
      await page.keyboard.press("ArrowRight");
      await expect(aiTab).toHaveAttribute("aria-selected", "true");
      await expect(aiTab).toBeFocused();
      // Opened, it is no longer new, and the arrival line has said what it had to say.
      await expect(aiTab.locator("[data-reading-tab-new]")).toHaveCount(0);
      await expect(arrived).toHaveCount(0);
      // The place line: the reading is the AI's, with its model.
      const place = structure.locator('[data-structure-place][data-read-by="ai"]');
      await expect(place).toBeVisible();
      const shownModel = (await place.getAttribute("data-model")) ?? "";
      expect(shownModel, "the place line names no model").not.toBe("");
      await expect(place).toContainText(t(readingKey("readBy"), { values: { model: shownModel } }));
      // The differences are tagged in the trees, in the AI's or in the first one.
      const aiTags = await differenceKinds(tree);
      expect(
        total(autoTags) + total(aiTags),
        "the readings differ but no row says where"
      ).toBeGreaterThan(0);
      // The AI's note, quoted in the content language it was asked in (its `lang`, not its words).
      const note = structure.locator('[data-ai-reading="note"]');
      await expect(
        note.getByText(messagePattern(t, readingKey("noteLabel"), { confidence: ".+?" }, false))
      ).toBeVisible();
      const quote = note.locator("q");
      await expect(quote, "the AI left no note").toHaveCount(1);
      await expect(quote).not.toHaveText("");
      const noteLanguage = (await quote.getAttribute("lang")) ?? "";
      expect(noteLanguage).toBe(contentLanguage);
      if (contentLanguage.toLowerCase().startsWith("pt"))
        expect(noteLanguage.toLowerCase().startsWith("en"), "the note was asked in English").toBe(
          false
        );
      await captureAndCheck(session, 3, "ai-tab");

      // ⌘G walks to the next difference: the position moves and the chosen row is of its group.
      let walked: string | null = null;
      if (points > 1) {
        const from = await navigator.getAttribute("data-position");
        await page.keyboard.press("Meta+g");
        await expect
          .poll(() => navigator.getAttribute("data-position"), { message: "⌘G did not move" })
          .not.toBe(from);
        const to = await navigator.getAttribute("data-position");
        expect(Number(to), "⌘G landed outside every difference").toBeGreaterThan(0);
        await expect(
          tree.locator('[role="treeitem"][aria-selected="true"][data-difference-group]')
        ).toBeFocused();
        walked = `${from} → ${to} of ${points}`;
      }
      report.outcome = {
        identical: false,
        autoCount,
        aiCount,
        points,
        sentence,
        kind: await compare.getAttribute("data-kind"),
        autoTags,
        aiTags,
        walked,
        readerModel,
        shownModel,
        noteLanguage
      };
      test.info().annotations.push({
        type: "readings",
        description:
          `automatic ${autoCount}, AI ${aiCount} (${shownModel}); ${points} points` +
          `${walked ? ` (⌘G ${walked})` : ""}; tags: automatic ${JSON.stringify(autoTags)}, ` +
          `AI ${JSON.stringify(aiTags)}`
      });

      // 5. Each reading keeps its own edits: one rename in the AI's tab, one in the first tab.
      await tabTo(page, '[role="treeitem"][tabindex="0"]');
      const aiTitle = await renameFocusedRow(page, tree, "(F7 IA)");
      await tabTo(page, '[role="tab"][aria-selected="true"]', true);
      await page.keyboard.press("ArrowLeft");
      await expect(autoTab).toHaveAttribute("aria-selected", "true");
      await expect(tree.getByRole("treeitem").filter({ hasText: aiTitle })).toHaveCount(0);
      await tabTo(page, '[role="treeitem"][tabindex="0"]');
      const autoTitle = await renameFocusedRow(page, tree, "(F7 auto)");
      await tabTo(page, '[role="tab"][aria-selected="true"]', true);
      await page.keyboard.press("ArrowRight");
      await expect(aiTab).toHaveAttribute("aria-selected", "true");
      await expect(tree.getByRole("treeitem").filter({ hasText: aiTitle })).toHaveCount(1);
      await expect(tree.getByRole("treeitem").filter({ hasText: autoTitle })).toHaveCount(0);
      // ⌘Z in the AI's tab undoes its rename there only.
      await page.keyboard.press("Meta+z");
      await expect(tree.getByRole("treeitem").filter({ hasText: aiTitle })).toHaveCount(0);
      await page.keyboard.press("ArrowLeft");
      await expect(autoTab).toHaveAttribute("aria-selected", "true");
      await expect(tree.getByRole("treeitem").filter({ hasText: autoTitle })).toHaveCount(1);
      await page.keyboard.press("ArrowRight");
      await expect(aiTab).toHaveAttribute("aria-selected", "true");
      expect(await tabCount(aiTab)).toBe(aiCount);

      // 5b. One difference decided on its own, in the first tab: ⌘G goes to a point where the AI's
      // version is offered (`data-reading-take`, from the AI), ⌘J takes it as an edit of that tab,
      // so the point stops being a difference (or the take is refused and says why, nothing
      // changed), and ⌘Z gives the tab back as it was. The AI's tab, the one imported, is untouched.
      await page.keyboard.press("ArrowLeft");
      await expect(autoTab).toHaveAttribute("aria-selected", "true");
      const pointsNow = Number(await compare.getAttribute("data-points"));
      const take = compare.locator("[data-reading-take]");
      const offered = async () =>
        expect(take)
          .toHaveCount(1, { timeout: 1_500 })
          .then(
            () => true,
            () => false
          );
      let takeOffered = await offered();
      for (let step = 0; !takeOffered && step < pointsNow; step += 1) {
        await page.keyboard.press("Meta+g");
        takeOffered = await offered();
      }
      let taken = "no point offers the other reading's version";
      if (takeOffered) {
        await expect(take).toHaveAttribute("data-from", "ai");
        const takeKind = await take.getAttribute("data-kind");
        const label = ((await take.textContent()) ?? "").trim();
        const rowsBefore = await tree.getByRole("treeitem").allTextContents();
        const refusal = structure.locator("[data-reading-take-refused]");
        await page.keyboard.press("Meta+j");
        await expect
          .poll(
            async () =>
              (await refusal.count()) > 0 ||
              Number(await compare.getAttribute("data-points")) === pointsNow - 1,
            { message: "⌘J neither took the AI's version nor said why not" }
          )
          .toBe(true);
        if ((await refusal.count()) > 0) {
          taken = `"${label}" (${takeKind}) refused: ${((await refusal.textContent()) ?? "").trim()}`;
          expect(await tree.getByRole("treeitem").allTextContents()).toEqual(rowsBefore);
        } else {
          taken = `"${label}" (${takeKind}): ${pointsNow} → ${pointsNow - 1} points`;
          // The reading says it is mixed, in its place line and in the footer.
          const mixed = t(readingKey("mixedAiOne"));
          await expect(structure.locator("[data-structure-place]")).toContainText(mixed);
          await expect(structure.locator("footer")).toContainText(mixed);
          await expect(tree.locator('[role="treeitem"][aria-selected="true"]')).toBeFocused();
          await captureAndCheck(session, 4, "point-taken");
          await page.keyboard.press("Meta+z");
          await expect
            .poll(() => compare.getAttribute("data-points"), { message: "⌘Z kept the take" })
            .toBe(String(pointsNow));
          expect(await tree.getByRole("treeitem").allTextContents()).toEqual(rowsBefore);
          await expect(structure.locator("footer")).not.toContainText(mixed);
        }
      }
      report.take = taken;
      test.info().annotations.push({ type: "take", description: taken });
      await tabTo(page, '[role="tab"][aria-selected="true"]', true);
      await page.keyboard.press("ArrowRight");
      await expect(aiTab).toHaveAttribute("aria-selected", "true");
      expect(await tabCount(aiTab)).toBe(aiCount);
      importedKind = "ai";
      expectedUnits = aiCount;
    }

    // 6. The footer names the reading that goes in (and, with two, what "Continuar depois" keeps);
    // the import, with the AI's tab open.
    const footer = structure.locator("footer");
    if (importedKind === "ai") {
      await expect(footer).toContainText(reading("footerAi"));
      await expect(footer).toContainText(reading("laterTwo"));
    }
    await expect(footer).toContainText(`${expectedUnits}`);
    const primary = pagePrimary(page, "import-structure");
    await expect(primary).toBeEnabled();
    importStarted = true;
    await primary.click();
    const top = page.locator('[data-surface="source"][data-panel-top]');
    await expect(top.getByRole("heading", { level: 1 }).first()).toBeVisible({
      timeout: recordTimeout(180_000, recording)
    });
    const known = new Set(sourcesBefore.map((source) => source.id));
    const added = (
      await db.query<{ id: string }>("select id::text as id from source_items")
    ).filter((source) => !known.has(source.id));
    expect(added.length, "the import stored no new source").toBeGreaterThan(0);
    const [stored] = await db.query<{ id: string }>(
      `select id::text as id from document_structures
        where root_source_item_id = any($1::uuid[]) order by revision desc limit 1`,
      [added.map((source) => source.id)]
    );
    expect(stored, "the paper has no stored structure").toBeDefined();
    // The stored structure through the app's own IPC: its units are the chosen reading's, and each
    // division of the AI's reading says the AI placed it.
    const view = await invokeApp<{ status: string; divisions: StoredDivision[] } | null>(
      page,
      "ingestion.getStructure",
      stored!.id
    );
    expect(view, "ingestion.getStructure found no structure").not.toBeNull();
    const units = view!.divisions.filter(
      (division) => division.isProcessable && division.reviewStatus !== "rejected"
    );
    expect(units.length, "the stored units are not the chosen reading's").toBe(expectedUnits);
    const byAi = (division: StoredDivision) =>
      division.metadata?.derivedFrom === "ai-proposal" ||
      division.evidence.some((item) => item.kind === "ai-proposal");
    if (importedKind === "ai")
      expect(
        view!.divisions.filter((division) => !byAi(division)).length,
        "a stored division of the AI's reading does not say the AI placed it"
      ).toBe(0);
    else expect(view!.divisions.some(byAi)).toBe(false);
    // Its child sources are made and queued, like any structured import's.
    const children = units.flatMap((unit) =>
      unit.childSourceItemId ? [unit.childSourceItemId] : []
    );
    expect(children.length, "a unit has no child source").toBe(units.length);
    const [queued] = await db.query<{ count: number }>(
      `select count(distinct source_item_id)::int as count from ingestion_runs
        where source_item_id = any($1::uuid[])`,
      [children]
    );
    expect(queued?.count, "the child sources were not queued").toBe(children.length);
    report.imported = {
      reading: importedKind,
      status: view!.status,
      units: units.length,
      children: children.length
    };
    await captureAndCheck(session, 5, "imported");

    // The import's own work settles before the app quits (its calls are the cassette's).
    settledTake = true;
    const settled = await waitForSettled(db, { timeoutMs: recordTimeout(30 * 60_000, recording) });
    report.setAside = settled.setAside;
  } finally {
    // A record run lets the clone's work settle before the app quits, whatever the journey's bars
    // said: work left queued or running at quit is a reason to void the take (`record-summary.ts`).
    // The clone's queue stays paused, as BASE-J left it: what the pause holds is set aside, not awaited.
    if (recording && importStarted && !settledTake && db)
      await waitForSettled(db, { timeoutMs: recordTimeout(30 * 60_000, recording) }).catch(
        (error: unknown) => {
          console.error(
            `F7 structure reading record: the work did not settle (${error instanceof Error ? error.message : String(error)})`
          );
        }
      );
    const evidence = join(run.evidenceDir, profile);
    await mkdir(evidence, { recursive: true });
    await writeFile(join(evidence, "report.json"), `${JSON.stringify(report, null, 2)}\n`);
    await db?.close();
    await session.close();
  }
});
