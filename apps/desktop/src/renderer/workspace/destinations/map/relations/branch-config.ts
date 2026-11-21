/**
 * The Grafo's branch scope in numbers (F6 T214 round 2): the typed configuration its views, labels
 * and layout read, so no rule of the picture is a literal in a component (`RULES.md`: numbers live
 * in typed configuration with tests; `branch-config.test.ts` pins them).
 */

/** A branch with more notes than this opens on the topic view; at or under it, on the notes view. */
export const branchTopicsFirstAbove = 48;

export const branchConfig = {
  topicsFirstAbove: branchTopicsFirstAbove,
  /** The most connected notes of a frame are named at rest, wherever they can be read (B2). */
  hubLabels: 8,
  /** A cut label keeps at least this many words, so no two-word stub stands where a third fits. */
  minCutWords: 3,
  /** Both views fit their content to at least this share of the frame's limiting dimension (A3). */
  fitShare: 0.7,
  /** The topic view's discs: the biggest one's radius as a share of the frame's shorter side, the least in px, and the least radius at which a disc may carry its own name in its middle. */
  disc: { maxShare: 0.13, minPx: 10, insideMinPx: 48 },
  /** Padding kept around the topic view's drawing, in CSS pixels. */
  topicsPadding: 44,
  /** A line between two topics shows its count at its midpoint when the gap between the discs is this long. */
  countMinGapPx: 44,
  /** Zooming out of the notes view past this multiple of its fit crosses to the topic view; zooming in the other way, below this share. */
  crossOut: 1.8
} as const;

/** The camera of one topic's notes: the share of the frame the cluster fills (A2's "Ver as notas deste tópico"). */
export const branchTopicClusterShare = 0.72;
