/**
 * The inputs of a structure reading, built the same way by the import lab (`propose`) and by the
 * app (the structure review's "model reading"): the document's native navigation in the neutral
 * shape `buildStructureEvidence` reads, placed in the Markdown where the detector's own readers
 * placed it, then the evidence and the sheet. Pure; the caller reads the files. Every text here is
 * document text: data, never instructions.
 */
import type { NativeNav } from "./native-navigation.js";
import {
  STRUCTURE_PROPOSAL_LIMITS,
  renderStructureSheet,
  type EvidenceBlock,
  type NativeNavigationEntry,
  type NativeNavigationKind,
  type StructureEvidence,
  type StructureEvidenceInput,
  type StructurePromptMeta,
  type StructurePromptMode,
  type StructureProposalLimits
} from "./proposal.js";
import { pageRunsOfBlocks } from "./page-alignment.js";
import { buildStructureEvidence } from "./proposal-evidence.js";
import { normalizeTitle, titlesMatchExactly, titlesMatchFuzzily } from "./title-match.js";

/** What placing the native navigation reads of a detected division. */
export interface StructureReadingDivision {
  title: string;
  markdownStart?: number | null | undefined;
  evidence?: ReadonlyArray<{ kind: string }> | undefined;
}

/** Evidence kinds the detector gives a division it placed from the native navigation. */
const nativeEvidenceKinds = new Set(["native-navigation", "native-outline"]);
/** Detected divisions looked at past the last match for the next native entry. */
const placementWindow = 60;

/**
 * The native navigation as neutral entries. An entry takes the offset of the detector's division
 * that came from the same navigation entry (same title, in order, within a window past the last
 * match); the rest are left for `buildStructureEvidence` to place by page or by title.
 */
export function nativeNavigationEntries(
  nav: NativeNav | null,
  detected: readonly StructureReadingDivision[]
): { kind: NativeNavigationKind; entries: NativeNavigationEntry[]; placedByDetector: number } {
  if (!nav || "error" in nav) return { kind: "none", entries: [], placedByDetector: 0 };
  let kind: NativeNavigationKind;
  let raw: Array<{ title: string; level: number; page: number | null }>;
  if (nav.format === "pdf") {
    kind = "pdf-outline";
    raw = nav.outline.entries;
  } else {
    const primary = nav.nav?.entries.length ? "nav" : nav.ncx?.entries.length ? "ncx" : null;
    kind = primary === "nav" ? "epub-nav" : primary === "ncx" ? "epub-ncx" : "none";
    raw = (primary ? nav[primary]!.entries : []).map((entry) => ({ ...entry, page: null }));
  }
  if (raw.length === 0) kind = "none";
  const placed = detected
    .filter(
      (division) =>
        typeof division.markdownStart === "number" &&
        division.evidence?.some((evidence) => nativeEvidenceKinds.has(evidence.kind))
    )
    .map((division) => ({ title: normalizeTitle(division.title), start: division.markdownStart! }));
  let cursor = 0;
  let placedByDetector = 0;
  const entries = raw.map((entry): NativeNavigationEntry => {
    const title = normalizeTitle(entry.title);
    const window = placed.slice(cursor, cursor + placementWindow);
    let found = window.findIndex((division) => titlesMatchExactly(title, division.title));
    if (found < 0)
      found = window.findIndex((division) => titlesMatchFuzzily(title, division.title));
    let markdownOffset: number | null = null;
    if (found >= 0) {
      markdownOffset = window[found]!.start;
      cursor += found + 1;
      placedByDetector += 1;
    }
    return { title: entry.title, level: entry.level, markdownOffset, page: entry.page };
  });
  return { kind, entries, placedByDetector };
}

export interface StructureReadingInput {
  markdown: string;
  /**
   * The conversion's blocks (type, text, page), or the page runs a stored draft kept: only their
   * pages are read, at the offsets their text is found in the Markdown (`pageRunsOfBlocks`).
   */
  blocks: readonly EvidenceBlock[];
  /** The navigation as authored (`readNativeNavigation`), or null when the document has none. */
  nav: NativeNav | null;
  /** The detector's divisions: where its readers placed native entries. */
  detected: readonly StructureReadingDivision[];
  meta: StructurePromptMeta;
  /** Default propose. */
  mode?: StructurePromptMode;
  /** Review mode only: the detector's reading, marked on the sheet. */
  review?: StructureEvidenceInput["detected"];
  limits?: Partial<StructureProposalLimits>;
}

export interface StructureReading {
  evidence: StructureEvidence;
  native: { kind: NativeNavigationKind; entries: number; placedByDetector: number };
  /** The sheet in its two parts and whole (`renderStructureSheet`). */
  sheet: { document: string; lines: string; sheet: string };
  /** The page runs the evidence read: `applyStructureProposal` gives its divisions their pages. */
  pages: EvidenceBlock[];
}

/** The evidence and the sheet of one document. */
export function structureReadingEvidence(input: StructureReadingInput): StructureReading {
  const mode = input.mode ?? "propose";
  const native = nativeNavigationEntries(input.nav, input.detected);
  const pages = pageRunsOfBlocks(input.markdown, input.blocks);
  const evidence = buildStructureEvidence({
    markdown: input.markdown,
    blocks: pages,
    native: { kind: native.kind, entries: native.entries },
    ...(mode === "review" && input.review ? { detected: input.review } : {}),
    ...(input.limits ? { limits: input.limits } : {})
  });
  return {
    evidence,
    native: {
      kind: native.kind,
      entries: native.entries.length,
      placedByDetector: native.placedByDetector
    },
    sheet: renderStructureSheet(
      evidence,
      input.meta,
      { ...STRUCTURE_PROPOSAL_LIMITS, ...input.limits },
      mode
    ),
    pages
  };
}
