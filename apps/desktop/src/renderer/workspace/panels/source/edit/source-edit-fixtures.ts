import type { EnrichmentCandidate, SourceDetail, SourceEditInput } from "../../../../../shared/ipc";
import type { LibrarySourceProgress } from "../../../../../shared/ipc-library";
import type { ScreenModule } from "../../../surfaces";
import {
  doneProgress,
  runningProgress,
  sourceFixture,
  sourcePanelFixtures,
  uuid
} from "../source-panel-fixtures";
import type { EditSession } from "./use-source-edit";

/** A session a screen opens the page with (`edit-intent.ts`). */
type OpenSession = Exclude<EditSession, { kind: "none" }>;

/**
 * The edit's screens (D47, T241; T237's frames 8a-8h and 9a-9g): the Source panel's paper, edited
 * where it is shown. The page is the real one over a fake `window.app`; what a capture cannot type
 * (the fields changed, a refused save) is handed to it as a session (`edit-intent.ts`). Every
 * value is synthetic.
 */

const minute = 60_000;
const hour = 60 * minute;

/** The paper as the store holds it: a descriptor valid for its kind, read `now`. */
export function editedPaper(
  now: number = Date.now(),
  change: {
    title?: string;
    venue?: string;
    text?: string;
    stale?: boolean;
    updatedAt?: number;
    /** The text was saved once in place: the earlier version is listed in "Versões anteriores". */
    edited?: boolean;
    /**
     * When the text was saved on this screen: the new version and the change are dated then, and
     * the earlier version keeps its own date. Without it the page opens on a text changed hours
     * ago, over a version imported the day before.
     */
    savedAt?: number;
  } = {}
): SourceDetail {
  const detail = sourceFixture(now);
  const descriptor = { ...(detail.metadata.descriptor as Record<string, unknown>) };
  // The screens' paper carries a volume and a page count for its meta line; a paper's schema has neither.
  delete descriptor.volume;
  delete descriptor.pageCount;
  const title = change.title ?? detail.title;
  const changedAt = change.savedAt ?? now - 3 * hour;
  return {
    ...detail,
    title,
    updatedAt: new Date(change.updatedAt ?? now - 10 * minute).toISOString(),
    metadata: {
      ...detail.metadata,
      descriptor: {
        ...descriptor,
        title,
        creators: [
          { name: "R. Andrade", role: "author" },
          { name: "L. Quispe", role: "author" }
        ],
        doi: "10.5555/streets.2023.12",
        venue: change.venue ?? "Journal of Urban Studies",
        pages: { start: "41", end: "64" }
      },
      // The text changed today, a few hours before the page was read (the strip's "today").
      ...(change.stale
        ? { summaryStale: true, contentChangedAt: new Date(changedAt).toISOString() }
        : {})
    },
    ...(change.edited || change.stale
      ? {
          // Right after the save only the new text is current (MNOTES).
          history: [
            { id: uuid(3), title, createdAt: new Date(changedAt).toISOString(), isCurrent: true },
            ...detail.history.map((entry) => ({
              ...entry,
              // The earlier text was imported the day before, unless it was saved on this screen.
              ...(change.savedAt === undefined
                ? { createdAt: new Date(now - 27 * hour).toISOString() }
                : {}),
              isCurrent: false
            }))
          ]
        }
      : {}),
    documents: documentsOf(detail, change)
  };
}

/**
 * The paper's texts. A text saved in place is a new document (the current history row, with no
 * passages until the update runs) beside the replaced one, which the detail still carries while it
 * is in use (MNOTES, `currentDocuments`): the page reads the new one alone.
 */
function documentsOf(
  detail: SourceDetail,
  change: { text?: string; stale?: boolean; edited?: boolean }
): SourceDetail["documents"] {
  const [first, ...rest] = detail.documents;
  if (!first) return detail.documents;
  const text = change.text ?? first.canonicalMarkdown;
  if (!change.edited && !change.stale)
    return change.text === undefined
      ? detail.documents
      : [{ ...first, canonicalMarkdown: text }, ...rest];
  return [{ ...first, id: uuid(3), canonicalMarkdown: text, chunks: [] }, first, ...rest];
}

/**
 * The paper with two of its own notes reviewed by the person (one approved, one edited): what an
 * update keeps on the previous text, so the text screens' consequence line says both numbers (T243).
 */
export function withReviewedNotes(detail: SourceDetail): SourceDetail {
  return {
    ...detail,
    atomicNotes: detail.atomicNotes.map((note, index) =>
      index === 1
        ? { ...note, status: "approved" as const }
        : index === 3
          ? { ...note, humanProtected: true }
          : note
    )
  };
}

/** The paper's text with its second section rewritten (what the text screens type). */
export function rewrittenText(detail: SourceDetail): string {
  const text = detail.documents[0]?.canonicalMarkdown ?? "";
  return text.replace(
    "In Bogotá the protected lanes were built first; in Medellín the crossings came before the lanes.",
    "In Bogotá the protected lanes came first, in 2016; in Medellín the raised crossings came before the lanes, in 2018."
  );
}

/** What "Buscar no catálogo" finds for the paper: a newer record of the same article. */
const catalogueRecord = (detail: SourceDetail): EnrichmentCandidate => ({
  id: "crossref:10.5555/streets.2023.12",
  provider: "crossref",
  title: detail.title,
  creators: [
    { name: "R. Andrade", role: "author" },
    { name: "L. Quispe", role: "author" }
  ],
  values: {
    venue: "Journal of Urban Studies",
    year: 2023,
    pageStart: "41",
    // The record's last page is the stored one: the typed 66 is a change it lists, never "iguais".
    pageEnd: "64",
    publicationDate: "2023-05-14"
  },
  provenance: {}
});

export interface EditFixtureOptions {
  /** The run guard's screens: the source's notes are being made. */
  running?: boolean;
  /** The strip's run, when it is neither done nor plainly running (a paused run, N2). */
  progress?: (now?: number) => NonNullable<LibrarySourceProgress>;
  /** The version the store holds (the page reads it; a reload reads it again). */
  detail?: (now: number) => SourceDetail;
  /** Every save is refused because the version moved (the rename's conflict). */
  refuse?: boolean;
  /**
   * The version another window wrote, which the store holds from the first refused save on (E4):
   * until then the page reads `detail`, so nothing shows the other version before the conflict.
   */
  newer?: (now: number) => SourceDetail;
}

/**
 * The writing route as the AI settings answer it (`lib/writer-route.ts`): one default profile on a
 * ready local model that serves the three writing tasks, or none.
 */
export function writerRouteFixtures(ready: boolean) {
  const profile = uuid(81);
  const model = uuid(82);
  const tasks = ["summarization", "atomic-note-generation", "knowledge-graph-generation"];
  return {
    "ai.listProfiles": () =>
      ready
        ? [
            {
              id: profile,
              isDefault: true,
              status: "active",
              providerConfigId: null,
              localModelId: model,
              modelId: "qwen3-8b",
              capabilities: ["summarization", "atomic-note-generation", "structured-output"]
            }
          ]
        : [],
    "ai.listProfileTasks": () => (ready ? tasks.map((task) => ({ profileId: profile, task })) : []),
    "ai.listTaskRoutes": () => [],
    "ai.listProviders": () => [],
    "localModels.statuses": () => [{ id: model, status: "ready" }]
  };
}

/** What `ingestion.process` answers: the run queued for the source. */
export const queuedRun = (sourceItemId: string) => ({
  batchId: uuid(90),
  queued: [{ sourceItemId, documentId: uuid(2), ingestionRunId: uuid(91), jobId: uuid(92) }]
});

/** The fixture set of an edit screen: the panel's own answers and the edit's calls. */
export function editFixtures(options: EditFixtureOptions = {}): ScreenModule["fixtures"] {
  const stored = options.detail ?? ((now: number) => editedPaper(now));
  // The other window's version reaches the store when a save is refused, not before (E4).
  let refused = false;
  const read = (now: number) => (refused && options.newer ? options.newer(now) : stored(now));
  // A text save marks the source as the main process does: its notes follow the earlier text.
  let textSaved: number | null = null;
  // The page is read at one moment: a reload a second later shows the same times ("adicionada").
  let pinned: number | null = null;
  // A save writes its descriptor as main does (`SourceEditorialService.save`,
  // apps/desktop/src/main/services/source-editorial-service.ts:30-45: the title, subtitle and
  // language columns and `metadata.descriptor`, a new stamp): the next read shows what was saved.
  let savedDescriptor: SourceEditInput["descriptor"] | null = null;
  const current = () => {
    pinned ??= Date.now();
    const detail = read(pinned);
    // A text save leaves the notes as they were (the update makes them again): the read keeps them.
    const held =
      textSaved === null
        ? detail
        : {
            ...editedPaper(pinned, {
              stale: true,
              savedAt: textSaved,
              text: rewrittenText(detail)
            }),
            atomicNotes: detail.atomicNotes
          };
    if (!savedDescriptor) return held;
    return {
      ...held,
      title: savedDescriptor.title,
      subtitle: savedDescriptor.subtitle ?? null,
      language: savedDescriptor.language,
      metadata: { ...held.metadata, descriptor: savedDescriptor }
    } as SourceDetail;
  };
  return {
    success: {
      ...sourcePanelFixtures(
        false,
        options.progress ?? (options.running ? runningProgress : doneProgress),
        current
      ),
      ...writerRouteFixtures(true),
      "settings.getApp": () => ({ metadataEnrichmentEnabled: true, processingPresets: [] }),
      "ingestion.enrichMetadata": () => [catalogueRecord(current())],
      "ingestion.process": () => queuedRun(uuid(1)),
      // "Versões anteriores" opens the earlier text: the one the store held before the edit.
      "knowledge.getSourceDocument": () => {
        const earlier = editedPaper(pinned ?? Date.now());
        return { title: earlier.title, markdown: earlier.documents[0]?.canonicalMarkdown ?? "" };
      },
      "ingestion.editSource": (input: SourceEditInput) => {
        if (options.refuse) {
          refused = true;
          throw new Error("sourceWorkspace.conflict");
        }
        if (input.content) textSaved = Date.now();
        savedDescriptor = input.descriptor;
        return {
          sourceItemId: input.sourceItemId,
          documentId: input.content?.documentId ?? null,
          contentChanged: input.content !== undefined
        };
      }
    },
    empty: sourcePanelFixtures(true)
  };
}

/** A form with two fields changed (8b): the dots, the footer's count and "Salvar alterações". */
export function typedForm(detail: SourceDetail): OpenSession {
  return {
    kind: "form",
    base: detail,
    typed: { venue: "Journal of Urban Studies and Design", pageEnd: "66" },
    saving: false,
    refusal: null,
    ringed: [],
    reloaded: false,
    lookup: { status: "closed" },
    applied: 0
  };
}

/** The same form after its save was refused because another window saved the paper (9f). */
export function refusedForm(detail: SourceDetail): OpenSession {
  return {
    ...(typedForm(detail) as Extract<OpenSession, { kind: "form" }>),
    typed: { venue: "Urban Studies Review", pageEnd: "66" },
    refusal: "conflict"
  };
}

/** The text with a section rewritten (9a), or the same text refused (9d). */
export function typedText(detail: SourceDetail, refused = false): OpenSession {
  return {
    kind: "text",
    base: detail,
    text: rewrittenText(detail),
    saving: false,
    refusal: refused ? "conflict" : null,
    overNewer: false,
    copied: false
  };
}

/** "Renomear" open in the `h1` (8a), the title retyped. */
export function typedRename(detail: SourceDetail): OpenSession {
  return {
    kind: "rename",
    base: detail,
    draft: "Complete streets: lessons from Bogotá and Medellín",
    saving: false,
    refusal: null,
    newer: null
  };
}
