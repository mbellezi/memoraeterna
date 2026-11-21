import type { ScreenModule } from "../surfaces";
import { ConnectionsTab } from "./connections-tab";
import {
  ContextColumn,
  contextFixtures,
  focusedNote,
  relations,
  t,
  undirectedSuggestion
} from "./context-fixtures";

export const surface = "context-connections";

/** The success scene adds a suggestion with no direction, so both questions a box asks are seen. */
const withUndirected = [...relations, undirectedSuggestion];

export const fixtures: ScreenModule["fixtures"] = {
  success: {
    ...contextFixtures(false),
    "notes.relations": () => ({ items: withUndirected, total: withUndirected.length })
  },
  empty: contextFixtures(true)
};

const noop = () => undefined;

export function render() {
  return (
    <ContextColumn>
      <ConnectionsTab
        t={t}
        address={focusedNote.address}
        kind="note"
        id={focusedNote.id}
        active
        onOpen={noop}
        onTab={noop}
        onLink={noop}
      />
    </ContextColumn>
  );
}
