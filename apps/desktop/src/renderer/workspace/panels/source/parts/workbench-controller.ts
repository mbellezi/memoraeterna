import type { AppEventHandler, AppEventType } from "../../../../../shared/app-events";
import type { DesktopApi, SourceDetail } from "../../../../../shared/ipc";
import type { LibraryPart } from "../../../../../shared/ipc-library";
import { subscribe as appSubscribe } from "../../../../lib/app-events";
import { isContainerKind, type ContainerType } from "../../import/composer/part-rules";
import { readParts } from "../../import/composer/part-context";
import { readContainerPlan, type ContainerPlan } from "./plan-source";

/**
 * The workbench's reads (D47, T240), outside React: a container's parts through T247's
 * `library.parts`, 100 at a time until all are read (T239's `readParts`, capped at 1,000), and, on a
 * part's page, the container itself. It reads when shown, again when the page's own read moves
 * (`refresh`) or the bus says a source changed, and never while hidden. A failed re-read keeps
 * what is shown; reads are coalesced (one in flight, one waiting).
 */

export interface WorkbenchContainer {
  id: string;
  title: string;
  type: ContainerType;
  language: string;
  updatedAt: string;
  descriptor: Record<string, unknown>;
  plan: ContainerPlan | null;
  /** The container has its own text (a whole book imported): its summary can be rolled up (A2). */
  hasText: boolean;
}

export type WorkbenchRead =
  | { status: "loading" }
  | { status: "error" }
  /** The page is no container and no part of one: nothing to draw. */
  | { status: "none" }
  | {
      status: "ready";
      container: WorkbenchContainer;
      parts: LibraryPart[];
      truncated: boolean;
    };

export type WorkbenchApi = {
  knowledge: Pick<DesktopApi["knowledge"], "getSourceDetail">;
  library: Pick<DesktopApi["library"], "parts">;
};

export type Subscribe = <T extends AppEventType>(
  type: T,
  handler: AppEventHandler<T>
) => () => void;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** The container a detail is, or null when it holds no parts by its type. */
export function containerOf(detail: SourceDetail): WorkbenchContainer | null {
  if (!isContainerKind(detail.type)) return null;
  const descriptor = isRecord(detail.metadata.descriptor) ? detail.metadata.descriptor : {};
  return {
    id: detail.id,
    title: detail.title,
    type: detail.type,
    language: detail.language || "und",
    updatedAt: detail.updatedAt,
    descriptor,
    plan: readContainerPlan(detail.id, descriptor),
    hasText: detail.documents.length > 0
  };
}

/** What the page is to the workbench: a container, a part of one, or neither. */
export type WorkbenchSubject =
  | { kind: "container"; detail: SourceDetail }
  | { kind: "part"; parentId: string; partId: string }
  | { kind: "none" };

export function subjectOf(detail: SourceDetail): WorkbenchSubject {
  if (isContainerKind(detail.type)) return { kind: "container", detail };
  if (
    detail.parentSourceItemId &&
    (detail.type === "BookChapter" ||
      detail.type === "DocumentSection" ||
      detail.type === "StandaloneArticle")
  )
    return { kind: "part", parentId: detail.parentSourceItemId, partId: detail.id };
  return { kind: "none" };
}

/** Quiet time after a pushed change before the parts are read again. */
const refreshDelayMs = 250;
/**
 * The longest a pushed change waits for its read, however many follow it (the navigator's
 * `object.changed` debounce has the same ceiling): a fast import never postpones the open book's.
 */
const refreshMaxWaitMs = 2000;

export class WorkbenchController {
  private read: WorkbenchRead = { status: "loading" };
  private readonly listeners = new Set<() => void>();
  private subject: WorkbenchSubject = { kind: "none" };
  private active = false;
  private reading = false;
  private again = false;
  private token = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  /** When the first change of the current quiet window came (for `refreshMaxWaitMs`). */
  private waitingSince: number | null = null;
  private unsubscribe: (() => void) | null = null;

  constructor(
    private readonly deps: {
      api: () => WorkbenchApi;
      subscribe?: Subscribe;
    }
  ) {}

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  readonly getSnapshot = (): WorkbenchRead => this.read;

  /** The page's subject (its own read) and whether the panel is shown. */
  show(subject: WorkbenchSubject, active: boolean): void {
    const key = (value: WorkbenchSubject) =>
      value.kind === "container" ? value.detail.id : value.kind === "part" ? value.parentId : "";
    const changed = key(subject) !== key(this.subject);
    const detailMoved =
      subject.kind === "container" &&
      this.subject.kind === "container" &&
      subject.detail !== this.subject.detail;
    this.subject = subject;
    if (subject.kind === "none") {
      this.stop();
      this.set({ status: "none" });
      return;
    }
    if (!active) {
      this.active = false;
      this.stop();
      return;
    }
    const wasActive = this.active;
    this.active = true;
    this.listen();
    if (changed) {
      this.token += 1;
      this.set({ status: "loading" });
    }
    if (changed || !wasActive) void this.load();
    // The container's own read moved (it changed): one read, the same one the bus's event asks for.
    else if (detailMoved) this.schedule();
  }

  /** "Tentar de novo", and the list after "Salvar ordem". */
  retry(): void {
    if (!this.active || this.subject.kind === "none") return;
    if (this.read.status === "error") this.set({ status: "loading" });
    void this.load();
  }

  dispose(): void {
    this.active = false;
    this.stop();
  }

  private set(read: WorkbenchRead): void {
    this.read = read;
    for (const listener of this.listeners) listener();
  }

  private listen(): void {
    if (this.unsubscribe) return;
    const subscribe = this.deps.subscribe ?? appSubscribe;
    this.unsubscribe = subscribe("object.changed", (event) => {
      if ("overflow" in event) {
        if (event.kinds.includes("source")) this.schedule();
        return;
      }
      // A change to the container or one of its parts, or a source created anywhere (it may be a new
      // part: the event does not say whose): the one debounced parts read, never a read per id. A
      // burst of creations elsewhere costs one cheap read of this container per quiet window.
      const sources = event.refs.filter((ref) => ref.kind === "source");
      if (sources.some((ref) => ref.change === "created" || this.concerns(ref.id))) this.schedule();
    });
  }

  private containerId(): string | null {
    return this.subject.kind === "container"
      ? this.subject.detail.id
      : this.subject.kind === "part"
        ? this.subject.parentId
        : null;
  }

  /** A change the list follows: the container or one of its parts. */
  private concerns(id: string): boolean {
    const read = this.read;
    if (id === this.containerId()) return true;
    return read.status === "ready" && read.parts.some((part) => part.id === id);
  }

  private schedule(): void {
    if (!this.active) return;
    const now = Date.now();
    this.waitingSince ??= now;
    if (this.timer) clearTimeout(this.timer);
    const left = this.waitingSince + refreshMaxWaitMs - now;
    this.timer = setTimeout(
      () => {
        this.timer = null;
        this.waitingSince = null;
        void this.load();
      },
      Math.max(0, Math.min(refreshDelayMs, left))
    );
  }

  private stop(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.waitingSince = null;
    this.unsubscribe?.();
    this.unsubscribe = null;
  }

  private async load(): Promise<void> {
    if (this.reading) {
      this.again = true;
      return;
    }
    const subject = this.subject;
    if (subject.kind === "none") return;
    this.reading = true;
    const token = this.token;
    try {
      const api = this.deps.api();
      let container: WorkbenchContainer | null;
      if (subject.kind === "container") container = containerOf(subject.detail);
      else {
        const parent = await api.knowledge.getSourceDetail(subject.parentId);
        container = parent ? containerOf(parent) : null;
      }
      if (token !== this.token) return;
      if (!container) {
        this.set({ status: "none" });
        return;
      }
      const { parts, truncated } = await readParts(api, container.id);
      if (token !== this.token) return;
      this.set({ status: "ready", container, parts, truncated });
    } catch {
      // A failed re-read keeps the list on screen; a first read says so.
      if (token === this.token && this.read.status !== "ready") this.set({ status: "error" });
    } finally {
      this.reading = false;
      if (this.again) {
        this.again = false;
        if (this.active) void this.load();
      }
    }
  }
}
