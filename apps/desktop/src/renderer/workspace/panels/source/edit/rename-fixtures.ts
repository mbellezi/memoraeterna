import type { ScreenModule } from "../../../surfaces";
import { uuid } from "../source-panel-fixtures";
import { requestEdit } from "./edit-intent";
import { editFixtures, editedPaper, typedRename } from "./source-edit-fixtures";

const minute = 60_000;
// The version the page opens on was saved half an hour before the first read: one stamp for the
// session and the store, so the two are the same version.
let openedOn: number | null = null;
const stamp = (now: number) => (openedOn ??= now - 30 * minute);

/**
 * The rename (8a): every save refused. The store holds the version the page opened on until the
 * first refusal (E4: the cover and the details show no other title before a conflict is said); a
 * title another window wrote reaches it with the refusal.
 */
export const fixtures: ScreenModule["fixtures"] = editFixtures({
  refuse: true,
  detail: (now) => editedPaper(now, { updatedAt: stamp(now) }),
  newer: (now) =>
    editedPaper(now, { title: "Complete streets in two Andean cities", updatedAt: now - minute })
});

/** Hands the page its session before it mounts (a capture cannot type). */
export function open(): void {
  const now = Date.now();
  requestEdit(uuid(1), typedRename(editedPaper(now, { updatedAt: stamp(now) })));
}
