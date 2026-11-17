import type { DesktopApi } from "../../../../shared/ipc";
import type { DeletePlan, PartsRead } from "./source-panel-model";

/**
 * Deleting a source from its panel, outside React so every rule is tested without a renderer.
 *
 * One confirmation names the source and what goes with it (the plan, from the page already read,
 * and the parts inside it, counted when the confirmation opens). Confirming calls
 * `knowledge.deleteSource` once; nothing can be pressed twice while it runs. When it worked the
 * panel closes (`onDeleted`), and the Library follows the bus. When it worked but some files or
 * graph copies could not be removed, the person is told once, in place, and closes the panel from
 * there. When it threw, the confirmation stays open with the sentence that says so, and the person
 * can try again or cancel. No `window.confirm`, no `window.alert`.
 */

export type DeletePhase = "closed" | "confirm" | "deleting" | "failed" | "warned";

export interface DeleteSnapshot {
  phase: DeletePhase;
  /** The plan the confirmation shows; null while it is closed. */
  plan: DeletePlan | null;
  parts: PartsRead;
}

export type DeleteApi = {
  knowledge: Pick<DesktopApi["knowledge"], "deleteSource">;
  objects: Pick<DesktopApi["objects"], "locate">;
};

export interface SourceDeletionDeps {
  api: () => DeleteApi;
  /** The source is gone: the panel closes. */
  onDeleted: () => void;
}

const closedSnapshot = (): DeleteSnapshot => ({
  phase: "closed",
  plan: null,
  parts: { status: "loading" }
});

export class SourceDeletion {
  private snapshot = closedSnapshot();
  private readonly listeners = new Set<() => void>();
  private sourceId: string | null = null;
  /** The newest opening; a parts answer that belongs to an older one is dropped. */
  private token = 0;

  constructor(private deps: SourceDeletionDeps) {}

  /** Where "the source is gone" goes now: the host's close changes with its render, the panel is one. */
  bind(onDeleted: () => void): void {
    this.deps = { ...this.deps, onDeleted };
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  readonly getSnapshot = (): DeleteSnapshot => this.snapshot;

  /** True from the press on "Excluir fonte" until the call returns: the item waits meanwhile. */
  get deleting(): boolean {
    return this.snapshot.phase === "deleting";
  }

  /** Opens the confirmation for a source, with the plan its page gives. */
  open(sourceId: string, plan: DeletePlan): void {
    if (this.snapshot.phase !== "closed") return;
    this.sourceId = sourceId;
    const token = ++this.token;
    this.set({ phase: "confirm", plan, parts: { status: "loading" } });
    void this.countParts(sourceId, token);
  }

  /** Cancel, Esc or the scrim: nothing was called, nothing changes. */
  cancel(): void {
    if (this.snapshot.phase !== "confirm" && this.snapshot.phase !== "failed") return;
    this.close();
  }

  /** The destructive button: one call; a second press while it runs is ignored. */
  async proceed(): Promise<void> {
    const { phase } = this.snapshot;
    if ((phase !== "confirm" && phase !== "failed") || this.sourceId === null) return;
    this.set({ ...this.snapshot, phase: "deleting" });
    try {
      const result = await this.deps.api().knowledge.deleteSource(this.sourceId);
      if (result.failedFiles > 0 || result.graphCleanupFailed) {
        this.set({ ...this.snapshot, phase: "warned" });
        return;
      }
      this.close();
      this.deps.onDeleted();
    } catch {
      this.set({ ...this.snapshot, phase: "failed" });
    }
  }

  /** "Fechar" on the warning: the source is gone, so the panel closes. */
  acknowledge(): void {
    if (this.snapshot.phase !== "warned") return;
    this.close();
    this.deps.onDeleted();
  }

  private close(): void {
    this.token += 1;
    this.sourceId = null;
    this.set(closedSnapshot());
  }

  private async countParts(sourceId: string, token: number): Promise<void> {
    let parts: PartsRead;
    try {
      const located = await this.deps
        .api()
        .objects.locate({ address: `memora://source/${sourceId}` });
      parts = located
        ? { status: "ready", children: located.counts.children }
        : { status: "error" };
    } catch {
      parts = { status: "error" };
    }
    if (token === this.token && this.snapshot.phase !== "closed")
      this.set({ ...this.snapshot, parts });
  }

  private set(next: DeleteSnapshot): void {
    this.snapshot = next;
    for (const listener of this.listeners) listener();
  }
}
