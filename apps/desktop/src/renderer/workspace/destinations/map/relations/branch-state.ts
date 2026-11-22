import type { BranchCursorItem, BranchModel, TopicLineFilter } from "./branch-model";

/**
 * What the person has chosen in the Grafo, held by the lens beside the model (V2): a note or a
 * connection, one in the readout, a kind or the suggestions, a topic. A model read again may no
 * longer hold any of them.
 */
export interface PictureState {
  selected: BranchCursorItem | null;
  hovered: BranchCursorItem | null;
  filter: TopicLineFilter | null;
  topic: string | null;
  hoveredTopic: string | null;
}

/** What one Esc undoes, in this order (V7): the chosen or pointed note or connection, the pressed kind or suggestions, the open topic's notes, the chosen topic; nothing else. */
export type EscapeStep = "selection" | "filter" | "drill" | "topic";

/**
 * The one thing an Esc undoes on the Grafo, or null when there is nothing to undo: the key is then
 * never swallowed, so it reaches the layer around the lens (the full window closes on it).
 */
export function escapeStep(state: PictureState & { drilled: boolean }): EscapeStep | null {
  // What the pointer is over is not a choice: an Esc never waits on it.
  if (state.selected !== null) return "selection";
  if (state.filter !== null) return "filter";
  if (state.drilled) return "drill";
  if (state.topic !== null) return "topic";
  return null;
}

/** Whether a note or a connection is still in the model. */
function itemHeld(item: BranchCursorItem | null, model: BranchModel): boolean {
  if (item === null) return true;
  return item.type === "node"
    ? model.nodes.some((node) => node.id === item.id)
    : model.edges.some((edge) => edge.id === item.id);
}

/**
 * The state a model read again keeps: a choice the new model still holds stays as it was, a choice
 * it no longer holds (a note moved out of the branch, a kind no longer drawn, a topic gone) is
 * dropped, so nothing on screen points at what is not there. The same object when nothing changes.
 */
export function survivingPicture(state: PictureState, model: BranchModel): PictureState {
  const filterHeld =
    state.filter === null ||
    (state.filter.type === "suggested"
      ? model.hasSuggestions
      : model.stances.some((stance) => stance === state.filter?.key));
  const topicHeld = (id: string | null) =>
    id === null || model.groups.some((group) => group.id === id);
  const next: PictureState = {
    selected: itemHeld(state.selected, model) ? state.selected : null,
    hovered: itemHeld(state.hovered, model) ? state.hovered : null,
    filter: filterHeld ? state.filter : null,
    topic: topicHeld(state.topic) ? state.topic : null,
    hoveredTopic: topicHeld(state.hoveredTopic) ? state.hoveredTopic : null
  };
  const same =
    next.selected === state.selected &&
    next.hovered === state.hovered &&
    next.filter === state.filter &&
    next.topic === state.topic &&
    next.hoveredTopic === state.hoveredTopic;
  return same ? state : next;
}
