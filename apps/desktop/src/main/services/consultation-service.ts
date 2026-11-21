import { knowledgeConfig } from "../config/knowledge.js";
import { estimateAiPlanningTokens } from "./ai-task-parameters.js";
import { compareContent } from "./content-order.js";
import {
  capturePromptPin,
  joinPrompts,
  promptFingerprint,
  renderPrompt,
  withOutputLanguageInstruction,
  withPromptPin
} from "./prompt-runtime.js";
import { z } from "zod";
import {
  budgetedQueries,
  createConsultationRepository,
  createKnowledgeConsultationRepository,
  createStatementCanceler,
  StatementBudgetError,
  type PgPool,
  type StatementCanceler
} from "@app/db";
import {
  ConsultationAnswerSchema,
  ConsultationAnswerStrictSchema,
  ConsultationEvidenceSchema,
  ConsultationInputSchema,
  ConsultationResultSchema,
  consultationVersion,
  type AiOutputContract,
  type ConsultationContext,
  type ConsultationEvidence,
  type ConsultationInput,
  type ConsultationRelation,
  type ConsultationResult
} from "@app/domain";
import { ActiveDeadline, aiErrorRetryAfterMs, isRateLimitFailure, type AiTextDelta } from "@app/ai";
import type { ConsultationStage } from "../../shared/app-events.js";
import type { AiService } from "./ai-service.js";

/** Equal scores break on document position (source title, chunk position); chunk IDs are random per import. */
const compareChunkPosition = (a: Record<string, unknown>, b: Record<string, unknown>) =>
  compareContent(String(a.sourceTitle ?? ""), String(b.sourceTitle ?? "")) ||
  Number(a.chunkIndex ?? 0) - Number(b.chunkIndex ?? 0) ||
  String(a.chunkId).localeCompare(String(b.chunkId));
export function rankConsultationCandidates(
  rows: Array<Record<string, any>>,
  vector: Array<{ id: string; score: number }>,
  limit = 12
) {
  const scores = new Map<string, number>();
  for (const signal of ["text", "title", "concept", "note", "entity", "relation"]) {
    const ranked = rows
      .filter((r) => Number(r[signal]) > 0)
      .toSorted((a, b) => Number(b[signal]) - Number(a[signal]) || compareChunkPosition(a, b));
    ranked.forEach((r, i) => scores.set(r.chunkId, (scores.get(r.chunkId) ?? 0) + 1 / (61 + i)));
  }
  vector
    .filter((v) => v.score >= ((scores.get(v.id) ?? 0) > 0 ? 0.4 : 0.48))
    .forEach((r, i) => scores.set(r.id, (scores.get(r.id) ?? 0) + 1 / (61 + i)));
  const ranked = rows
    .filter((r) => (scores.get(r.chunkId) ?? 0) > 0)
    .toSorted(
      (a, b) =>
        (scores.get(b.chunkId) ?? 0) - (scores.get(a.chunkId) ?? 0) || compareChunkPosition(a, b)
    );
  const used = new Set<string>(),
    picked: typeof rows = [];
  for (const r of ranked)
    if (!used.has(r.rootId ?? r.sourceItemId)) {
      picked.push(r);
      used.add(r.rootId ?? r.sourceItemId);
      if (picked.length === limit) break;
    }
  for (const r of ranked) if (picked.length < limit && !picked.includes(r)) picked.push(r);
  return picked;
}

/** The AI profile a question is pinned to. The AI service owns its shape. */
export type PinnedProfile = Awaited<ReturnType<AiService["pinOrganizationProfile"]>>;
type PromptPin = ReturnType<typeof capturePromptPin>;

/**
 * What the prompt reads from a prepared question. Structural on purpose: prompt tooling renders
 * the same wording from its own synthetic snapshots without a database.
 */
export interface ConsultationPromptSnapshot {
  consultationVersion?: string | undefined;
  consultationIntent?: string | undefined;
  contentLanguage: string;
  instructions: { slots: unknown };
  evidence: readonly unknown[];
  contexts: readonly unknown[];
  relations: readonly unknown[];
}
/** A question prepared for an answer: the passages and optional context it may cite. */
export interface ConsultationSnapshot extends ConsultationPromptSnapshot {
  promptPin: PromptPin | null;
  consultationScope?:
    { sourceIds: string[]; includeDescendants: boolean; topicId?: string } | undefined;
  sourceIds: string[];
  profile: PinnedProfile;
  instructions: { slots: { guidance: string; advanced: string } };
  /** A synthetic snapshot has no database state to validate. */
  sample: boolean;
  evidence: ConsultationEvidence[];
  contexts: ConsultationContext[];
  relations: ConsultationRelation[];
}

/**
 * The contract the Ask states (owner, 10-25): a remote runtime is sent the strict schema of its
 * strict terms; no local runtime is sent a grammar, as none was before.
 */
export const consultationOutputContract: AiOutputContract = {
  name: "consultation_answer",
  contract: ConsultationAnswerSchema,
  strictContract: ConsultationAnswerStrictSchema,
  grammar: false
};

const contextLinkIdSchema = z.string().uuid();
/**
 * Reads an Ask answer and checks it against the question's snapshot. A citation the snapshot does
 * not hold, or an `[eN]` marker the paragraph does not cite, rejects the answer. A paragraph's
 * context link is optional context (F4, 10-25): one that is no id, names neither a context nor a
 * relation of the snapshot, or whose passages that paragraph does not all cite, is dropped from the
 * paragraph and the answer stands on its citations. `onDroppedLinks` hears how many links were
 * dropped, only when there were some.
 */
export function parseConsultationAnswer(
  output: unknown,
  snapshot: {
    evidence: ReadonlyArray<{ handle: string }>;
    contexts: ReadonlyArray<{ id: string; handles: readonly string[] }>;
    relations: ReadonlyArray<{ id: string; sourceHandle: string; targetHandle: string }>;
    consultationIntent?: string | undefined;
  },
  onDroppedLinks?: (count: number) => void
) {
  if (typeof output === "string") {
    if (output.length > 45000) throw new Error("consultation.errors.invalid");
    const raw = output.trim(),
      fence = /^```(?:json)?[ \t]*\r?\n([\s\S]*?)\r?\n```$/i.exec(raw);
    try {
      output = JSON.parse(fence?.[1] ?? raw);
    } catch {
      throw new Error("consultation.errors.invalid");
    }
  }
  // A strict answer writes every member: outside an investigation it states `change: null`.
  if (typeof output === "object" && output !== null && "change" in output && output.change === null)
    output = Object.fromEntries(Object.entries(output).filter(([key]) => key !== "change"));
  let dropped = 0;
  // The strict schema lets a context link be any string, and STRICTP saw passage handles there
  // (10-25): a link that is no id at all is dropped like an unknown one, before the schema reads it.
  if (
    typeof output === "object" &&
    output !== null &&
    "paragraphs" in output &&
    Array.isArray(output.paragraphs)
  )
    output = {
      ...output,
      paragraphs: output.paragraphs.map((paragraph: unknown) => {
        if (
          typeof paragraph !== "object" ||
          paragraph === null ||
          !("contextIds" in paragraph) ||
          !Array.isArray(paragraph.contextIds)
        )
          return paragraph;
        const ids = paragraph.contextIds.filter(
          (id: unknown) => contextLinkIdSchema.safeParse(id).success
        );
        dropped += paragraph.contextIds.length - ids.length;
        return { ...paragraph, contextIds: ids };
      })
    };
  const answer = ConsultationAnswerSchema.parse(output);
  if (
    snapshot.consultationIntent === "investigation" &&
    (!answer.change || (answer.change.meaningful && !answer.change.explanation.length))
  )
    throw new Error("consultation.errors.invalid");
  for (const paragraph of answer.paragraphs) {
    if (paragraph.citations.some((h) => !snapshot.evidence.some((e) => e.handle === h)))
      throw new Error("consultation.errors.evidence");
    for (const match of paragraph.markdown.matchAll(/\[(e\d{1,3})\]/g))
      if (!paragraph.citations.includes(match[1]!)) throw new Error("consultation.errors.evidence");
    const covered = paragraph.contextIds.filter((id) => {
      const context = snapshot.contexts.find((c) => c.id === id),
        relation = snapshot.relations.find((r) => r.id === id),
        handles =
          context?.handles ?? (relation ? [relation.sourceHandle, relation.targetHandle] : null);
      return handles !== null && handles.every((h) => paragraph.citations.includes(h));
    });
    dropped += paragraph.contextIds.length - covered.length;
    // The parsed answer is this call's own copy, so the paragraph keeps only its covered links.
    paragraph.contextIds = covered;
  }
  if (dropped) onDroppedLinks?.(dropped);
  return answer;
}
export function consultationPrompt(
  snapshot: ConsultationPromptSnapshot,
  question: string,
  pageSections: unknown = []
) {
  const { contentLanguage: language, evidence, contexts, relations } = snapshot;
  if (snapshot.consultationVersion === consultationVersion)
    return joinPrompts(
      renderPrompt("consultation.knowledge", {
        content_language: language,
        question,
        guidance: snapshot.instructions.slots,
        original_evidence: evidence,
        related_knowledge: contexts,
        current_page: Array.isArray(pageSections) ? {} : pageSections,
        relations
      }),
      snapshot.consultationIntent === "comparison"
        ? renderPrompt("consultation.comparison")
        : snapshot.consultationIntent === "investigation"
          ? renderPrompt("consultation.investigation")
          : "",
      renderPrompt("consultation.gaps")
    );
  return renderPrompt("consultation.answer", {
    content_language: language,
    question: question,
    guidance: snapshot.instructions.slots,
    original_evidence: evidence,
    related_knowledge: contexts,
    relations: relations,
    current_page: pageSections
  });
}
export function consultationFits(
  snapshot: ConsultationPromptSnapshot & {
    profile: { provider: string; contextWindow: number | null };
  },
  question: string
) {
  const prompt = consultationPrompt(snapshot, question);
  return (
    estimateAiPlanningTokens(
      withOutputLanguageInstruction(prompt, snapshot.contentLanguage),
      snapshot.profile.provider === "openai-codex"
        ? renderPrompt("shared.codex_adapter_instruction")
        : "",
      2048
    ) <= (snapshot.profile.contextWindow ?? 8192)
  );
}
/**
 * Keeps as many complete passages as the model's context takes, in rank order and at most twelve,
 * then the optional context and relations whose passages all made it. A passage is never cut.
 */
export function packConsultationSnapshot(original: ConsultationSnapshot, question: string) {
  const snapshot = structuredClone(original);
  snapshot.evidence = [];
  snapshot.contexts = [];
  snapshot.relations = [];
  for (const evidence of original.evidence) {
    if (snapshot.evidence.length >= 12) break;
    snapshot.evidence.push(evidence);
    if (!consultationFits(snapshot, question)) snapshot.evidence.pop();
  }
  if (!snapshot.evidence.length) throw new Error("consultation.errors.context");
  const handles = new Set(snapshot.evidence.map((e) => e.handle));
  for (const context of original.contexts) {
    if (context.handles.some((h) => !handles.has(h))) continue;
    snapshot.contexts.push(context);
    if (!consultationFits(snapshot, question)) snapshot.contexts.pop();
  }
  for (const relation of original.relations) {
    if (!handles.has(relation.sourceHandle) || !handles.has(relation.targetHandle)) continue;
    snapshot.relations.push(relation);
    if (!consultationFits(snapshot, question)) snapshot.relations.pop();
  }
  return snapshot;
}
/** Guidance wording comes from the prompt catalog; there is no per-library override. */
function consultationInstructions(question: string, language: string) {
  const values = { page_title: question, content_language: language };
  return {
    slots: {
      guidance: renderPrompt("consultation.guidance", values),
      advanced: renderPrompt("consultation.advanced", values)
    }
  };
}
/** What the person sees when an answer fails, whatever layer failed. */
function askFailure(error: unknown, canceled: AbortSignal, active: AbortSignal) {
  if (canceled.aborted) return new Error("consultation.errors.canceled");
  // A statement stopped by the remaining budget ends the Ask as its deadline does, a moment early.
  if (active.aborted || error instanceof StatementBudgetError)
    return new Error("consultation.errors.deadline");
  if (/organization\.errors\.model/.test(String(error)))
    return new Error("consultation.errors.model");
  // The provider's rate limit outlasted the adapter's retries and the Ask's one wait (a longer
  // reset, or too little time left, is not waited out).
  if (isRateLimitFailure(error)) return new Error("consultation.errors.rateLimited");
  return error;
}

const askMessageKey = /^consultation\.errors\.[A-Za-z]+$/;

/**
 * What an Ask that ended in `error` tells a window and stores on its question: the message key of
 * the failure, or `consultation.errors.failed` for anything else, so raw error text (a provider's
 * body, a path) never leaves the process or lands in the database.
 */
export function askErrorKey(error: unknown): string {
  const message = error instanceof Error ? error.message : "";
  return askMessageKey.test(message) ? message : "consultation.errors.failed";
}

/** Whether `error` is the end the person asked for (a cancel). */
export function isAskCanceled(error: unknown): boolean {
  return error instanceof Error && error.message === "consultation.errors.canceled";
}

/** Time an Ask may spend working; waiting for the AI queue does not count. */
export const askTimeoutMs = knowledgeConfig.askTimeoutMs;

/**
 * The one wait an Ask makes when the provider's rate limit names a reset (owner Q2): it waits when
 * the reset is no later than `maxWaitMs` and at least `reserveMs` of the Ask's time remain after the
 * wait, so the second call still has room to answer. A longer reset ends the Ask as before.
 */
export const askRateLimitWait = knowledgeConfig.askRateLimitWait;

/**
 * How long an Ask waits before it asks the provider again, or null when it should not wait: the
 * failure is not a rate limit that states its reset, the reset is past `maxWaitMs`, or the time
 * remaining (null when the Ask keeps no clock) would leave less than `reserveMs` after the wait.
 */
export function rateLimitWaitMs(error: unknown, remainingMs: number | null): number | null {
  if (remainingMs === null || !isRateLimitFailure(error)) return null;
  const waitMs = aiErrorRetryAfterMs(error);
  if (waitMs === undefined || !Number.isFinite(waitMs) || waitMs < 0) return null;
  if (waitMs > askRateLimitWait.maxWaitMs) return null;
  return remainingMs - waitMs >= askRateLimitWait.reserveMs ? waitMs : null;
}

/** Resolves after `ms`, or rejects with the signal's reason as soon as it ends. */
function sleepUnlessAborted(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason);
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal.reason);
    };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

/** The stages an Ask reports while it runs; the three that end it are the caller's to report. */
export type AskRunStage = Exclude<ConsultationStage, "done" | "failed" | "canceled">;

/** What the person is told about a running Ask besides its answer. */
export interface AskHooks {
  /**
   * Where the Ask is, once per change and in order: `retrieving` while it selects the passages,
   * `answering` when it asks the model, `waitingForProvider` while it waits out a rate limit and
   * `answering` again after (owner Q2).
   */
  onStatus?: (stage: AskRunStage) => void;
  /**
   * The answer text as the model writes it, for a runtime that streams it (F5 D14). A piece with
   * `restart` voids what came before: the provider retried, or a second call follows an invalid
   * answer or a rate-limit wait. A throw in the hook never reaches the Ask.
   */
  onText?: (event: AiTextDelta) => void;
  /**
   * The passages the answer may cite (by handle) and the profile that answers, once the question is
   * prepared and before the model is asked: what a caller needs to turn the streamed handles into
   * addresses, and to record who wrote the answer.
   */
  onPrepared?: (prepared: {
    evidence: readonly ConsultationEvidence[];
    profile: PinnedProfile;
    promptFingerprint: string;
  }) => void;
}

export class ConsultationService {
  private active = new Map<string, AbortController>();
  /** The request id behind each Ask's signal, so its statements carry the marker a cancel looks for. */
  private requestIds = new WeakMap<AbortSignal, string>();
  private cancelers = new WeakMap<PgPool, StatementCanceler>();
  constructor(
    private readonly options: {
      getPool: () => PgPool | null;
      ai: Pick<
        AiService,
        "pinOrganizationProfile" | "runOrganizationTask" | "runConsultationEmbedding"
      >;
      contentLanguage: () => Promise<string>;
      /** Unused since an answer stopped creating jobs; the main wiring still passes it. */
      wake?: () => void;
      /** Builds the canceler for a pool; the default asks PostgreSQL from a connection of its own. */
      statementCanceler?: (pool: PgPool) => StatementCanceler;
      /** Where the structured line of an answer's dropped context links goes; none when left out. */
      logger?: Pick<Console, "info">;
    }
  ) {}
  /**
   * One structured line per call whose answer had context links dropped (F4, 10-25): the count
   * and the call's audit row, never the question or the answer's text.
   */
  private logDroppedLinks(aiTaskRunId: string, attempt: number, count: number) {
    this.options.logger?.info(
      JSON.stringify({
        timestamp: new Date().toISOString(),
        level: "info",
        event: "consultation_context_links_dropped",
        aiTaskRunId,
        attempt,
        droppedContextLinks: count
      })
    );
  }
  /**
   * Ends the Ask and stops the statement it has running, so a slow query does not go on after the
   * person gave up. Stopping the statement is best effort: the Ask has ended either way, and the
   * statement's own time limit is the bound.
   */
  async cancel(id: string): Promise<null> {
    this.active.get(id)?.abort();
    const pool = this.options.getPool();
    if (pool)
      await this.cancelerFor(pool)
        .cancelActive(id)
        .catch(() => 0);
    return null;
  }
  private cancelerFor(pool: PgPool) {
    let canceler = this.cancelers.get(pool);
    if (!canceler) {
      canceler = (this.options.statementCanceler ?? createStatementCanceler)(pool);
      this.cancelers.set(pool, canceler);
    }
    return canceler;
  }
  private pool() {
    const pool = this.options.getPool();
    if (!pool) throw new Error("consultation.errors.unavailable");
    return pool;
  }
  /**
   * The database as an Ask uses it: no statement starts once `signal` ended, and each is bounded by
   * what is left of the Ask's active time, so local work cannot run the Ask past its budget. A
   * signal without an active deadline (a caller of `prepare` outside `ask`) has no clock of its
   * own: its budget starts when the queries are built.
   */
  private queries(signal: AbortSignal) {
    const deadline = ActiveDeadline.of(signal);
    const built = Date.now();
    const spentMs = () => (deadline ? deadline.elapsedMs : Date.now() - built);
    const requestId = this.requestIds.get(signal);
    return budgetedQueries(
      this.pool(),
      () => askTimeoutMs - spentMs(),
      signal,
      requestId === undefined ? {} : { requestId }
    );
  }
  /** What is left of an Ask's active time, or null for a signal without an active deadline. */
  private remainingMs(signal: AbortSignal) {
    const deadline = ActiveDeadline.of(signal);
    return deadline ? askTimeoutMs - deadline.elapsedMs : null;
  }
  /** Rejects a snapshot whose passages, relations or context changed since it was prepared. */
  private async fresh(snapshot: ConsultationSnapshot, signal: AbortSignal) {
    if (snapshot.sample) return;
    const grounding = createKnowledgeConsultationRepository(this.queries(signal));
    const scope = snapshot.consultationScope;
    if (scope?.topicId) {
      // Asked about a topic, the answer may rest only on what the topic's subtree still holds.
      const noteContexts = snapshot.contexts.filter((c) => c.kind === "atomic_note");
      const inside = await grounding.topicMembers(scope.topicId, {
        chunkIds: snapshot.evidence.map((e) => e.chunkId),
        noteIds: noteContexts.map((c) => c.id)
      });
      if (
        snapshot.evidence.some((e) => !inside.chunkIds.includes(e.chunkId)) ||
        noteContexts.some((c) => !inside.noteIds.includes(c.id))
      )
        throw new Error("consultation.errors.scope");
    } else if (scope) {
      const allowed = await grounding.scope(scope);
      if (snapshot.evidence.some((e) => !allowed.includes(e.sourceItemId)))
        throw new Error("consultation.errors.scope");
    }
    await grounding.validate(snapshot);
  }
  async ask(raw: ConsultationInput, hooks: AskHooks = {}): Promise<ConsultationResult> {
    const input = ConsultationInputSchema.parse(raw);
    if (this.active.has(input.requestId)) throw new Error("consultation.errors.wait");
    const controller = new AbortController();
    this.active.set(input.requestId, controller);
    // The timeout runs while the question is prepared and answered, not while it waits for the AI queue.
    const deadline = new ActiveDeadline(askTimeoutMs, controller.signal);
    const signal = deadline.signal;
    this.requestIds.set(signal, input.requestId);
    try {
      return await withPromptPin(capturePromptPin(), async () => {
        hooks.onStatus?.("retrieving");
        const { snapshot, metadata } = await this.prepare(input, signal);
        hooks.onPrepared?.({
          evidence: snapshot.evidence,
          profile: snapshot.profile,
          promptFingerprint: metadata.promptFingerprint
        });
        const { answer, inputTokens, outputTokens, costEstimate } = await this.generate(
          snapshot,
          input.question,
          signal,
          hooks
        );
        let stale = false;
        try {
          await this.fresh(snapshot, signal);
        } catch (error) {
          // Running out of time is no change of the material: the Ask ends at its deadline.
          if (error instanceof StatementBudgetError) throw error;
          stale = true;
        }
        signal.throwIfAborted();
        return ConsultationResultSchema.parse({
          ...metadata,
          answer,
          inputTokens,
          outputTokens,
          costEstimate,
          coverage: { ...metadata.coverage, stale }
        });
      });
    } catch (error) {
      throw askFailure(error, controller.signal, signal);
    } finally {
      deadline.dispose();
      this.active.delete(input.requestId);
    }
  }
  /**
   * Selects what the answer may cite. Every statement is bounded by the Ask's remaining time and
   * the signal is checked between the steps, so a slow step ends the Ask at its deadline.
   */
  async prepare(input: ConsultationInput, signal: AbortSignal) {
    const queries = this.queries(signal),
      retrieval = createConsultationRepository(queries),
      grounding = createKnowledgeConsultationRepository(queries);
    const sourceIds = await grounding.scope(input);
    signal.throwIfAborted();
    if (!sourceIds.length)
      throw new Error(
        input.topicId
          ? "consultation.errors.noTopicEvidence"
          : "consultation.errors.noRelevantEvidence"
      );
    const profile = await this.options.ai.pinOrganizationProfile(input.profileId, input.privacy, {
      workloadClass: "answer",
      operation: "wiki-consultation"
    });
    signal.throwIfAborted();
    let vectorState: "disabled" | "available" | "unavailable" =
      input.mode === "text" ? "disabled" : "unavailable";
    let vectors: Array<{ id: string; score: number }> = [];
    if (input.mode === "hybrid")
      try {
        const embedded = await this.options.ai.runConsultationEmbedding(
          input.question,
          profile.privacy,
          sourceIds,
          signal
        );
        if (embedded && Array.isArray(embedded.output) && embedded.embeddingSpaceKey) {
          vectors = await retrieval.vector(
            sourceIds,
            {
              embedding: embedded.output.map(Number),
              model: embedded.modelId,
              provider: embedded.providerId,
              runtime: embedded.runtime,
              spaceKey: embedded.embeddingSpaceKey
            },
            input.topicId ?? null
          );
          vectorState = "available";
        }
      } catch (error) {
        signal.throwIfAborted();
        if (error instanceof StatementBudgetError) throw error;
      }
    const candidates = await retrieval.candidates(
      sourceIds,
      input.question,
      input.reviewedOnly,
      vectors.map((v) => v.id),
      input.topicId ?? null
    );
    signal.throwIfAborted();
    const selected = rankConsultationCandidates(
      candidates.filter((c) => c.excerpt.length <= 12000),
      vectors
    );
    if (!selected.length) throw new Error("consultation.errors.noRelevantEvidence");
    const evidence = selected.map((c, i) =>
      ConsultationEvidenceSchema.parse({
        ...Object.fromEntries(
          Object.keys(ConsultationEvidenceSchema.shape)
            .filter((k) => k !== "handle")
            .map((k) => [k, c[k]])
        ),
        handle: `e${i + 1}`
      })
    );
    const handleOf = (chunkId: string) => evidence.find((e) => e.chunkId === chunkId)!.handle;
    const contexts: ConsultationContext[] = (
      await grounding.contexts(
        sourceIds,
        evidence.map((e) => e.chunkId),
        input.reviewedOnly,
        input.topicId ?? null
      )
    )
      .map(({ chunkIds, ...c }) => ({ ...c, handles: chunkIds.map(handleOf) }))
      .slice(0, 60);
    signal.throwIfAborted();
    const relations: ConsultationRelation[] = [];
    if (input.relationContext)
      for (const r of await grounding.relations(sourceIds)) {
        const a = evidence.find((e) => e.chunkId === r.sourceChunkId),
          b = evidence.find((e) => e.chunkId === r.targetChunkId);
        if (!a || !b || (input.reviewedOnly && r.review !== "accepted")) continue;
        relations.push({
          id: r.id,
          evidenceId: r.evidenceId,
          fingerprint: r.fingerprint,
          sourceItemId: r.sourceItemId,
          targetSourceItemId: r.targetSourceItemId,
          review: r.review,
          updatedAt: r.updatedAt,
          sourceIdea: r.sourceIdea,
          targetIdea: r.targetIdea,
          explanation: r.explanation,
          sourceHandle: a.handle,
          targetHandle: b.handle,
          dependencies: await grounding.relationDependencies(r.evidenceId)
        });
        if (relations.length === 6) break;
      }
    signal.throwIfAborted();
    const language = z
      .enum(["en", "pt-BR", "it", "fr", "es"])
      .parse(await this.options.contentLanguage());
    signal.throwIfAborted();
    const unpacked: ConsultationSnapshot = {
      promptPin: capturePromptPin(),
      consultationVersion,
      consultationIntent: input.intent,
      consultationScope: {
        sourceIds: input.sourceIds,
        includeDescendants: input.includeDescendants,
        ...(input.topicId ? { topicId: input.topicId } : {})
      },
      sourceIds,
      profile,
      contentLanguage: language,
      instructions: consultationInstructions(input.question, language),
      sample: false,
      evidence,
      contexts,
      relations
    };
    const snapshot = packConsultationSnapshot(unpacked, input.question);
    snapshot.sourceIds = [...new Set(snapshot.evidence.map((e) => e.sourceItemId))];
    return {
      snapshot,
      metadata: {
        version: input.version,
        id: input.requestId,
        question: input.question,
        scope: {
          sourceIds: input.sourceIds,
          ...(input.topicId ? { topicId: input.topicId } : {}),
          includeDescendants: input.includeDescendants,
          reviewedOnly: input.reviewedOnly
        },
        evidence: snapshot.evidence,
        contexts: snapshot.contexts,
        coverage: {
          retrieved: Math.max(candidates.length, evidence.length),
          selected: snapshot.evidence.length,
          sourceCount: sourceIds.length,
          limited:
            (candidates[0]?.total ?? 0) > snapshot.evidence.length ||
            snapshot.contexts.length < contexts.length ||
            snapshot.relations.length < relations.length,
          vector: vectorState,
          signals: [
            ...["text", "title", "concept", "note", "entity", "relation"].filter((key) =>
              selected.some((c) => Number(c[key]) > 0)
            ),
            ...(vectors.length ? ["vector"] : [])
          ],
          stale: false
        },
        model: profile.modelId,
        promptFingerprint: promptFingerprint(
          ["consultation.knowledge"],
          snapshot.promptPin ?? undefined,
          profile.provider
        )
      }
    };
  }
  async generate(
    snapshot: ConsultationSnapshot,
    question: string,
    signal: AbortSignal,
    hooks: AskHooks = {}
  ) {
    return withPromptPin(snapshot.promptPin, async () => {
      try {
        return await this.generatePinned(snapshot, question, signal, hooks);
      } catch (error) {
        if (String(error).includes("errors.ai.contextWindowLimit"))
          throw new Error("consultation.errors.context");
        throw error;
      }
    });
  }
  private async generatePinned(
    snapshot: ConsultationSnapshot,
    question: string,
    signal: AbortSignal,
    hooks: AskHooks
  ) {
    const { contentLanguage: language, profile, sourceIds } = snapshot;
    const base = consultationPrompt(snapshot, question);
    if (!consultationFits(snapshot, question)) throw new Error("consultation.errors.context");
    const auditIds: string[] = [];
    // Text reaches the hook as the runtime writes it; a hook that throws never ends the Ask.
    const onTextDelta = hooks.onText
      ? (event: AiTextDelta) => {
          try {
            hooks.onText?.(event);
          } catch {
            // A listener's failure is not the answer's.
          }
        }
      : undefined;
    let called = 0;
    hooks.onStatus?.("answering");
    let answer: ReturnType<typeof parseConsultationAnswer> | null = null,
      inputTokens: number | null = 0,
      outputTokens: number | null = 0,
      costEstimate: number | null = 0,
      waited = false;
    for (let attempt = 0; attempt < 2 && !answer; attempt++) {
      signal.throwIfAborted();
      await this.fresh(snapshot, signal);
      const prompt = joinPrompts(base, attempt ? renderPrompt("consultation.repair") : "");
      const call = () => {
        // Every call after the first writes the answer again: what streamed before is void.
        if (called++ > 0) onTextDelta?.({ kind: "text", delta: "", restart: true });
        return this.options.ai.runOrganizationTask(
          profile,
          prompt,
          {
            sourceItemIds: snapshot.sample ? [] : sourceIds,
            operation: "wiki-consultation",
            stage: "answer",
            origin: "consultation",
            workloadClass: "answer",
            priority: "P0",
            budgetClass: "interactive",
            promptVersion: snapshot.consultationVersion ?? "wiki-answer-v1",
            outputContract: consultationOutputContract,
            contentLanguage: language,
            attempt: attempt + 1,
            // The second call follows an answer that failed validation: a repair for the audit (D35).
            isRepair: attempt > 0,
            ...(onTextDelta ? { onTextDelta } : {})
          },
          signal,
          2048,
          () => this.fresh(snapshot, signal)
        );
      };
      let result: Awaited<ReturnType<typeof call>>;
      try {
        result = await call();
      } catch (error) {
        // The provider's rate limit outlasted the adapter's own retries. A reset that fits the Ask's
        // time is waited out once for the whole Ask (Q2); the failed call stays in the audit as a
        // failed call, and the second one is an ordinary call, not a repair.
        const waitMs = waited ? null : rateLimitWaitMs(error, this.remainingMs(signal));
        if (waitMs === null) throw error;
        waited = true;
        hooks.onStatus?.("waitingForProvider");
        await sleepUnlessAborted(waitMs, signal);
        hooks.onStatus?.("answering");
        result = await call();
      }
      auditIds.push(result.aiTaskRunId);
      inputTokens =
        inputTokens === null || result.inputTokens === undefined
          ? null
          : inputTokens + result.inputTokens;
      outputTokens =
        outputTokens === null || result.outputTokens === undefined
          ? null
          : outputTokens + result.outputTokens;
      costEstimate =
        costEstimate === null || result.costEstimate === undefined
          ? null
          : costEstimate + result.costEstimate;
      signal.throwIfAborted();
      try {
        answer = parseConsultationAnswer(result.output, snapshot, (count) =>
          this.logDroppedLinks(result.aiTaskRunId, attempt + 1, count)
        );
      } catch {
        if (attempt || (inputTokens !== null && inputTokens > 30000))
          throw new Error("consultation.errors.invalid");
      }
    }
    return { answer: answer!, auditIds, inputTokens, outputTokens, costEstimate };
  }
}
