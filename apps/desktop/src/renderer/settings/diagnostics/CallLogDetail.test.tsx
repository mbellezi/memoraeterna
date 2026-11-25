// The DOM globals must exist before Radix loads: keep this import first.
import { createTestDom, enableFocus, type TestDom } from "../../workspace/test-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createTranslator } from "@app/i18n";

import {
  monitoringDetailSchema,
  monitoringRowSchema,
  type MonitoringDetail,
  type MonitoringRow
} from "../../../shared/monitoring";
import { createFakeAppEvents, type FakeAppEvents } from "../../lib/fake-app-events";
import { CallLogView } from "./CallLogView";
import { useCallLog } from "./use-call-log";

/**
 * The row detail of the AI call log (F6 T203 part b). The fake `window.app.monitoring` is written
 * from main: `list` answers the page the repository selects (`monitoring-service.ts:136-139`), and
 * `detail` answers the stored record or null for one that is gone (`monitoring-service.ts:140-143`,
 * which parses the row, `parameters`, `details`, `input` and `output` with `monitoringDetailSchema`).
 * `input` and `output` are null unless the call was made while full capture was on
 * (`MonitoringService.start` and `finish`, `monitoring-service.ts:46,67`).
 */

const en = createTranslator("en");
const idOf = (n: number): string => `50000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

const row = (n: number, over: Record<string, unknown> = {}): MonitoringRow =>
  monitoringRowSchema.parse({
    id: idOf(n),
    kind: "ai",
    operation: `job-${n}`,
    taskType: `job-${n}`,
    stage: "run",
    context: {},
    sources: [],
    provider: "openai-codex",
    modelId: "gpt-5.6-luna",
    runtime: "remote",
    profileId: null,
    aiTaskRunId: null,
    status: "succeeded",
    startedAt: new Date(Date.now() - n * 60_000).toISOString(),
    finishedAt: null,
    durationMs: 1_200,
    tokenUsage: { totalTokens: 100 * n },
    costEstimate: null,
    debugRecorded: false,
    hasPayload: false,
    error: null,
    ...over
  });
const detail = (n: number, over: Record<string, unknown> = {}): MonitoringDetail =>
  monitoringDetailSchema.parse({
    ...row(n),
    parameters: {},
    details: {},
    input: null,
    output: null,
    ...over
  });

let dom: TestDom;
let events: FakeAppEvents;
let rows: MonitoringRow[];
let details: Map<string, MonitoringDetail | "fail">;
let detailCalls: string[];

const totals = (list: MonitoringRow[]) => ({
  count: list.length,
  failed: 0,
  running: 0,
  tokens: null,
  inputTokens: null,
  outputTokens: null,
  reasoningTokens: null,
  cachedInputTokens: null,
  costEstimate: null,
  missingUsage: 0,
  missingCost: 0
});

function Harness() {
  const state = useCallLog(true);
  return <CallLogView t={en} state={state} />;
}

const settle = async () => {
  for (let step = 0; step < 4; step += 1) await dom.act(() => void vi.advanceTimersByTime(0));
};
const mount = async (element = <Harness />) => {
  dom = createTestDom();
  enableFocus();
  events = createFakeAppEvents();
  detailCalls = [];
  (dom.window as unknown as { app: unknown }).app = {
    ...events.api,
    monitoring: {
      list: () => Promise.resolve({ rows, totals: totals(rows) }),
      detail: (id: string) => {
        detailCalls.push(id);
        const found = details.get(id);
        if (found === "fail") return Promise.reject(new Error("read failed"));
        return Promise.resolve(found ?? null);
      },
      prune: () => Promise.resolve({ cutoff: new Date().toISOString(), count: 0 })
    }
  };
  await dom.render(element);
  await settle();
};

beforeEach(() => {
  vi.useFakeTimers();
  rows = [row(1), row(2), row(3)];
  details = new Map(rows.map((entry, index) => [entry.id, detail(index + 1)]));
});
afterEach(async () => {
  await dom.dispose();
  vi.useRealTimers();
});

const callRow = (n: number) =>
  dom.document.querySelector<HTMLElement>(`[data-call-id="${idOf(n)}"]`)!;
const panels = () => [...dom.document.querySelectorAll<HTMLElement>("[data-call-detail]")];
const stateOf = (panel: Element | undefined) =>
  panel?.querySelector("[data-detail-state]")?.getAttribute("data-detail-state");
const open = async (n: number) => {
  dom.key(callRow(n), "Enter");
  await settle();
};

describe("the call log's row detail", () => {
  it("opens a row on Enter and on Space, closes it on Escape, and says its state on the row", async () => {
    await mount();
    expect(callRow(1).getAttribute("aria-expanded")).toBe("false");
    expect(panels()).toHaveLength(0);

    dom.key(callRow(1), "Enter");
    await settle();
    expect(callRow(1).getAttribute("aria-expanded")).toBe("true");
    expect(panels()).toHaveLength(1);
    expect(callRow(1).getAttribute("aria-controls")).toBe(panels()[0]?.id);
    expect(detailCalls).toEqual([idOf(1)]);

    dom.key(callRow(1), "Escape");
    await settle();
    expect(callRow(1).getAttribute("aria-expanded")).toBe("false");
    expect(panels()).toHaveLength(0);

    dom.key(callRow(1), " ");
    await settle();
    expect(panels()).toHaveLength(1);
    // Enter on an open row closes it: the same key toggles.
    dom.key(callRow(1), "Enter");
    await settle();
    expect(panels()).toHaveLength(0);
  });

  it("opens a row by a click anywhere on it, and a row has a name for what pressing it does", async () => {
    await mount();
    await dom.act(
      () =>
        void callRow(2)
          .querySelector("td:nth-child(2)")
          ?.dispatchEvent(new dom.window.Event("click", { bubbles: true }))
    );
    await settle();
    expect(callRow(2).getAttribute("aria-expanded")).toBe("true");
    expect(callRow(2).textContent).toContain("Hide details");
    expect(callRow(1).textContent).toContain("Show details");
  });

  it("keeps one row open at a time", async () => {
    await mount();
    await open(1);
    await open(2);
    expect(panels()).toHaveLength(1);
    expect(panels()[0]?.getAttribute("data-call-detail")).toBe(idOf(2));
    expect(callRow(1).getAttribute("aria-expanded")).toBe("false");
    expect(callRow(2).getAttribute("aria-expanded")).toBe("true");
  });

  it("closes on Escape pressed inside the detail and returns the focus to the row", async () => {
    await mount();
    await open(1);
    const inside = panels()[0]?.querySelector("section");
    expect(inside).not.toBeNull();
    dom.key(inside as Element, "Escape");
    await settle();
    expect(panels()).toHaveLength(0);
    expect(dom.document.activeElement).toBe(callRow(1));
  });

  it("scopes its ids to the log's own root: two logs side by side never share a panel id", async () => {
    await mount(
      <>
        <Harness />
        <Harness />
      </>
    );
    const first = dom.document.querySelectorAll<HTMLElement>(`[data-call-id="${idOf(1)}"]`)[0]!;
    const second = dom.document.querySelectorAll<HTMLElement>(`[data-call-id="${idOf(1)}"]`)[1]!;
    dom.key(first, "Enter");
    dom.key(second, "Enter");
    await settle();
    const ids = panels().map((panel) => panel.id);
    expect(ids).toHaveLength(2);
    expect(new Set(ids).size).toBe(2);
    expect(first.getAttribute("aria-controls")).toBe(ids[0]);
    expect(second.getAttribute("aria-controls")).toBe(ids[1]);
  });

  it("shows the facts of a found call, with the field each comes from", async () => {
    details.set(
      idOf(1),
      detail(1, {
        sources: [{ id: "70000000-0000-4000-8000-000000000001", title: "Streets for People" }],
        tokenUsage: {
          inputTokens: 1_200,
          outputTokens: 640,
          cachedInputTokens: 500,
          totalTokens: 1_840
        },
        costEstimate: 0.0042,
        aiTaskRunId: "80000000-0000-4000-8000-000000000001",
        details: { attempts: 2 }
      })
    );
    await mount();
    await open(1);
    const panel = panels()[0]!;
    expect(stateOf(panel)).toBe("found");
    const fact = (id: string) => panel.querySelector(`[data-fact="${id}"] dd`)?.textContent;
    expect(fact("model")).toBe("gpt-5.6-luna");
    expect(fact("provider")).toBe("ChatGPT subscription");
    expect(fact("runtime")).toBe("In the cloud");
    expect(fact("duration")).toBe("1.2 s");
    // Identifiers and the recorded values are under "Technical data", with the raw ones.
    const technical = panel.querySelector("[data-detail-technical]")!;
    const inside = (id: string) => technical.querySelector(`[data-fact="${id}"] dd`)?.textContent;
    expect(inside("id")).toBe(idOf(1));
    expect(inside("audit")).toBe("80000000-0000-4000-8000-000000000001");
    expect(inside("runtimeValue")).toBe("remote");
    expect(inside("providerValue")).toBe("openai-codex");
    for (const id of ["id", "audit", "stage", "runtimeValue"])
      expect(panel.querySelector(`[data-detail-technical] [data-fact="${id}"]`)).not.toBeNull();
    expect(panel.querySelectorAll('[data-fact="id"]')).toHaveLength(1);
    expect(fact("inputTokens")).toBe("1,200");
    expect(fact("totalTokens")).toBe("1,840");
    expect(fact("cost")).toBe("$0.0042");
    expect(panel.textContent).toContain("Streets for People");
    expect(panel.textContent).toContain("Cached input and reasoning are already counted");
    // The run's own data is behind "Technical data", not on the first read.
    expect(technical.tagName).toBe("DETAILS");
    expect(technical.hasAttribute("open")).toBe(false);
  });

  it("never invents what main does not return: without full capture there is no prompt and no answer", async () => {
    await mount();
    await open(1);
    const panel = panels()[0]!;
    expect(panel.querySelector("[data-payload]")).toBeNull();
    expect(panel.querySelector("pre")).toBeNull();
    const note = panel.querySelector("[data-detail-text-note]")?.textContent ?? "";
    expect(note).toContain("is not kept and cannot be recovered");
    expect(note).toContain("Full prompts and responses");
    expect(note).toContain("on this page");
    expect(panel.querySelector("[data-detail-text-kept]")).toBeNull();
    // A cost the model did not report is left out: no row that says so, and no zero.
    expect(panel.querySelector('[data-fact="cost"]')).toBeNull();
    expect(panel.textContent).not.toContain("Not reported");
  });

  it("shows the prompt and the answer whole when main returns them, and wraps what is long", async () => {
    const prompt = "Resuma o texto. ".repeat(3_000);
    details.set(idOf(1), detail(1, { input: prompt, output: { summary: "ok" }, hasPayload: true }));
    await mount();
    await open(1);
    const panel = panels()[0]!;
    const blocks = [...panel.querySelectorAll("[data-payload]")];
    expect(blocks.map((block) => block.getAttribute("data-payload"))).toEqual(["input", "output"]);
    const input = blocks[0]!.querySelector("pre")!;
    expect(input.getAttribute("tabindex")).toBe("0");
    expect(input.className).toContain("whitespace-pre-wrap");
    expect(input.className).toContain("overflow-wrap:anywhere");
    // 48,000 characters: the first 32,000 and the way to the rest, then all of it.
    expect(input.textContent).toHaveLength(32_000);
    const more = [...blocks[0]!.querySelectorAll("button")].find(
      (button) => button.textContent === "Show the remaining 16,000 characters"
    );
    expect(more).toBeDefined();
    expect(blocks[0]?.textContent).toContain("32,000 of 48,000 characters");
    await dom.act(() => void more?.dispatchEvent(new dom.window.Event("click", { bubbles: true })));
    expect(blocks[0]!.querySelector("pre")?.textContent).toBe(prompt);
    expect(blocks[0]!.querySelector("button")).toBeNull();
    expect(blocks[1]!.querySelector("pre")?.textContent).toBe(
      JSON.stringify({ summary: "ok" }, null, 2)
    );
    expect(panel.querySelector("[data-detail-text-note]")).toBeNull();
    // One line says why the text is there, above it.
    expect(panel.querySelector("[data-detail-text-kept]")?.textContent).toContain(
      "“Full prompts and responses” was on"
    );
  });

  it("says how much the next press shows when the rest is more than one step", async () => {
    details.set(idOf(1), detail(1, { input: "x".repeat(100_000) }));
    await mount();
    await open(1);
    const block = panels()[0]!.querySelector("[data-payload]")!;
    const press = () =>
      [...block.querySelectorAll("button")].find((button) =>
        /^Show the /u.test(button.textContent)
      );
    expect(press()?.textContent).toBe("Show the next 32,000 characters");
    await dom.act(
      () => void press()?.dispatchEvent(new dom.window.Event("click", { bubbles: true }))
    );
    await dom.act(
      () => void press()?.dispatchEvent(new dom.window.Event("click", { bubbles: true }))
    );
    expect(block.querySelector("pre")?.textContent).toHaveLength(96_000);
    expect(press()?.textContent).toBe("Show the remaining 4,000 characters");
  });

  it("shades the bottom edge of a text box that holds more than it shows, and only then", async () => {
    details.set(idOf(1), detail(1, { input: "the prompt", output: "the answer" }));
    await mount();
    const proto = dom.window.HTMLElement.prototype;
    const metrics = { scrollHeight: 400, clientHeight: 100, scrollTop: 0 };
    for (const key of ["scrollHeight", "clientHeight", "scrollTop"] as const)
      Object.defineProperty(proto, key, { configurable: true, get: () => metrics[key] });
    await open(1);
    const boxes = () => [...panels()[0]!.querySelectorAll<HTMLElement>("[data-payload] pre")];
    expect(boxes().every((box) => box.hasAttribute("data-more-below"))).toBe(true);
    // Scrolled to its end, the shade goes.
    metrics.scrollTop = 300;
    await dom.act(() => void boxes()[0]?.dispatchEvent(new dom.window.Event("scroll")));
    expect(boxes()[0]?.hasAttribute("data-more-below")).toBe(false);
    expect(boxes()[1]?.hasAttribute("data-more-below")).toBe(true);
    // A box that holds all it has is not shaded.
    metrics.scrollHeight = 100;
    metrics.scrollTop = 0;
    await dom.act(() => void boxes()[1]?.dispatchEvent(new dom.window.Event("scroll")));
    expect(boxes()[1]?.hasAttribute("data-more-below")).toBe(false);
  });

  it("shows a prompt or an answer that is JSON text exactly as main returned it", async () => {
    const answer = '{"2":"b","1":"a","big":12345678901234567890}';
    const prompt = '```json\n{"a":1,"a":2}\n```';
    details.set(idOf(1), detail(1, { input: prompt, output: answer, hasPayload: true }));
    await mount();
    await open(1);
    const panel = panels()[0]!;
    expect(panel.querySelector('[data-payload="input"] pre')?.textContent).toBe(prompt);
    expect(panel.querySelector('[data-payload="output"] pre')?.textContent).toBe(answer);
  });

  it("says why there is no answer when only the prompt was stored", async () => {
    rows = [row(1, { status: "failed", error: "connection reset" })];
    details.set(
      idOf(1),
      detail(1, { status: "failed", input: "the prompt", error: "connection reset" })
    );
    await mount();
    await open(1);
    const panel = panels()[0]!;
    expect(panel.querySelector('[data-payload="input"]')).not.toBeNull();
    expect(panel.querySelector('[data-payload="output"]')).toBeNull();
    expect(panel.querySelector("[data-detail-text-note]")?.textContent).toBe(
      "The call ended without a stored response."
    );
  });

  it("gives a failure the words the table gives it, with the raw code under Technical data", async () => {
    rows = [row(1, { status: "failed", error: "errors.common.timeout" })];
    details.set(idOf(1), detail(1, { status: "failed", error: "errors.common.timeout" }));
    await mount();
    expect(callRow(1).parentElement?.textContent).toContain("The operation timed out.");
    await open(1);
    const panel = panels()[0]!;
    expect(panel.querySelector('[data-fact="message"] dd')?.textContent).toBe(
      "The operation timed out."
    );
    expect(
      panel.querySelector('[data-detail-technical] [data-fact="errorCode"] dd')?.textContent
    ).toBe("errors.common.timeout");
    // The message is said once: the row's own line gives way to the panel while it is open.
    expect(dom.document.body.textContent?.split("The operation timed out.").length).toBe(2);
    dom.key(callRow(1), "Escape");
    await settle();
    expect(dom.document.body.textContent?.split("The operation timed out.").length).toBe(2);
  });

  it("keeps a failed call's message in the open block while its detail is read, and when the read fails", async () => {
    rows = [row(1, { status: "failed", error: "errors.common.timeout" })];
    details.set(idOf(1), "fail");
    await mount();
    await open(1);
    const panel = panels()[0]!;
    expect(stateOf(panel)).toBe("error");
    expect(panel.querySelector("[data-detail-message]")?.textContent).toBe(
      "The operation timed out."
    );
  });

  it("says a call that still runs has no tokens or cost yet, once", async () => {
    rows = [row(1, { status: "running", durationMs: null, tokenUsage: {} })];
    details.set(
      idOf(1),
      detail(1, { status: "running", durationMs: null, tokenUsage: {}, input: "the prompt" })
    );
    await mount();
    await open(1);
    const panel = panels()[0]!;
    expect(panel.querySelector('[data-fact="usagePending"] dd')?.textContent).toBe("Not yet");
    expect(panel.querySelector('[data-fact="cost"]')).toBeNull();
    expect(panel.querySelector('[data-fact="totalTokens"]')).toBeNull();
    expect(panel.textContent).not.toContain("Not reported");
  });

  it("says a record that is gone: the call was deleted after the list was read", async () => {
    details.delete(idOf(2));
    await mount();
    await open(2);
    const panel = panels()[0]!;
    expect(stateOf(panel)).toBe("missing");
    expect(panel.textContent).toContain("There are no details for this call any more.");
    expect(panel.textContent).toContain("“Delete old records…” is what removes the details.");
    expect(panel.textContent).not.toMatch(/probably|most likely/u);
    expect(panel.querySelector('[role="status"]')).not.toBeNull();
    expect(panel.querySelector("dl")).toBeNull();
  });

  it("says a failed read in place, with what is kept and one retry that reads again", async () => {
    details.set(idOf(3), "fail");
    await mount();
    await open(3);
    const panel = panels()[0]!;
    expect(stateOf(panel)).toBe("error");
    expect(panel.querySelector('[role="alert"]')).not.toBeNull();
    expect(panel.textContent).toContain("The details of this call could not be read.");
    expect(panel.textContent).toContain("The read failed; nothing was changed.");
    expect(panel.textContent).not.toContain("kept");
    details.set(idOf(3), detail(3));
    const retry = [...panel.querySelectorAll("button")].find(
      (button) => button.textContent === "Retry"
    );
    await dom.act(
      () => void retry?.dispatchEvent(new dom.window.Event("click", { bubbles: true }))
    );
    await settle();
    expect(detailCalls).toEqual([idOf(3), idOf(3)]);
    expect(stateOf(panels()[0])).toBe("found");
  });

  it("is loading while the read waits, with a busy status", async () => {
    await mount();
    const original = (dom.window as unknown as { app: { monitoring: { detail: unknown } } }).app;
    original.monitoring.detail = () => new Promise(() => undefined);
    await open(1);
    const panel = panels()[0]!;
    expect(stateOf(panel)).toBe("loading");
    expect(panel.querySelector('[aria-busy="true"]')).not.toBeNull();
  });

  it("keeps the open row open when the table is read again and its call is still listed", async () => {
    await mount();
    await open(2);
    rows = [row(4), ...rows];
    events.emit({ type: "monitoring.changed", since: new Date().toISOString() });
    await settle();
    expect(callRow(4)).not.toBeNull();
    expect(callRow(2).getAttribute("aria-expanded")).toBe("true");
    expect(panels()).toHaveLength(1);
    expect(stateOf(panels()[0])).toBe("found");
  });

  it("shows nothing open for a call that left the table (deleted), and closes the row on a new filter", async () => {
    await mount();
    await open(2);
    rows = rows.filter((entry) => entry.id !== idOf(2));
    events.emit({ type: "monitoring.changed", since: new Date().toISOString() });
    await settle();
    expect(panels()).toHaveLength(0);
    expect(dom.document.querySelector(`[data-call-id="${idOf(2)}"]`)).toBeNull();

    // The call comes back: it does not reopen by itself (and does not read its prompt again).
    const readsBefore = detailCalls.length;
    rows = [row(1), row(2), row(3)];
    events.emit({ type: "monitoring.changed", since: new Date().toISOString() });
    await settle();
    expect(callRow(2).getAttribute("aria-expanded")).toBe("false");
    expect(panels()).toHaveLength(0);
    expect(detailCalls).toHaveLength(readsBefore);

    // A new filter closes the open row: the list it shows is another one.
    await open(1);
    expect(panels()).toHaveLength(1);
    const failedOnly = [...dom.document.querySelectorAll("button")].find(
      (button) => button.textContent === "Failed only"
    );
    await dom.act(
      () => void failedOnly?.dispatchEvent(new dom.window.Event("click", { bubbles: true }))
    );
    await settle();
    expect(panels()).toHaveLength(0);
    const all = [...dom.document.querySelectorAll("button")].find(
      (button) => button.textContent === "All"
    );
    await dom.act(() => void all?.dispatchEvent(new dom.window.Event("click", { bubbles: true })));
    await settle();
    expect(callRow(1).getAttribute("aria-expanded")).toBe("false");
  });

  it("reads the detail again when the open call finishes, keeping the facts until the new ones arrive", async () => {
    rows = [row(1, { status: "running", durationMs: null, tokenUsage: {} })];
    details.set(
      idOf(1),
      detail(1, { status: "running", durationMs: null, tokenUsage: {}, input: "the prompt" })
    );
    await mount();
    await open(1);
    expect(panels()[0]?.querySelector("[data-detail-text-note]")?.textContent).toContain(
      "has not finished"
    );
    rows = [row(1)];
    details.set(idOf(1), detail(1, { input: "the prompt", output: "the answer" }));
    events.emit({ type: "monitoring.changed", since: new Date().toISOString() });
    await settle();
    expect(detailCalls).toEqual([idOf(1), idOf(1)]);
    expect(panels()[0]?.querySelector('[data-payload="output"] pre')?.textContent).toBe(
      "the answer"
    );
  });
});
