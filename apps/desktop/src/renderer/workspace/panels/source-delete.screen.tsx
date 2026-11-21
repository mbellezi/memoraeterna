import { useEffect, useState, useSyncExternalStore } from "react";

import { sourceDetailSchema, type SourceDetail } from "../../../shared/ipc";
import { PanelBodyStand } from "../panel-body-stand";
import { screenTranslator } from "../screen-locale";
import type { ScreenModule } from "../surfaces";
import { Component } from "./source.panel";
import { SourceDeletion } from "./source/source-delete";
import { SourceDeleteDialog } from "./source/source-delete-dialog";
import { deletePlan } from "./source/source-panel-model";
import {
  runningProgress,
  sourceFixture,
  sourceFixtureAddress,
  sourcePanelFixtures
} from "./source/source-panel-fixtures";

export const surface = "source-delete";

const t = screenTranslator();
const noop = () => undefined;

/**
 * The confirmation to delete a source, over the Source panel it was opened from. Its four states:
 * loading (the parts inside the source are still being counted), empty (nothing was made from the
 * source yet: only its text goes), error (the call failed and the dialog stays, with the sentence in
 * place) and success (the counts of an article with notes, connections and three parts).
 *
 * The dialog is its own frame and reports its own state; this module writes neither. The fake
 * `window.app` tells it which scene it is in (`screen.scene`), because the error scene presses the
 * destructive button at once, as the person would, and the call has no answer.
 */
type Scene = "success" | "empty" | "error";

const deleted = {
  deletedSources: 1,
  deletedAtomicNotes: 7,
  deletedFiles: 2,
  failedFiles: 0,
  graphCleanupFailed: false
};

/** The same article with nothing made from it yet: no notes, no connections. */
function untouchedFixture(): SourceDetail {
  return sourceDetailSchema.parse({
    ...sourceFixture(),
    atomicNotes: [],
    relations: [],
    summary: null
  });
}

function fixturesFor(scene: Scene) {
  const panel = sourcePanelFixtures(false);
  const locate = panel["objects.locate"];
  const answers = {
    ...panel,
    // The backdrop panel reads the source's detail whatever the scene; its progress is the live strip.
    "knowledge.getSourceDetail": () => (scene === "empty" ? untouchedFixture() : sourceFixture()),
    // The strip behind the dialog counts the passages the dialog names (the fixture's text has 4).
    "library.sourceProgress": () => {
      const progress = runningProgress();
      const passages = sourceFixture().documents.reduce(
        (total, document) => total + document.chunks.length,
        0
      );
      return {
        ...progress,
        steps: { ...progress.steps, chunks: { state: "done", indexed: passages } }
      };
    },
    "objects.locate": (args: { address: string }) => {
      const located = locate(args);
      return args.address === sourceFixtureAddress
        ? { ...located, counts: { ...located.counts, children: scene === "empty" ? 0 : 3 } }
        : located;
    },
    "screen.scene": scene
  };
  return scene === "error" ? answers : { ...answers, "knowledge.deleteSource": deleted };
}

export const fixtures: ScreenModule["fixtures"] = {
  success: fixturesFor("success"),
  // The empty scene's source has nothing made from it; the panel behind it is the same source.
  empty: { ...fixturesFor("empty"), "library.sourceProgress": () => null },
  // Every call answers but the deletion itself, which rejects: the one failure of the scene.
  error: fixturesFor("error")
};

/** The confirmation, opened on mount; the error scene presses the destructive button once. */
function Confirmation({ scene }: { scene: Scene | null }) {
  const [deletion] = useState(() => new SourceDeletion({ api: () => window.app, onDeleted: noop }));
  const state = useSyncExternalStore(deletion.subscribe, deletion.getSnapshot);
  useEffect(() => {
    const detail = scene === "empty" ? untouchedFixture() : sourceFixture();
    deletion.open(detail.id, deletePlan(detail, scene !== "empty"));
    if (scene === "error") void deletion.proceed();
  }, [deletion, scene]);
  return (
    <SourceDeleteDialog
      t={t}
      snapshot={state}
      onCancel={() => deletion.cancel()}
      onConfirm={() => void deletion.proceed()}
      onAcknowledge={() => deletion.acknowledge()}
    />
  );
}

function SourceDeleteScreen() {
  const [scene, setScene] = useState<Scene | null>(null);
  useEffect(() => {
    let live = true;
    const probe = window.app as unknown as { screen: { scene: () => Promise<Scene> } };
    void probe.screen.scene().then((value) => live && setScene(value), noop);
    return () => {
      live = false;
    };
  }, []);
  return (
    <div className="h-full bg-background">
      <PanelBodyStand>
        <Component
          t={t}
          address={sourceFixtureAddress}
          mode="full"
          active
          onState={noop}
          onPlace={noop}
          onOpen={noop}
        />
      </PanelBodyStand>
      {/* A new scene is a new confirmation: the key remounts it with its own plan. */}
      <Confirmation key={scene ?? "pending"} scene={scene} />
    </div>
  );
}

export function render() {
  return <SourceDeleteScreen />;
}
