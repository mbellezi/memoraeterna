import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { resolve, sep } from "node:path";

import { figureNoteHeadPattern } from "./figure-notes.js";
import { sha256 } from "./markdown-normalizer.js";
import type { KeptCrop, MarkdownConversionResult, PreviousCrop } from "./types.js";

/**
 * Reusing a source's crops in its reconversion (F7, the owner's ruling of 12-11, "Reaproveitar
 * descrições"): converting a source's stored original again gives crops byte for byte identical to
 * the ones its text already links (Docling renders the same page region at the same scale and
 * Pillow writes the same PNG). Such a crop is the same picture, table or formula: it keeps its
 * earlier id and row, and the description or formula read the current text gives it, so the writer
 * and the OCR route are asked again only for crops that changed or never had one.
 */

/** A crop row of the source, as the current text links it. */
export interface StoredCrop {
  assetId: string;
  kind: KeptCrop["kind"];
  /** The SHA-256 of the stored file's bytes (hex). */
  sha256: string;
  label: string | null;
  caption: string;
}

/**
 * The crops a source's current text links, each with what the text gives it: a picture's note
 * (the callout right after the paragraph of its link), a formula's LaTeX (the `$$…$$` paragraph
 * right before its "original" link). A crop the text does not link is left out.
 */
export function previousCropsInText(
  markdown: string,
  stored: readonly StoredCrop[]
): PreviousCrop[] {
  const crops: PreviousCrop[] = [];
  for (const crop of stored) {
    const picture = markdown.indexOf(`](memora-asset:${crop.assetId})`);
    const original = markdown.indexOf(`](memora-asset:${crop.assetId} "original")`);
    if (picture < 0 && original < 0) continue;
    crops.push({
      ...crop,
      note: crop.kind === "picture" && picture >= 0 ? noteAfter(markdown, picture) : null,
      latex: crop.kind === "formula" && original >= 0 ? latexBefore(markdown, original) : null
    });
  }
  return crops;
}

/** The figure note after the paragraph that holds a picture's link, as `describeFigures` wrote it. */
function noteAfter(markdown: string, at: number): PreviousCrop["note"] {
  const paragraphEnd = markdown.indexOf("\n\n", at);
  if (paragraphEnd < 0) return null;
  const lines = markdown.slice(paragraphEnd).replace(/^\s+/u, "").split("\n");
  const head = figureNoteHeadPattern.exec(lines[0] ?? "");
  if (!head) return null;
  const paragraphs: string[] = [];
  let current: string[] = [];
  for (const line of lines.slice(1)) {
    if (!line.startsWith(">")) break;
    const body = line.slice(1).trim();
    if (body) {
      current.push(body);
      continue;
    }
    if (current.length > 0) paragraphs.push(current.join(" "));
    current = [];
  }
  if (current.length > 0) paragraphs.push(current.join(" "));
  const text = paragraphs.join("\n\n");
  if (!text) return null;
  return { kind: head[1] === "figure-description" ? "description" : "text", text };
}

/** The LaTeX of the display formula right before a formula's "original" link, else null. */
function latexBefore(markdown: string, at: number): string | null {
  const linkStart = markdown.lastIndexOf("![", at);
  if (linkStart < 0) return null;
  const before = markdown.slice(0, linkStart);
  if (!before.endsWith("\n\n")) return null;
  const paragraph = before.trimEnd();
  if (!paragraph.endsWith("$$")) return null;
  const open = paragraph.lastIndexOf("$$", paragraph.length - 3);
  if (open < 0 || (open > 0 && paragraph[open - 1] !== "\n")) return null;
  const latex = paragraph.slice(open + 2, paragraph.length - 2);
  // An undecoded formula has no `$$`; a blank line inside is two paragraphs, not one formula.
  if (!latex.trim() || latex.includes("\n\n")) return null;
  return latex;
}

/**
 * The SHA-256 of each kept crop's file, by its asset id. Only files inside the conversion's own
 * crop folders are read; any other path gets no hash (and so no reuse).
 */
export async function hashCropFiles(
  crops: readonly KeptCrop[],
  directories: readonly string[]
): Promise<Map<string, string>> {
  const roots = directories.map((directory) => `${resolve(directory)}${sep}`);
  const hashes = new Map<string, string>();
  for (const crop of crops) {
    const path = resolve(crop.imagePath);
    if (!roots.some((root) => path.startsWith(root))) continue;
    try {
      hashes.set(
        crop.assetId,
        createHash("sha256")
          .update(await readFile(path))
          .digest("hex")
      );
    } catch {
      // An unreadable crop is not reused; storing it fails as it did before.
    }
  }
  return hashes;
}

/**
 * Each kept crop that is one of the previous crops again, by the kept crop's asset id: the same
 * kind and the same bytes, and for a picture the same class and caption (what its description was
 * written from besides the image). One previous crop answers for one kept crop at most, in order.
 */
export function matchPreviousCrops(
  kept: readonly KeptCrop[],
  hashes: ReadonlyMap<string, string>,
  previous: readonly PreviousCrop[]
): Map<string, PreviousCrop> {
  const matches = new Map<string, PreviousCrop>();
  const taken = new Set<string>();
  for (const crop of kept) {
    const hash = hashes.get(crop.assetId);
    if (!hash) continue;
    const match = previous.find(
      (candidate) =>
        !taken.has(candidate.assetId) &&
        candidate.kind === crop.kind &&
        candidate.sha256 === hash &&
        (crop.kind !== "picture" ||
          (candidate.label === crop.label && candidate.caption === crop.caption))
    );
    if (!match) continue;
    taken.add(match.assetId);
    matches.set(crop.assetId, match);
  }
  return matches;
}

/** The result with each new crop id linked as the earlier id it stands for, and its hash again. */
export function withPreviousCropIds(
  result: MarkdownConversionResult,
  ids: ReadonlyMap<string, string>
): MarkdownConversionResult {
  if (ids.size === 0) return result;
  // Ids are UUIDs of one length: block offsets stay where they are.
  const markdown = result.markdown.replace(
    /memora-asset:([0-9a-f-]{36})/gu,
    (link, id: string) => `memora-asset:${ids.get(id) ?? id}`
  );
  return { ...result, markdown, contentHash: sha256(markdown) };
}
