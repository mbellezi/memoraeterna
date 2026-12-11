import { readFile } from "node:fs/promises";
import { extname } from "node:path";

import {
  applyStructureProposal,
  proposalDivisionTitle,
  STRUCTURE_PROPOSAL_LIMITS,
  readNativeNavigation,
  STRUCTURE_PROPOSAL_WARNINGS,
  structureReadingEvidence,
  type EvidenceBlock,
  type NativeNav,
  type StructureEvidence,
  type StructurePromptMeta,
  type StructureReadingDivision
} from "@app/conversion";
import {
  createAiConfigRepository,
  createDocumentRepository,
  createHierarchicalIngestionRepository,
  createSourceItemRepository,
  aiRouteKeys,
  type PgPool
} from "@app/db";
import {
  defaultPriceTable,
  DocumentDivisionCandidateSchema,
  MetadataFieldProvenanceSchema,
  processingPlanUsesWriter,
  resolvePrice,
  tokensCostUsd,
  validateDivisionTree,
  type MetadataFieldProvenance,
  type ResolvedPrice,
  type SourceItemType
} from "@app/domain";
import { titleIsFileName } from "./first-page-metadata.js";

import type {
  StructureReader,
  StructureReadingDescribeInput,
  StructureReadingDescription,
  StructureReadingFailureReason,
  StructureReadingOrigin,
  StructureReadingRequestInput,
  StructureReadingResult,
  StructureReadingUnavailableReason,
  StructureReadingUsage
} from "../../shared/ipc.js";
import type { AiService } from "./ai-service.js";
import { estimateAiPlanningTokens, structureProposalOperation } from "./ai-task-parameters.js";
import { structureBoundaries } from "./hierarchical-ingestion-service.js";
import type { StructureProposalFailureReason } from "./structure-proposal-contract.js";
import {
  proposeStructureReading,
  renderStructureReadingPrompt,
  structureProposalMaxOutputTokens,
  type StructureProposalUsage
} from "./structure-proposal-writer.js";

/**
 * The structure reading (F7; the owner's ruling of 2026-12-11, "Pode oferecer como alternativa"):
 * in the structure review the person may ask a writer to read a book's or a paper's divisions from
 * its evidence sheet (outline and heading lines, never the whole text) and choose between that
 * reading and the heuristics'. Measured on the lab's 114 documents the two readers fail on
 * different documents and no arbiter exists, so the person is the arbiter: the reading runs only
 * when asked, never by itself, and never replaces the heuristics' reading.
 *
 * `describe` makes no AI call: whether a reading can be asked now, and what it would send to whom
 * (rules/security-privacy.md: work the user starts shows its estimate first). `request` makes one
 * call through `proposeStructureReading` (the catalog prompt `structure.propose`, the independent
 * "propose" mode, which rescued more documents than "review"), applies the answer with
 * `applyStructureProposal`, checks the tree as confirmation does, and answers divisions the editor
 * loads like the heuristics'. It persists nothing: the person's choice is saved by the existing
 * save and confirm, and each division the model placed says so in its own evidence (`ai-proposal`,
 * the model as its source) and metadata (`derivedFrom: "ai-proposal"`).
 *
 * The evidence is built exactly as the import lab builds it (`structureReadingEvidence`): the
 * Markdown, the conversion's pages, the native navigation read from the file as authored and placed
 * where the detector's readers placed it. A file being previewed has all of it. A stored draft has
 * its Markdown and divisions; its pages come from the runs the draft kept at import when the text
 * is still the one they belong to (`rawEvidence.pages`), and its navigation from the stored
 * original file when the source keeps one.
 */

/** Who the route would send the reading to, read without a call. */
export interface StructureReadingRoute {
  locality: "local" | "remote";
  provider: string;
  modelId: string;
  profileName: string | null;
  providerName: string | null;
  /** The reading's own route (`op:structure_proposal`) chose it, not Quick writing's. */
  ownRoute: boolean;
  /** The context window the route's calls are admitted against, when one is stated. */
  contextWindow: number | null;
}

/** What a reading reads of a document, whichever origin it comes from. */
export interface StructureReadingSource {
  markdown: string;
  blocks: readonly EvidenceBlock[];
  nav: NativeNav | null;
  detected: readonly StructureReadingDivision[];
  meta: StructurePromptMeta;
  /** The document's root source, for the audit; empty for a file not imported yet. */
  sourceItemIds: string[];
}

type SourceOutcome =
  | { ok: true; source: StructureReadingSource }
  | { ok: false; reason: StructureReadingUnavailableReason };

/** A stored draft as the reading reads it. */
export interface StoredStructureDraft {
  status: string;
  rootSourceItemId: string;
  sourceType: SourceItemType;
  title: string | null;
  language: string | null;
  format: string;
  markdown: string;
  contentHash: string;
  divisions: readonly StructureReadingDivision[];
  rawEvidence: Record<string, unknown>;
}

/** A file being previewed as the reading reads it (`IngestionService.preparedStructureSource`). */
export interface PreparedStructureFile {
  markdown: string;
  blocks: readonly EvidenceBlock[];
  detection: { format: string; divisions: readonly StructureReadingDivision[] };
  file: { path: string; fileName: string; mimeType: string; data: Uint8Array };
  title: string | null;
  language: string | null;
}

export interface StructureReadingServiceOptions {
  getPool: () => PgPool | null;
  ai: Pick<AiService, "runDefaultTask" | "taskRouteModel" | "taskRouteCapacity">;
  /** A previewed file's conversion and detection; throws when the selection expired. */
  preparedFile: (
    input: Extract<StructureReadingOrigin, { kind: "file" }>
  ) => Promise<PreparedStructureFile>;
  /** The source's stored original file, or null when it keeps none. */
  storedOriginal: (
    sourceItemId: string
  ) => Promise<{ path: string; fileName: string; mimeType: string } | null>;
  /** A stored draft; defaults to the repositories. Null when it does not exist. */
  storedDraft?: (structureId: string) => Promise<StoredStructureDraft | null>;
  /** The route's reader; defaults to the AI service and the routes' repository. */
  route?: () => Promise<StructureReadingRoute | null>;
  /** The route's price (`RemoteBudget.price`, the budget's current table). */
  price?: (provider: string, modelId: string) => ResolvedPrice;
  readFile?: (path: string) => Promise<Uint8Array>;
  now?: () => number;
  /** The content language (Settings): the model's note is written in it. English when unknown. */
  contentLanguage?: () => Promise<string>;
}

/** How many set-aside titles a result names, and how long each may be. */
export const setAsideTitleLimits = { count: 20, chars: 120 } as const;

/** The reading's route: its own operation override first, then Quick writing (`write-fast`). */
export const structureReadingRouteContext = {
  operation: structureProposalOperation,
  workloadClass: "write-fast"
} as const;

interface Prepared {
  source: StructureReadingSource;
  evidence: StructureEvidence;
  /** The page runs the evidence read: the model's divisions get their pages from them. */
  pages: EvidenceBlock[];
  sheet: { documentHeader: string; evidenceSheet: string };
  route: StructureReadingRoute;
  prompt: string;
  navigation: StructureEvidence["nativeKind"];
}

export class StructureReadingService {
  private readonly running = new Map<string, AbortController>();

  public constructor(private readonly options: StructureReadingServiceOptions) {}

  /** Whether a reading can be asked now and what it would send to whom; no AI call. */
  public async describe(
    input: StructureReadingDescribeInput
  ): Promise<StructureReadingDescription> {
    const prepared = await this.prepare(input);
    if (!prepared.ok)
      return {
        available: false,
        reason: prepared.reason,
        reader: prepared.route ? readerOf(prepared.route) : null
      };
    const { route, prompt } = prepared.value;
    const outputAtMost = structureProposalMaxOutputTokens(fullSheet(prepared.value.sheet));
    const inputAtMost = estimateAiPlanningTokens(prompt, "", 0);
    return {
      available: true,
      reader: readerOf(route),
      evidence: {
        lines: prepared.value.evidence.lines.length,
        characters: fullSheet(prepared.value.sheet).length,
        navigation: prepared.value.navigation,
        followingChars: STRUCTURE_PROPOSAL_LIMITS.followingChars
      },
      tokens: { inputAtMost, outputAtMost },
      cost: this.costOf(route, inputAtMost, outputAtMost)
    };
  }

  /**
   * Asks the reader once and answers its divisions, or why there are none. Persists nothing. A
   * second request under a running request's id cancels the first.
   */
  public async request(input: StructureReadingRequestInput): Promise<StructureReadingResult> {
    this.running.get(input.requestId)?.abort();
    const controller = new AbortController();
    this.running.set(input.requestId, controller);
    try {
      return await this.read(input, controller.signal);
    } finally {
      if (this.running.get(input.requestId) === controller) this.running.delete(input.requestId);
    }
  }

  /** Cancels a running request; false when none runs under that id. */
  public cancel(requestId: string): boolean {
    const controller = this.running.get(requestId);
    if (!controller) return false;
    controller.abort();
    return true;
  }

  private async read(
    input: StructureReadingRequestInput,
    signal: AbortSignal
  ): Promise<StructureReadingResult> {
    const failed = (
      reason: StructureReadingFailureReason,
      usage: StructureReadingUsage | null = null
    ): StructureReadingResult => ({ ok: false, reason, usage });
    const prepared = await this.prepare(input);
    if (signal.aborted) return failed("cancelled");
    if (!prepared.ok) return failed(prepared.reason);
    const { source, evidence, pages, sheet, route } = prepared.value;
    const language = (await this.options.contentLanguage?.().catch(() => null)) ?? "en";
    let outcome: Awaited<ReturnType<typeof proposeStructureReading>>;
    try {
      outcome = await proposeStructureReading(this.options.ai, sheet, {
        workloadClass: "write-fast",
        // Work the person started in an import and waits on, as the calls of the import itself.
        priority: "P1",
        budgetClass: "user",
        origin: "import",
        ...(source.sourceItemIds.length ? { sourceItemIds: source.sourceItemIds } : {}),
        signal,
        contentLanguage: language,
        ...(this.options.now ? { now: this.options.now } : {})
      });
    } catch (error) {
      if (signal.aborted) return failed("cancelled");
      throw error;
    }
    if (signal.aborted) return failed("cancelled", outcome.usage && usageOf(outcome.usage));
    if (!outcome.ok) {
      const result = failed(failureOf(outcome.reason), outcome.usage && usageOf(outcome.usage));
      return outcome.cause && !result.ok ? { ...result, cause: outcome.cause } : result;
    }
    const usage = usageOf(outcome.usage);
    const applied = applyStructureProposal(evidence, outcome.answer, source.markdown, {
      modelLabel: outcome.usage.model ?? route.modelId,
      pages
    });
    if (applied.divisions.length === 0)
      return failed(
        applied.warnings.includes(STRUCTURE_PROPOSAL_WARNINGS.noUnits)
          ? "no_units"
          : "invalid_tree",
        usage
      );
    const divisions = applied.divisions.map((division) =>
      DocumentDivisionCandidateSchema.parse(division)
    );
    // The checks confirmation applies (`HierarchicalIngestionService.confirmStructure`).
    if (validateDivisionTree(divisions).some((issue) => issue.code !== "empty_range"))
      return failed("invalid_tree", usage);
    return {
      ok: true,
      divisions,
      boundaries: structureBoundaries(source.markdown, divisions),
      warnings: applied.warnings,
      note: outcome.answer.note,
      noteLanguage: language,
      confidence: outcome.answer.confidence,
      rejectedLines: applied.rejected.length,
      demotedLines: applied.demoted.length,
      rejectedTitles: setAsideTitles(evidence, applied.rejected),
      demotedTitles: setAsideTitles(evidence, applied.demoted),
      usage
    };
  }

  /** The source, its evidence and the route, or the first reason a reading cannot be asked. */
  private async prepare(
    input: StructureReadingDescribeInput
  ): Promise<
    | { ok: true; value: Prepared }
    | { ok: false; reason: StructureReadingUnavailableReason; route: StructureReadingRoute | null }
  > {
    const route = await this.readRoute();
    if (!processingPlanUsesWriter(input.plan))
      return { ok: false, reason: "plan_without_ai", route };
    const loaded = await this.source(input.origin);
    if (!loaded.ok) return { ok: false, reason: loaded.reason, route };
    if (!route) return { ok: false, reason: "no_writer", route };
    const { source } = loaded;
    const reading = structureReadingEvidence({
      markdown: source.markdown,
      blocks: source.blocks,
      nav: source.nav,
      detected: source.detected,
      meta: source.meta
    });
    if (reading.evidence.lines.length === 0) return { ok: false, reason: "no_evidence", route };
    const sheet = { documentHeader: reading.sheet.document, evidenceSheet: reading.sheet.lines };
    const prompt = renderStructureReadingPrompt(sheet);
    const inputAtMost = estimateAiPlanningTokens(prompt, "", 0);
    const outputAtMost = structureProposalMaxOutputTokens(reading.sheet.sheet);
    // Never truncated: a sheet the writer cannot take whole is refused before the call.
    if (route.contextWindow !== null && inputAtMost + outputAtMost > route.contextWindow)
      return { ok: false, reason: "oversized", route };
    return {
      ok: true,
      value: {
        source,
        evidence: reading.evidence,
        pages: reading.pages,
        sheet,
        route,
        prompt,
        navigation: reading.evidence.nativeKind
      }
    };
  }

  private async source(origin: StructureReadingOrigin): Promise<SourceOutcome> {
    if (origin.kind === "file") {
      const kind = readingKind(origin.sourceType);
      if (!kind) return { ok: false, reason: "unsupported_kind" };
      const prepared = await this.options.preparedFile(origin);
      return {
        ok: true,
        source: {
          markdown: prepared.markdown,
          blocks: prepared.blocks,
          nav: await this.navigation(prepared.detection.format, prepared.file),
          detected: prepared.detection.divisions,
          meta: {
            kind,
            format: prepared.detection.format,
            title: prepared.title,
            language: prepared.language
          },
          sourceItemIds: []
        }
      };
    }
    const draft = await (this.options.storedDraft ?? ((id) => this.readStoredDraft(id)))(
      origin.structureId
    );
    if (!draft) throw new Error("errors.common.notFound");
    if (draft.status !== "draft" && draft.status !== "in_review")
      return { ok: false, reason: "structure_not_editable" };
    const kind = readingKind(draft.sourceType);
    if (!kind) return { ok: false, reason: "unsupported_kind" };
    const original =
      draft.format === "pdf" || draft.format === "epub"
        ? await this.options.storedOriginal(draft.rootSourceItemId)
        : null;
    return {
      ok: true,
      source: {
        markdown: draft.markdown,
        blocks: storedPageRuns(draft.rawEvidence, draft.contentHash),
        nav: original ? await this.navigation(draft.format, original) : null,
        detected: draft.divisions,
        meta: { kind, format: draft.format, title: draft.title, language: draft.language },
        sourceItemIds: [draft.rootSourceItemId]
      }
    };
  }

  /**
   * The navigation as authored, read as the lab reads it: the EPUB's nav or NCX, the PDF's outline.
   * A file that cannot be read gives none (`{ error }`), never a failure.
   */
  private async navigation(
    format: string,
    file: { path: string; fileName: string; mimeType: string; data?: Uint8Array }
  ): Promise<NativeNav | null> {
    const kind =
      format === "epub" || isEpub(file) ? "epub" : format === "pdf" || isPdf(file) ? "pdf" : null;
    if (!kind) return null;
    try {
      const data =
        file.data && file.data.byteLength > 0
          ? file.data
          : await (this.options.readFile ?? readFile)(file.path);
      return await readNativeNavigation(kind, new Uint8Array(data));
    } catch (error) {
      return { error: error instanceof Error ? error.message : String(error) };
    }
  }

  private async readStoredDraft(structureId: string): Promise<StoredStructureDraft | null> {
    const pool = this.requirePool();
    const structure = await createHierarchicalIngestionRepository(pool).findById(structureId);
    if (!structure) return null;
    const [document, source] = await Promise.all([
      createDocumentRepository(pool).findById(structure.rootDocumentId),
      createSourceItemRepository(pool).findById(structure.rootSourceItemId)
    ]);
    if (!document || !source) return null;
    return {
      status: structure.status,
      rootSourceItemId: structure.rootSourceItemId,
      sourceType: source.type,
      // A title that is only the file name says nothing of the document: the sheet names none.
      title:
        source.title && !titleIsFileName(storedTitleProvenance(source.metadata.descriptor))
          ? source.title
          : null,
      language: document.language || null,
      format: structure.format,
      markdown: document.canonicalMarkdown,
      contentHash: document.contentHash,
      divisions: structure.divisions.map((division) => ({
        title: division.title,
        markdownStart: division.markdownStart ?? null,
        evidence: division.evidence.flatMap((evidence) =>
          evidence &&
          typeof evidence === "object" &&
          typeof (evidence as { kind?: unknown }).kind === "string"
            ? [{ kind: (evidence as { kind: string }).kind }]
            : []
        )
      })),
      rawEvidence: structure.rawEvidence
    };
  }

  private async readRoute(): Promise<StructureReadingRoute | null> {
    if (this.options.route) return this.options.route();
    const { ai } = this.options;
    const model = await ai.taskRouteModel("structured-output", structureReadingRouteContext);
    if (!model) return null;
    const capacity = await ai.taskRouteCapacity("structured-output", structureReadingRouteContext);
    const config = createAiConfigRepository(this.requirePool());
    const [selected, profiles, providers] = await Promise.all([
      config.getDefaultTask(
        "structured-output",
        undefined,
        aiRouteKeys("structured-output", structureReadingRouteContext)
      ),
      config.listProfiles(),
      config.listProviders()
    ]);
    const profile = selected
      ? profiles.find((candidate) => candidate.id === selected.profileId)
      : undefined;
    const provider = selected?.providerConfigId
      ? providers.find((candidate) => candidate.id === selected.providerConfigId)
      : undefined;
    return {
      locality: model.locality,
      provider: model.provider,
      modelId: model.modelId,
      profileName: profile?.name ?? null,
      providerName: provider?.displayName ?? null,
      ownRoute: selected?.routeKey === `op:${structureProposalOperation}`,
      contextWindow: capacity?.contextWindow ?? null
    };
  }

  private costOf(
    route: StructureReadingRoute,
    inputTokens: number,
    outputTokens: number
  ): Extract<StructureReadingDescription, { available: true }>["cost"] {
    if (route.locality === "local") return { billing: "local" };
    // Without the budget's own table, the shipped one (an unlisted model is priced conservatively).
    const price =
      this.options.price?.(route.provider, route.modelId) ??
      resolvePrice(defaultPriceTable, route.provider, route.modelId);
    if (price.billing === "subscription") return { billing: "subscription" };
    return {
      billing: "per_token",
      usdAtMost: tokensCostUsd(price, { inputTokens, outputTokens }),
      known: price.known
    };
  }

  private requirePool(): PgPool {
    const pool = this.options.getPool();
    if (!pool) throw new Error("errors.database.notReady");
    return pool;
  }
}

/** The reading reads books and papers: the kinds the lab measured it on. */
function readingKind(type: SourceItemType): StructurePromptMeta["kind"] | null {
  return type === "Book" ? "book" : type === "AcademicPaper" ? "paper" : null;
}

function readerOf(route: StructureReadingRoute): StructureReader {
  return {
    model: route.modelId,
    profileName: route.profileName,
    runsOn: route.locality === "local" ? "this_computer" : "provider",
    providerName: route.locality === "local" ? null : route.providerName,
    ownRoute: route.ownRoute
  };
}

function fullSheet(sheet: { documentHeader: string; evidenceSheet: string }): string {
  return `${sheet.documentHeader}\n${sheet.evidenceSheet}`;
}

function failureOf(reason: StructureProposalFailureReason): StructureReadingFailureReason {
  switch (reason) {
    case "no_route":
      return "no_writer";
    case "call_failed":
      return "call_failed";
    case "oversized":
      return "oversized";
    case "prompt_invalid":
      return "prompt_invalid";
    // A document line that is the block's own delimiter cannot be sent safely: nothing to read.
    case "sheet_delimiter":
      return "no_evidence";
    case "malformed_json":
    case "schema_violation":
    case "schema_mismatch":
      return "invalid_answer";
  }
}

/**
 * The titles of the sheet lines the code set aside, so the person can check them: the lines the
 * sheet printed (a line number the sheet never had has no title), bounded in count and length.
 */
export function setAsideTitles(
  evidence: StructureEvidence,
  entries: ReadonlyArray<{ line: number }>
): string[] {
  const byLine = new Map(evidence.lines.map((line) => [line.n, line]));
  const titles: string[] = [];
  for (const entry of entries) {
    const line = byLine.get(entry.line);
    const title = line ? proposalDivisionTitle(line).replace(/\s+/gu, " ").trim() : "";
    if (!title) continue;
    titles.push(
      title.length > setAsideTitleLimits.chars
        ? `${title.slice(0, setAsideTitleLimits.chars - 1)}…`
        : title
    );
    if (titles.length === setAsideTitleLimits.count) break;
  }
  return titles;
}

function usageOf(usage: StructureProposalUsage): StructureReadingUsage {
  return {
    model: usage.model,
    inputTokens: usage.inputTokens,
    outputTokens: usage.outputTokens,
    costUsd: usage.cost,
    seconds: usage.seconds
  };
}

/** The provenance of a stored descriptor's title, when it records one. */
function storedTitleProvenance(descriptor: unknown): MetadataFieldProvenance | undefined {
  const provenance = (descriptor as { provenance?: { title?: unknown } } | null | undefined)
    ?.provenance?.title;
  const parsed = MetadataFieldProvenanceSchema.safeParse(provenance);
  return parsed.success ? parsed.data : undefined;
}

/** The version of `rawEvidence.pages` whose runs were placed by the blocks' text. */
export const storedPageRunsVersion = 2;

/**
 * The pages a stored draft kept at import (`rawEvidence.pages`), as blocks the evidence reads, when
 * they are of the current version and belong to the document's current text; none otherwise.
 */
export function storedPageRuns(
  rawEvidence: Record<string, unknown>,
  contentHash: string
): EvidenceBlock[] {
  const pages = rawEvidence.pages;
  if (!pages || typeof pages !== "object" || Array.isArray(pages)) return [];
  const {
    version,
    contentHash: hash,
    runs
  } = pages as { version?: unknown; contentHash?: unknown; runs?: unknown };
  // Runs before version 2 were read at the converter's block offsets, which drift: not trusted.
  if (version !== storedPageRunsVersion || hash !== contentHash || !Array.isArray(runs)) return [];
  const blocks: EvidenceBlock[] = [];
  for (const run of runs) {
    if (
      !Array.isArray(run) ||
      run.length !== 3 ||
      !run.every((value) => typeof value === "number" && Number.isSafeInteger(value) && value >= 0)
    )
      return [];
    const [page, markdownStart, markdownEnd] = run as [number, number, number];
    blocks.push({ type: "page", page, markdownStart, markdownEnd });
  }
  return blocks;
}

const isEpub = (file: { fileName: string; mimeType: string }) =>
  extname(file.fileName).toLowerCase() === ".epub" || file.mimeType === "application/epub+zip";
const isPdf = (file: { fileName: string; mimeType: string }) =>
  extname(file.fileName).toLowerCase() === ".pdf" || file.mimeType === "application/pdf";
