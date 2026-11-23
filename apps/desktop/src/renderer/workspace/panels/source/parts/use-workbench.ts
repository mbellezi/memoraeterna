import {
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore
} from "react";
import { ContentsPlanSchema, SourceDescriptorSchema, type ContentsPlanEntry } from "@app/domain";
import type { Translator } from "@app/i18n";

import type { SourceDetail } from "../../../../../shared/ipc";
import { continueDrafts } from "../../../add/continue-rows";
import { AddFlowContext } from "../../../add/use-add-flow";
import { formatView } from "../../../route";
import { draftsVersion, partDrafts } from "../../import/composer/draft-store";
import {
  numberFieldOf,
  partKindOf,
  partUnitOf,
  type PartUnit
} from "../../import/composer/part-rules";
import { rememberContainer } from "../../import/composer/recents";
import { workbenchStatus } from "../../import/composer/workbench-status";
import {
  orderOutcomeText,
  orderStopOf,
  partTarget,
  saveSequence,
  workbenchCounts,
  workbenchRows,
  type ContainerDraft,
  type OrderEdit,
  type OrderStop,
  type PartTarget,
  type WorkbenchCounts,
  type WorkbenchRow
} from "./parts-model";
import {
  containerOf,
  subjectOf,
  WorkbenchController,
  type WorkbenchApi,
  type WorkbenchContainer,
  type WorkbenchRead,
  type WorkbenchSubject
} from "./workbench-controller";
import { savePlan, type PlanSaveApi, type PlanSaveOutcome } from "./planner/plan-save";

/**
 * The workbench of one Source panel (T240): its reads, the list the model derives from them, the
 * page's one target and its actions. A container's page and its parts' pages use the same hook, so
 * N¹ and the margin's book card name one target (D47 "Keys").
 */

export interface Workbench {
  subject: WorkbenchSubject;
  read: WorkbenchRead;
  container: WorkbenchContainer | null;
  unit: PartUnit | null;
  rows: WorkbenchRow[];
  target: PartTarget | null;
  counts: WorkbenchCounts | null;
  /**
   * Opens (or focuses) the container's part composer on the target, or on one plan row (`slot`, its
   * index: a planned row's "Escrever").
   */
  write: (slot?: number) => void;
  /**
   * The order editor, the planner or the paste of many parts is on screen: N¹ is off meanwhile (its
   * fields and buttons are the page's).
   */
  ordering: boolean;
  /** What holds the parts tab instead of the list: the planner (D47 A1) or the paste of many parts (A3). */
  panel: WorkbenchPanel;
  openPanel: (panel: Exclude<WorkbenchPanel, null>) => void;
  closePanel: () => void;
  /** What the planner opened on: the container's stamp and its stored plan (C1); null when closed. */
  planBase: PlanBase | null;
  /** "Guardar plano": the plan into the container's descriptor, guarded by the read the planner opened on. */
  /** `accepted`: the losses of an older form the person accepted (`lossKey`). */
  savePlan: (entries: ContentsPlanEntry[], accepted?: string) => Promise<PlanSaveOutcome>;
  /** "Recarregar" after a refused plan: the container read again, the planner's base replaced. */
  reloadContainer: () => Promise<PlanReload>;
  retry: () => void;
  saveOrder: (changes: readonly OrderEdit[]) => Promise<OrderResult>;
  /**
   * The order editor says it is on screen (the returned function says it left). A save that ends
   * with no editor on screen (the tab or the page was left meanwhile) is announced on the
   * workspace's status line, so no refusal goes unreported.
   */
  attachOrderEditor: () => () => void;
}

export type WorkbenchPanel = "plan" | "bulk" | null;

export interface PlanBase {
  updatedAt: string;
  plan: readonly ContentsPlanEntry[] | null;
}

export interface PlanReload {
  ok: boolean;
  /** The stored plan read now is not the one the planner opened on. */
  planChanged: boolean;
}

export interface OrderResult {
  saved: OrderEdit[];
  stopped: { edit: OrderEdit; reason: OrderStop } | null;
}

type OrderApi = {
  knowledge: Pick<Window["app"]["knowledge"], "getSourceDetail">;
  ingestion: Pick<Window["app"]["ingestion"], "editSource">;
};

/**
 * "Salvar ordem" (D47): one `editSource` per changed row, in the list's order, with that row's own
 * `updatedAt` from `library.parts` and its descriptor as stored with the new number (the number
 * field only, no text). The first refused row stops the batch: the rows before it are saved, it and
 * the rows after it are not, and the caller says which.
 */
export async function saveOrderEdits(
  api: OrderApi,
  unit: PartUnit,
  changes: readonly OrderEdit[]
): Promise<OrderResult> {
  const field = unit === "sections" ? "sectionNumber" : "chapterNumber";
  const saved: OrderEdit[] = [];
  for (const edit of changes) {
    try {
      const detail = await api.knowledge.getSourceDetail(edit.id);
      const stored = detail?.metadata.descriptor;
      const descriptor = SourceDescriptorSchema.safeParse({
        ...(stored && typeof stored === "object" ? stored : {}),
        [field]: edit.after
      });
      if (!detail || !descriptor.success) return { saved, stopped: { edit, reason: "failed" } };
      await api.ingestion.editSource({
        sourceItemId: edit.id,
        // `library.parts` writes microseconds ("…06.123456Z"); the edit compares to the
        // millisecond as `toISOString` writes it.
        expectedUpdatedAt: new Date(edit.updatedAt).toISOString(),
        descriptor: descriptor.data
      });
      saved.push(edit);
    } catch (error) {
      return { saved, stopped: { edit, reason: orderStopOf(error) } };
    }
  }
  return { saved, stopped: null };
}

/** The composer's draft for a container, as the page names it. */
function containerDraft(containerId: string): ContainerDraft | null {
  return continueDrafts(partDrafts()).get(containerId) ?? null;
}

export function deriveWorkbench(
  read: WorkbenchRead,
  draft: ContainerDraft | null
): Pick<Workbench, "container" | "unit" | "rows" | "target" | "counts"> {
  if (read.status !== "ready")
    return { container: null, unit: null, rows: [], target: null, counts: null };
  const { container, parts, truncated } = read;
  const plan = container.plan?.entries ?? null;
  const target = partTarget({ type: container.type, parts, plan, draft, truncated });
  const rows = workbenchRows({ type: container.type, parts, plan, target });
  return {
    container,
    unit: partUnitOf(container.type),
    rows,
    target,
    counts: workbenchCounts(rows, plan !== null, truncated)
  };
}

export function useWorkbench(input: {
  t: Translator;
  detail: SourceDetail;
  active: boolean;
  onOpen: (address: string) => void;
  api?: () => WorkbenchApi & OrderApi & PlanSaveApi;
}): Workbench {
  // The api is chosen once, when the page mounts (a test passes its own; the app reads `window.app`).
  const [api] = useState(() => input.api ?? (() => window.app));
  const [controller] = useState(() => new WorkbenchController({ api }));
  const subject = useMemo(() => subjectOf(input.detail), [input.detail]);
  useEffect(() => controller.show(subject, input.active), [controller, subject, input.active]);
  useEffect(() => () => controller.dispose(), [controller]);
  const read = useSyncExternalStore(
    controller.subscribe,
    controller.getSnapshot,
    controller.getSnapshot
  );
  // The drafts are window storage written by the composer: read again whenever they were written.
  const drafts = draftsVersion();
  const containerId = read.status === "ready" ? read.container.id : null;
  const draft = useMemo(
    () => (containerId ? containerDraft(containerId) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [containerId, drafts, read]
  );
  // A plan just saved shows at once, over the read it was saved on; the container read again (a new
  // `updatedAt`) replaces it.
  const [savedPlan, setSavedPlan] = useState<{
    over: string;
    /** The stamp the save left (read after it), when known. */
    after: string | null;
    entries: ContentsPlanEntry[];
  } | null>(null);
  const shownRead = useMemo((): WorkbenchRead => {
    if (!savedPlan || read.status !== "ready") return read;
    if (new Date(read.container.updatedAt).getTime() !== new Date(savedPlan.over).getTime())
      return read;
    return {
      ...read,
      container: { ...read.container, plan: { entries: savedPlan.entries, local: false } }
    };
  }, [read, savedPlan]);
  const derived = useMemo(() => deriveWorkbench(shownRead, draft), [shownRead, draft]);
  // A container's page knows its container from its own read: the margin draws while the parts load.
  const own = useMemo(
    () => (subject.kind === "container" ? containerOf(subject.detail) : null),
    [subject]
  );

  // A container's page that opens is remembered as recent (spec 3.13), with the part that comes next.
  const remembered = useRef<string | null>(null);
  const { container, target } = derived;
  useEffect(() => {
    if (!input.active || subject.kind !== "container" || !container || !target) return;
    if (remembered.current === container.id) return;
    remembered.current = container.id;
    rememberContainer({
      id: container.id,
      title: container.title,
      type: container.type,
      ...(target.number || target.title
        ? {
            next: {
              ...(target.number ? { number: target.number } : {}),
              ...(target.title ? { title: target.title.slice(0, 1000) } : {})
            }
          }
        : {})
    });
  }, [input.active, subject.kind, container, target]);

  const addFlow = useContext(AddFlowContext);
  const { onOpen } = input;
  const write = useCallback(
    (slot?: number) => {
      if (!containerId) return;
      // A key press or a click passes its event: only a number names a slot.
      const planSlot = typeof slot === "number" ? slot : undefined;
      if (addFlow) addFlow.openPart(containerId, planSlot);
      else
        onOpen(
          formatView({
            view: "import",
            parentId: containerId,
            ...(planSlot === undefined ? {} : { slot: planSlot })
          })
        );
    },
    [addFlow, containerId, onOpen]
  );

  const unit = derived.unit;
  const rows = derived.rows;
  const editors = useRef(0);
  const [ordering, setOrdering] = useState(false);
  const [panel, setPanel] = useState<WorkbenchPanel>(null);
  // What the planner opened on (C1): the container's stamp AND its stored plan, captured when the
  // planner opens. The page's later reads (another panel's save re-reads it) never move them, so a
  // plan saved elsewhere meanwhile is refused as a change, never written over; only "Recarregar"
  // replaces them, and says whether the stored plan changed.
  const [planBase, setPlanBase] = useState<PlanBase | null>(null);
  const shownContainer = derived.container;
  // K2: a door pressed while the planner is open never captures again (the open planner keeps the
  // stamp it opened on, so a save from another panel meanwhile stays refused); a planner opened
  // right after its own save, before the page reads again, guards on the stamp that save left.
  const openPanel = useCallback(
    (next: Exclude<WorkbenchPanel, null>) => {
      if (next === "plan" && panel !== "plan") {
        const fresh =
          savedPlan?.after &&
          shownContainer &&
          new Date(shownContainer.updatedAt).getTime() === new Date(savedPlan.over).getTime();
        setPlanBase(
          !shownContainer
            ? null
            : fresh
              ? { updatedAt: savedPlan.after!, plan: savedPlan.entries }
              : { updatedAt: shownContainer.updatedAt, plan: shownContainer.plan?.entries ?? null }
        );
      }
      setPanel(next);
    },
    [panel, savedPlan, shownContainer]
  );
  const savePlanEntries = useCallback(
    async (entries: ContentsPlanEntry[], accepted?: string): Promise<PlanSaveOutcome> => {
      if (!containerId || !planBase) return { status: "failed" };
      const outcome = await savePlan(api(), {
        containerId,
        seenUpdatedAt: planBase.updatedAt,
        entries,
        ...(accepted === undefined ? {} : { accepted })
      });
      if (outcome.status === "saved")
        setSavedPlan({ over: planBase.updatedAt, after: outcome.updatedAt ?? null, entries });
      return outcome;
    },
    [api, containerId, planBase]
  );
  const reloadContainer = useCallback(async (): Promise<PlanReload> => {
    if (!containerId) return { ok: false, planChanged: false };
    try {
      const fresh = await api().knowledge.getSourceDetail(containerId);
      if (!fresh) return { ok: false, planChanged: false };
      const descriptor = fresh.metadata.descriptor as { tableOfContents?: unknown } | null;
      const stored = ContentsPlanSchema.safeParse(descriptor?.tableOfContents);
      const plan = stored.success ? stored.data : null;
      const planChanged = JSON.stringify(plan) !== JSON.stringify(planBase?.plan ?? null);
      setPlanBase({ updatedAt: fresh.updatedAt, plan });
      controller.retry();
      return { ok: true, planChanged };
    } catch {
      return { ok: false, planChanged: false };
    }
  }, [api, containerId, controller, planBase]);
  const tRef = useRef(input.t);
  useEffect(() => {
    tRef.current = input.t;
  });
  const attachOrderEditor = useCallback(() => {
    editors.current += 1;
    setOrdering(true);
    return () => {
      editors.current -= 1;
      setOrdering(editors.current > 0);
    };
  }, []);
  const saveOrder = useCallback(
    async (changes: readonly OrderEdit[]) => {
      if (!unit || numberFieldOf(partKindOf(container?.type ?? "Book")!) === null)
        return { saved: [], stopped: null };
      // The batch always runs to its end, whatever the person does meanwhile.
      const result = await saveOrderEdits(api(), unit, saveSequence(rows, changes));
      controller.retry();
      if (editors.current === 0) workbenchStatus.show(orderOutcomeText(tRef.current, result));
      return result;
    },
    [api, container?.type, controller, rows, unit]
  );

  return {
    subject,
    read,
    ...derived,
    container: derived.container ?? own,
    write,
    ordering: ordering || panel !== null,
    panel,
    openPanel,
    closePanel: () => setPanel(null),
    planBase,
    savePlan: savePlanEntries,
    reloadContainer,
    retry: () => controller.retry(),
    saveOrder,
    attachOrderEditor
  };
}
