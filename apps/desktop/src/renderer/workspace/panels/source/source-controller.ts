import { objectResolveManyMax, type ImportEstimate } from "@app/domain";

import type { AppEventHandler, AppEventType } from "../../../../shared/app-events";
import type { DesktopApi, SourceDetail } from "../../../../shared/ipc";
import type { LibrarySourceProgress } from "../../../../shared/ipc-library";
import type { ViewHistoryRecordInput } from "../../../../shared/view-history";
import { subscribe } from "../../../lib/app-events";
import { defaultProcessingPlan } from "../../add/plan-options";
import {
  noticeForKinds,
  noticeForTargets,
  type ObjectChangeNotice,
  type ObjectTarget
} from "../../../lib/object-events";
import { isUnsorted, ribbonSegments } from "../../PathRibbon";
import { noteParts, sourceListName } from "./source-panel-model";
import { stripModel } from "./source-strip-model";
import { summaryRefreshRequest } from "./parts/summary-refresh";
import { updateNotesRequest } from "./edit/update-notes";
import { errorMessageKey } from "../import/descriptor-values";

/**
 * The state of one Source panel, outside React so every rule is tested without a renderer.
 *
 * It reads the source (`knowledge.getSourceDetail`) and the generation strip's values
 * (`library.sourceProgress`) once when the panel is shown, and again only when the bus says
 * something changed: `object.changed` for the source or any note, `tree.changed` for the places of
 * its notes, and `job.progress` only while the strip is live. A hidden panel loads nothing and
 * listens to nothing. Reads are coalesced (one in flight, one waiting) and a failed re-read keeps
 * what is shown. There is no timer that asks again: a quiet period after a pushed change only joins
 * the changes of one burst into one read.
 */

export type SourceLoad =
  | { status: "loading" }
  | { status: "error" }
  | { status: "missing" }
  | { status: "ready"; detail: SourceDetail };

export type StripRead =
  | { status: "loading" }
  | { status: "error" }
  | { status: "ready"; progress: NonNullable<LibrarySourceProgress> };

/** Where a note sits in the tree: the crumbs of its primary path. */
export type NotePath =
  | { status: "loading" }
  | { status: "error" }
  | { status: "unplaced" }
  | { status: "placed"; crumbs: ReadonlyArray<{ id: string; title: string }> };

/** The money line of the strip: the import estimate, once, from the passages indexed. */
export type CostRead =
  { status: "idle" } | { status: "error" } | { status: "ready"; estimate: ImportEstimate };

export type RunActionState = { status: "idle" } | { status: "pending" } | { status: "failed" };

/**
 * "Atualizar notas" adds one state (MNOTES): the main process refused the request because a run of
 * this source is already active (`sourceWorkspace.processing`, a second click or a second panel).
 * It reads as pending, with its own line, until the strip shows that run. And one outcome: the run
 * the update asked for (or the one main named) ended failed or cancelled: "unfinished", the previous
 * text and its notes still in use, the button back. A run that succeeds needs no line: the source's
 * marks change and the strip goes away.
 */
export type NotesUpdateState = RunActionState | { status: "already" } | { status: "unfinished" };

/**
 * What "Atualizar notas com o texto novo" would use, read before the click (M3): whether a writing
 * route is ready (it chooses the plan, as an import does), its billing as the import estimate names
 * it, and the model's name. A number needs the new text's passages, which exist only once a run
 * has divided it, so none is promised here: the strip says the amount once the run has started.
 */
export type NotesRoute =
  | { status: "loading" }
  /** The route could not be read (N3): "could not check", with a retry; never "no writer". */
  | { status: "error" }
  | {
      status: "ready";
      writer: boolean;
      billing: ImportEstimate["billing"] | null;
      model: string | null;
    };

export interface SourceSnapshot {
  load: SourceLoad;
  strip: StripRead;
  paths: ReadonlyMap<string, NotePath>;
  /** The titles of the parts the source's notes rest on (a division of a paper), by id. */
  parts: ReadonlyMap<string, string>;
  cost: CostRead;
  action: RunActionState;
  /** The only source in the library: the strip's hint also introduces the Gardener (A6). */
  firstSource: boolean;
  /** When the answer on screen was read; "agora mesmo" and the time left are measured against it. */
  readAt: number;
  /**
   * Moves when the source's relations to other sources may have changed (a link job promoted some,
   * or the run ended): the Connections tab reads its list again, in place, when it moves.
   */
  relationsEpoch: number;
  /** "Atualizar resumo do livro" (D47 A2): the container's summary asked again from its parts. */
  summaryRefresh?: RunActionState;
  /** "Atualizar notas com o texto novo" (D47, T241): the notes made again from an edited text. */
  notesUpdate?: NotesUpdateState;
  /** The route and plan that update would use, read when its button is first on screen (M3). */
  notesRoute?: NotesRoute;
  /** How many times the strip was read: a "processing" refusal waits for the next read (M2). */
  runsReads?: number;
}

export type SourceApi = {
  knowledge: Pick<DesktopApi["knowledge"], "getSourceDetail">;
  library: Pick<DesktopApi["library"], "sourceProgress" | "rows">;
  objects: Pick<DesktopApi["objects"], "locate" | "resolveMany">;
  budget: Pick<DesktopApi["budget"], "estimateImport">;
  ingestion: Pick<DesktopApi["ingestion"], "process">;
};

/**
 * The writing route as the import reads it (`lib/writer-route.ts`, `readWriterRoute`); it rejects
 * when the settings cannot be read.
 */
export type WriterRouteRead = () => Promise<{ ready: boolean; modelId: string | null }>;

export type Subscribe = <T extends AppEventType>(
  type: T,
  handler: AppEventHandler<T>
) => () => void;

export interface SourceControllerDeps {
  api: () => SourceApi;
  /** Where the bus's events arrive; the app's by default. */
  subscribe?: Subscribe;
  record: (input: ViewHistoryRecordInput) => void;
  now?: () => number;
  /** Quiet time after a pushed change before the panel is read again. */
  refreshDelayMs?: number;
  /** The writing route; without it no route is ready (the update only makes the text searchable). */
  writerRoute?: WriterRouteRead;
}

const initialSnapshot = (): SourceSnapshot => ({
  load: { status: "loading" },
  strip: { status: "loading" },
  paths: new Map(),
  parts: new Map(),
  cost: { status: "idle" },
  action: { status: "idle" },
  firstSource: false,
  readAt: 0,
  relationsEpoch: 0
});

/** Note places read at the same time. */
const locateConcurrency = 3;

export class SourceController {
  private snapshot = initialSnapshot();
  private readonly listeners = new Set<() => void>();
  private sourceId: string | null = null;
  private active = false;
  /** The newest full read; an older answer arriving later is dropped. */
  private token = 0;
  private progressToken = 0;
  private reading = false;
  private again = false;
  /** A `job.progress` arrived while a full read was in flight: the strip is read once more after it. */
  private progressAgain = false;
  private wasHidden = false;
  private recorded = false;
  private firstSourceAsked = false;
  /** An edit is open: `job.progress` reads the strip even when it is not live (the run guard). */
  private watching = false;
  /** A strip read on `job.progress` is in flight; one more is asked after it, never a pile. */
  private progressReading = false;
  private progressQueued = false;
  /** When "Atualizar notas" was asked: it stays pending until the strip shows that run (M3). */
  private notesRequestedAt: number | null = null;
  /** The update's run is on the strip and not finished: its end says how it went. */
  private notesWatching = false;
  /**
   * The run watched is the one this page's click asked for: only its failure reads "unfinished". A
   * run main named on "already" (a second panel's, say) is waited for, and its end says nothing.
   */
  private notesOwnRun = false;
  /** The update's button was on screen: its route is read again when it may have moved (N3). */
  private routeWanted = false;
  /** The newest route read; an older answer arriving later is dropped. */
  private routeToken = 0;
  private unsubscribers: Array<() => void> = [];
  private timer: ReturnType<typeof setTimeout> | null = null;
  private relationsTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly wanted = new Set<string>();
  private readonly queue: string[] = [];
  private locating = 0;
  /** Note ids whose place was read: a change of a note or of the tree reads it again, in place. */
  private stale = new Set<string>();

  constructor(private readonly deps: SourceControllerDeps) {}

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  readonly getSnapshot = (): SourceSnapshot => this.snapshot;

  /** Called whenever the source or its visibility changes. */
  show(sourceId: string, active: boolean): void {
    const changed = sourceId !== this.sourceId;
    this.sourceId = sourceId;
    if (!active) {
      this.active = false;
      this.wasHidden = true;
      this.stopListening();
      return;
    }
    const wasActive = this.active;
    this.active = true;
    this.listen();
    if (changed) this.reset();
    if (changed || this.snapshot.load.status !== "ready") {
      if (!wasActive || changed) void this.readAll(false);
      return;
    }
    if (this.wasHidden) {
      this.wasHidden = false;
      void this.readAll(true);
    }
    // Back from Ajustes › IA (or any other page): the route may have a writer now (N3).
    if (!wasActive && this.routeWanted) void this.readNotesRoute(true);
  }

  /** "Tentar de novo" on a failed read. */
  retry(): void {
    if (!this.active || this.sourceId === null) return;
    void this.readAll(false);
  }

  /** The strip's own retry: only its values are read again. */
  retryStrip(): void {
    if (!this.active || this.sourceId === null) return;
    this.update({ strip: { status: "loading" } });
    void this.readProgress();
  }

  /** Stops listening; `show` brings the panel back. */
  dispose(): void {
    this.active = false;
    this.wasHidden = true;
    this.stopListening();
  }

  /**
   * The notes whose places the panel draws. A place is read once and kept; a note that changed, or
   * a tree change, reads it again in place, so a row never flashes back to a skeleton.
   */
  want(noteIds: readonly string[]): void {
    this.wanted.clear();
    for (const id of noteIds) {
      this.wanted.add(id);
      if (!this.snapshot.paths.has(id) || this.stale.has(id)) this.enqueue(id);
    }
  }

  /**
   * Starts the work this source lacks: its notes, or the stage that failed. The strip shows the
   * run as soon as the queue admits it (`object.changed` and `job.progress` tell it so). A
   * container with parts (`parts`) asks for its parts' notes, the ones that still lack them: its
   * own text, which holds every part again, is not read as one source over them.
   */
  async run(request: "notes" | "retry", options: { parts?: boolean } = {}): Promise<void> {
    const sourceId = this.sourceId;
    const load = this.snapshot.load;
    if (sourceId === null || load.status !== "ready" || this.snapshot.action.status === "pending")
      return;
    this.update({ action: { status: "pending" } });
    try {
      const searchOnly =
        request === "retry" &&
        this.snapshot.strip.status === "ready" &&
        this.snapshot.strip.progress.steps.notes.state === "notApplicable";
      await this.deps.api().ingestion.process({
        plan: {
          ...defaultProcessingPlan(searchOnly ? "search_ready" : "full_knowledge"),
          targetSourceItemIds: [sourceId],
          scope:
            load.detail.documents.length > 0 && !(request === "notes" && options.parts)
              ? "source_only"
              : "children_only"
        },
        runKind: "missing_stages",
        trigger: "library_action"
      });
      if (this.sourceId !== sourceId) return;
      this.update({ action: { status: "idle" } });
      this.schedule();
    } catch {
      if (this.sourceId === sourceId) this.update({ action: { status: "failed" } });
    }
  }

  /**
   * "Atualizar resumo do livro" (D47 A2): the container alone, its summary written again from its
   * parts' current summaries (`parts/summary-refresh.ts`). The strip shows the run once it is queued.
   */
  async refreshSummary(): Promise<void> {
    const sourceId = this.sourceId;
    if (
      sourceId === null ||
      this.snapshot.load.status !== "ready" ||
      this.snapshot.summaryRefresh?.status === "pending"
    )
      return;
    this.update({ summaryRefresh: { status: "pending" } });
    try {
      await this.deps.api().ingestion.process(summaryRefreshRequest(sourceId));
      if (this.sourceId !== sourceId) return;
      this.update({ summaryRefresh: { status: "idle" } });
      this.schedule();
    } catch {
      if (this.sourceId === sourceId) this.update({ summaryRefresh: { status: "failed" } });
    }
  }

  /**
   * A read the page made itself after a save (T241): the panel shows it at once, and any read still
   * in flight, older than the save, is dropped when it lands.
   */
  accept(detail: SourceDetail): void {
    if (detail.id !== this.sourceId) return;
    this.token += 1;
    this.update({ load: { status: "ready", detail }, readAt: this.now() });
    void this.readParts(detail);
  }

  /**
   * While an edit is open the page follows the jobs even when its strip is not live (the run guard,
   * D47): a run that starts on this source shows on the next `job.progress`, with no timer.
   */
  watchRuns(on: boolean): void {
    this.watching = on;
  }

  /** A save was refused because a run started: the strip is read once, now. */
  probeRuns(): void {
    if (!this.active || this.sourceId === null) return;
    void this.readProgress();
  }

  /**
   * "Atualizar notas com o texto novo" (D47): the "Gerar notas" plan again on this source alone,
   * over its new text (`reingestion`, edited notes kept, the other generated notes archived only
   * when the new ones are current). Without a ready writing route nothing is asked: the button is
   * unavailable and says where the route is chosen.
   */
  async updateNotes(): Promise<void> {
    const sourceId = this.sourceId;
    // A click on the unavailable button checks the route again first (N3): the main process says
    // nothing when an AI profile or route changes, so a writer chosen meanwhile is seen here.
    if (this.snapshot.notesRoute?.status === "ready" && !this.snapshot.notesRoute.writer)
      await this.readNotesRoute(true);
    const route = this.snapshot.notesRoute;
    const update = this.snapshot.notesUpdate?.status;
    if (
      sourceId === null ||
      this.snapshot.load.status !== "ready" ||
      update === "pending" ||
      update === "already" ||
      route?.status !== "ready" ||
      !route.writer
    )
      return;
    // Pending from the click until the strip shows the run (M3): a second click meanwhile queues
    // nothing, and the button never reads as idle while the run is not on screen yet.
    this.notesRequestedAt = this.now();
    this.update({ notesUpdate: { status: "pending" } });
    try {
      const result = await this.deps.api().ingestion.process(updateNotesRequest(sourceId));
      if (this.sourceId !== sourceId) return;
      if (!result.queued.some((entry) => entry.sourceItemId === sourceId)) {
        // Nothing was queued for this source: there is no run to wait for.
        this.notesRequestedAt = null;
        this.update({ notesUpdate: { status: "failed" } });
        return;
      }
      void this.readProgress();
    } catch (error) {
      if (this.sourceId !== sourceId) return;
      if (errorMessageKey(error) === "sourceWorkspace.processing") {
        // A run of this source is already active: still pending, now with its own line, until the
        // strip shows that run (any queued or running one counts). It is not this click's run: its
        // failure is not said as this update's (minor 2).
        this.notesRequestedAt = null;
        this.update({ notesUpdate: { status: "already" } });
        void this.readProgress();
        return;
      }
      this.notesRequestedAt = null;
      this.update({ notesUpdate: { status: "failed" } });
    }
  }

  /**
   * The route "Atualizar notas" would use (M3): the writing route's readiness and model, and the
   * billing the import estimate names. Read when its button is first on screen, and again (`again`)
   * when the route may have moved (N3): the panel shown again, an AI setting or a local model
   * changed, "Tentar de novo". A route already known stays on screen while it is read again. A read
   * that fails says so ("error"), never "no writer".
   */
  async readNotesRoute(again = false): Promise<void> {
    const sourceId = this.sourceId;
    if (sourceId === null) return;
    this.routeWanted = true;
    const known = this.snapshot.notesRoute;
    if (!again && known !== undefined) return;
    const token = ++this.routeToken;
    if (known === undefined || known.status !== "ready")
      this.update({ notesRoute: { status: "loading" } });
    const writer = this.deps.writerRoute
      ? this.deps.writerRoute().catch(() => null)
      : Promise.resolve({ ready: false, modelId: null });
    const billing = this.deps
      .api()
      .budget.estimateImport({ chunkCount: 0 })
      .then((estimate) => estimate.billing)
      .catch(() => null);
    const [route, kind] = await Promise.all([writer, billing]);
    if (this.sourceId !== sourceId || token !== this.routeToken) return;
    this.update({
      notesRoute: route
        ? { status: "ready", writer: route.ready, billing: kind, model: route.modelId }
        : { status: "error" }
    });
  }

  // -------------------------------------------------------------------------

  private now(): number {
    return (this.deps.now ?? Date.now)();
  }

  private reset(): void {
    this.token += 1;
    this.progressToken += 1;
    this.reading = false;
    this.again = false;
    this.progressAgain = false;
    this.recorded = false;
    this.firstSourceAsked = false;
    this.notesRequestedAt = null;
    this.notesWatching = false;
    this.notesOwnRun = false;
    this.routeWanted = false;
    this.routeToken += 1;
    this.wanted.clear();
    this.queue.length = 0;
    this.stale = new Set();
    this.clearTimer();
    this.snapshot = initialSnapshot();
    this.emit();
  }

  /** The source and its strip, together: one coalesced read; a second request waits for the first. */
  private async readAll(silent: boolean): Promise<void> {
    const sourceId = this.sourceId;
    if (sourceId === null) return;
    if (this.reading) {
      this.again = true;
      return;
    }
    this.reading = true;
    const token = ++this.token;
    if (!silent) this.update({ load: { status: "loading" }, strip: { status: "loading" } });
    const api = this.deps.api();
    const detail = api.knowledge
      .getSourceDetail(sourceId)
      .then((value) => ({ ok: true as const, value }))
      .catch(() => ({ ok: false as const }));
    const strip = this.readStrip(sourceId);
    const [detailRead] = await Promise.all([detail, strip]);
    this.reading = false;
    if (token !== this.token || this.sourceId !== sourceId) return;
    if (!detailRead.ok) {
      // A failed refresh keeps the panel that is shown.
      if (!silent || this.snapshot.load.status !== "ready")
        this.update({ load: { status: "error" } });
    } else if (detailRead.value === null) {
      this.update({ load: { status: "missing" } });
    } else {
      this.update({ load: { status: "ready", detail: detailRead.value }, readAt: this.now() });
      this.recordOpen(detailRead.value);
      void this.readParts(detailRead.value);
    }
    this.afterRead();
    this.requeueStale();
    if (this.again) {
      this.again = false;
      this.progressAgain = false;
      void this.readAll(true);
    } else if (this.progressAgain) {
      this.progressAgain = false;
      if (this.isLive()) void this.readProgress();
    }
  }

  /** Whether the strip shows a run that is not finished (running, paused or waiting for the person). */
  private isLive(): boolean {
    const strip = this.snapshot.strip;
    if (strip.status !== "ready") return false;
    const kind = stripModel(strip.progress, this.now()).kind;
    return kind === "running" || kind === "paused" || kind === "needsYou";
  }

  private bumpRelations(): void {
    this.update({ relationsEpoch: this.snapshot.relationsEpoch + 1 });
  }

  /** The Connections list reads again once per burst of relation changes. */
  private scheduleRelations(): void {
    if (!this.active || this.relationsTimer !== null) return;
    this.relationsTimer = setTimeout(() => {
      this.relationsTimer = null;
      this.bumpRelations();
    }, this.deps.refreshDelayMs ?? 300);
  }

  private async readStrip(sourceId: string): Promise<void> {
    const token = ++this.progressToken;
    try {
      const progress = await this.deps.api().library.sourceProgress({ sourceId });
      if (token !== this.progressToken || this.sourceId !== sourceId) return;
      // `null`: the source is not there; the detail read says so, the strip has nothing to show.
      if (progress === null) return;
      const wasLive = this.isLive();
      this.update({
        strip: { status: "ready", progress },
        readAt: this.now(),
        runsReads: (this.snapshot.runsReads ?? 0) + 1
      });
      if (this.notesRequestedAt !== null && runShown(progress, this.notesRequestedAt)) {
        this.notesRequestedAt = null;
        this.notesWatching = runUnfinished(progress);
        this.notesOwnRun = true;
        this.update({ notesUpdate: this.notesWatching ? { status: "idle" } : outcome(progress) });
      } else if (this.notesWatching && !runUnfinished(progress)) {
        this.notesWatching = false;
        this.update({ notesUpdate: this.notesOwnRun ? outcome(progress) : { status: "idle" } });
        this.notesOwnRun = false;
      } else if (
        this.snapshot.notesUpdate?.status === "unfinished" &&
        progress.run?.status === "succeeded"
      ) {
        // A later run of this source made the notes (minor 1): the previous text is no longer the
        // one in use, so "unfinished" is no longer true.
        this.update({ notesUpdate: { status: "idle" } });
      } else if (this.snapshot.notesUpdate?.status === "already") {
        if (runUnfinished(progress)) {
          // The strip shows the run main named: the button is no longer pending; its end is
          // waited for, and says nothing of this page's click.
          this.notesWatching = true;
          this.notesOwnRun = false;
          this.update({ notesUpdate: { status: "idle" } });
        } else {
          // The run main named has ended meanwhile (N5): nothing is left to wait for.
          this.notesRequestedAt = null;
          this.update({ notesUpdate: { status: "idle" } });
        }
      }
      // A run that ended may have promoted source relations, which publish no event of their own.
      if (wasLive && !this.isLive()) this.bumpRelations();
    } catch {
      if (token !== this.progressToken || this.sourceId !== sourceId) return;
      if (this.snapshot.strip.status !== "ready") this.update({ strip: { status: "error" } });
    }
  }

  /** The strip alone, on `job.progress`: the source's own reading did not change. */
  private async readProgress(): Promise<void> {
    const sourceId = this.sourceId;
    if (sourceId === null) return;
    await this.readStrip(sourceId);
    this.afterRead();
  }

  /**
   * The strip on `job.progress` while an edit is open and the strip is not live: one read at a
   * time, and at most one more after it however many events arrive meanwhile.
   */
  private async followRuns(): Promise<void> {
    if (this.progressReading) {
      this.progressQueued = true;
      return;
    }
    this.progressReading = true;
    try {
      await this.readProgress();
    } finally {
      this.progressReading = false;
    }
    if (this.progressQueued) {
      this.progressQueued = false;
      if (this.watching && this.active) void this.followRuns();
    }
  }

  /** What a fresh read makes worth asking: the money line and the first-source hint, once each. */
  private afterRead(): void {
    const strip = this.snapshot.strip;
    if (strip.status !== "ready") return;
    const model = stripModel(strip.progress, this.now());
    if (model.kind !== "running") return;
    if (this.snapshot.cost.status === "idle" && model.indexed > 0)
      void this.readCost(model.indexed);
    if (!this.firstSourceAsked) {
      this.firstSourceAsked = true;
      void this.readFirstSource();
    }
  }

  private async readCost(chunkCount: number): Promise<void> {
    const sourceId = this.sourceId;
    try {
      const estimate = await this.deps.api().budget.estimateImport({ chunkCount });
      if (this.sourceId === sourceId) this.update({ cost: { status: "ready", estimate } });
    } catch {
      if (this.sourceId === sourceId) this.update({ cost: { status: "error" } });
    }
  }

  private async readFirstSource(): Promise<void> {
    const sourceId = this.sourceId;
    try {
      const rows = await this.deps.api().library.rows({ limit: 1 });
      if (this.sourceId === sourceId && rows.total === 1) this.update({ firstSource: true });
    } catch {
      // The hint is a courtesy: without the answer it keeps the ordinary words.
    }
  }

  /** A pushed change reads the panel again after a short quiet period, once per burst. */
  private schedule(): void {
    if (!this.active || this.timer !== null) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.readAll(true);
    }, this.deps.refreshDelayMs ?? 300);
  }

  private listen(): void {
    if (this.unsubscribers.length > 0) return;
    const on: Subscribe = this.deps.subscribe ?? subscribe;
    this.unsubscribers = [
      on("object.changed", (event) => {
        const id = this.sourceId;
        if (!this.active || id === null) return;
        const targets: ObjectTarget[] = [{ kind: "source", id }];
        const own = noticeForTargets(event, targets);
        const notes = this.ownNotes(noticeForKinds(event, ["note"]));
        const topics = noticeForKinds(event, ["topic"]);
        if (notes) {
          if (notes.overflow)
            for (const noteId of this.snapshot.paths.keys()) this.stale.add(noteId);
          for (const ref of notes.refs) this.stale.add(ref.id);
        }
        if (topics) for (const noteId of this.snapshot.paths.keys()) this.stale.add(noteId);
        if (own || notes) this.schedule();
        else if (topics) this.requeueStale();
      }),
      on("relation.created", (event) => {
        if (!this.active) return;
        if (this.isLive() || this.ownsAny(event.noteIds)) this.scheduleRelations();
      }),
      // An AI setting or a local model changed: the update's route is read again (N3).
      on("settings.changed", (event) => {
        if (this.active && this.routeWanted && event.stores.includes("ai"))
          void this.readNotesRoute(true);
      }),
      on("model.download", (event) => {
        if (
          this.active &&
          this.routeWanted &&
          (event.status === "ready" || event.status === "failed")
        )
          void this.readNotesRoute(true);
      }),
      on("tree.changed", () => {
        if (!this.active) return;
        for (const noteId of this.snapshot.paths.keys()) this.stale.add(noteId);
        this.requeueStale();
      }),
      on("job.progress", () => {
        // Only a strip that is live follows the jobs; a finished one is read again by `object.changed`.
        if (!this.active) return;
        if (this.reading) {
          // The full read in flight may carry an older strip: read the strip once more after it.
          this.progressAgain = true;
          return;
        }
        if (this.isLive()) void this.readProgress();
        else if (this.watching) void this.followRuns();
      })
    ];
  }

  /**
   * The part of a note change that concerns this source: its own notes, and the notes created while
   * its strip is live (they arrive here). A note of another source asks nothing: a read of the
   * source carries every passage of its text.
   */
  private ownNotes(notice: ObjectChangeNotice | null): ObjectChangeNotice | null {
    if (!notice) return null;
    if (notice.overflow) return notice;
    const live = this.isLive() || this.snapshot.strip.status === "loading";
    const own = this.ownNoteIds();
    const refs = notice.refs.filter((ref) => own.has(ref.id) || (live && ref.change === "created"));
    return refs.length > 0 ? { refs, overflow: false } : null;
  }

  private ownNoteIds(): ReadonlySet<string> {
    const load = this.snapshot.load;
    return new Set(load.status === "ready" ? load.detail.atomicNotes.map((note) => note.id) : []);
  }

  private ownsAny(noteIds: readonly string[]): boolean {
    const own = this.ownNoteIds();
    return noteIds.some((id) => own.has(id));
  }

  private stopListening(): void {
    for (const stop of this.unsubscribers) stop();
    this.unsubscribers = [];
    this.clearTimer();
  }

  private clearTimer(): void {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    if (this.relationsTimer !== null) {
      clearTimeout(this.relationsTimer);
      this.relationsTimer = null;
    }
  }

  /** The places on screen that a change made stale are read again, in place. */
  private requeueStale(): void {
    for (const id of this.wanted) if (this.stale.has(id)) this.enqueue(id);
  }

  private enqueue(noteId: string): void {
    if (this.queue.includes(noteId)) return;
    this.queue.push(noteId);
    this.pump();
  }

  private pump(): void {
    while (this.locating < locateConcurrency && this.queue.length > 0) {
      const noteId = this.queue.shift() as string;
      if (!this.wanted.has(noteId)) continue;
      this.locating += 1;
      void this.locate(noteId).finally(() => {
        this.locating -= 1;
        this.pump();
      });
    }
  }

  private async locate(noteId: string): Promise<void> {
    const sourceId = this.sourceId;
    const known = this.snapshot.paths.has(noteId);
    this.stale.delete(noteId);
    if (!known) this.setPath(noteId, { status: "loading" });
    try {
      const located = await this.deps.api().objects.locate({ address: `memora://note/${noteId}` });
      if (this.sourceId !== sourceId) return;
      if (!located || isUnsorted(located)) {
        this.setPath(noteId, { status: "unplaced" });
        return;
      }
      this.setPath(noteId, {
        status: "placed",
        crumbs: ribbonSegments(located).map((crumb) => ({ id: crumb.id, title: crumb.title }))
      });
    } catch {
      // A failed re-read keeps the place that is shown.
      if (this.sourceId === sourceId && !known) this.setPath(noteId, { status: "error" });
    }
  }

  private setPath(noteId: string, path: NotePath): void {
    const paths = new Map(this.snapshot.paths);
    paths.set(noteId, path);
    this.update({ paths });
  }

  /**
   * The titles of the parts the notes rest on, read once each (a part's title is the section of
   * its notes). A failed read leaves the rows without a section: never a guess.
   */
  private async readParts(detail: SourceDetail): Promise<void> {
    const sourceId = this.sourceId;
    const known = this.snapshot.parts;
    const missing = noteParts(detail).filter((id) => !known.has(id));
    if (missing.length === 0) return;
    try {
      const found = new Map(known);
      for (let from = 0; from < missing.length; from += objectResolveManyMax) {
        const addresses = missing
          .slice(from, from + objectResolveManyMax)
          .map((id) => `memora://source/${id}`);
        const result = await this.deps.api().objects.resolveMany({ addresses });
        for (const [address, item] of Object.entries(result.items)) {
          const id = address.slice("memora://source/".length);
          if (item.title.trim() !== "") found.set(id, item.title);
        }
      }
      if (this.sourceId === sourceId) this.update({ parts: found });
    } catch {
      // The sections are a courtesy: the rows keep their titles and places without them.
    }
  }

  /** One recorded open per showing of the panel (Recentes). */
  private recordOpen(detail: SourceDetail): void {
    if (this.recorded || !this.active) return;
    this.recorded = true;
    // A part is listed with its work, the source the tree marks ("<work> › <part>").
    this.deps.record({ kind: "source", id: detail.id, title: sourceListName(detail) });
  }

  private update(patch: Partial<SourceSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...patch };
    this.emit();
  }

  private emit(): void {
    for (const listener of this.listeners) listener();
  }
}

/** How the update's run ended: failed or cancelled leaves the previous text in use (MNOTES). */
function outcome(progress: NonNullable<LibrarySourceProgress>): NotesUpdateState {
  const status = progress.run?.status;
  return status === "failed" || status === "canceled"
    ? { status: "unfinished" }
    : { status: "idle" };
}

/** A run of the source is queued or running (paused or waiting for the person included). */
function runUnfinished(progress: NonNullable<LibrarySourceProgress>): boolean {
  const run = progress.run;
  return run !== null && (run.status === "pending" || run.status === "running");
}

/**
 * The strip shows the run asked at `since` (M3): one queued or running, or one that started or
 * ended after it (a run short enough to end between two reads).
 */
function runShown(progress: NonNullable<LibrarySourceProgress>, since: number): boolean {
  const run = progress.run;
  if (!run) return false;
  if (run.status === "pending" || run.status === "running") return true;
  const at = Date.parse(run.startedAt ?? run.completedAt ?? "");
  return Number.isFinite(at) && at >= since - 1000;
}
