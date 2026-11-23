import { useState } from "react";
import type { Translator } from "@app/i18n";

import { Button } from "./ui/button";
import { EmptyState } from "./ui/empty-state";
import { ErrorState } from "./ui/error-state";
import { LoadingState, SkeletonRows } from "./ui/skeleton";
import { galleryFrame, useGalleryLoad } from "./ui/use-gallery-load";
import { NoteLeaveDialog } from "./note-page/NoteLeaveDialog";
import { FakeTopics, id, noteLeaf } from "./topics/topic-fixtures";
import { TopicMoveDialog } from "./topics/ops/TopicMoveDialog";
import { TopicNameDialog } from "./topics/ops/TopicNameDialog";
import { TopicPickerController } from "./topics/ops/topic-picker";

const root = id(1);
const topics = new FakeTopics({
  rootId: root,
  topics: [
    { id: root, parentId: null, title: null, children: [id(2), id(3), id(4)] },
    {
      id: id(2),
      parentId: root,
      title: "Atenção e memória",
      leaves: [noteLeaf(1), noteLeaf(2)],
      children: [id(5)]
    },
    {
      id: id(3),
      parentId: root,
      title: "Aprendizado",
      leaves: [noteLeaf(3), noteLeaf(4), noteLeaf(5), noteLeaf(6)],
      children: []
    },
    {
      id: id(4),
      parentId: root,
      title: "Sono e descanso",
      leaves: [noteLeaf(7), noteLeaf(8)],
      children: []
    },
    {
      id: id(5),
      parentId: id(2),
      title: "Memória de trabalho",
      leaves: [noteLeaf(9), noteLeaf(10), noteLeaf(11)],
      children: []
    }
  ]
});

type Open = "leave" | "name" | "move" | null;

/**
 * The three dialogs that stopped being native `<dialog>` elements (T219, D17), each behind a button so
 * the screens tool opens them with `--interact` (`click:[data-open=leave]`, `name`, `move`): the leave
 * question of an unsaved edit, "New subtopic" and "Move to…". The Obsidian comparison, the fourth, opens
 * from Settings › Integrations. The buttons stand for the topics the move dialog lists: `load` reads their
 * count, and the frame follows that read (loading, failed, none, or the buttons), as the other galleries do.
 */
export function MovedDialogsGallery({
  t,
  load
}: {
  t: Translator;
  load: () => Promise<readonly number[]>;
}) {
  const { state, retry } = useGalleryLoad(load);
  const [open, setOpen] = useState<Open>(null);
  const [picker, setPicker] = useState<TopicPickerController | null>(null);
  const close = () => setOpen(null);
  const show = (next: Exclude<Open, null>) => {
    if (next === "move") setPicker(new TopicPickerController(() => topics.api, id(3)));
    setOpen(next);
  };
  return (
    <div
      data-surface="moved-dialogs"
      data-state={galleryFrame(state)}
      className="grid h-screen content-start gap-4 bg-background p-8 text-foreground"
    >
      <h1 className="m-0 font-reading text-xl font-semibold">Diálogos</h1>
      {state.status === "loading" ? (
        <LoadingState t={t} className="max-w-sm">
          <SkeletonRows rows={1} className="h-12" />
        </LoadingState>
      ) : state.status === "error" ? (
        <ErrorState
          t={t}
          message="Não foi possível carregar os tópicos."
          kept="Os diálogos leem esta lista de tópicos."
          onRetry={retry}
        />
      ) : state.items.length === 0 ? (
        <EmptyState headline="Nenhum tópico ainda" className="max-w-sm">
          Sem tópicos, a pergunta de mover não tem para onde levar uma nota.
        </EmptyState>
      ) : (
        <div className="flex flex-wrap gap-2">
          <Button data-open="leave" onClick={() => show("leave")}>
            Sair da edição
          </Button>
          <Button data-open="name" onClick={() => show("name")}>
            Novo subtópico
          </Button>
          <Button data-open="move" onClick={() => show("move")}>
            Mover para…
          </Button>
        </div>
      )}
      {open === "leave" ? <NoteLeaveDialog t={t} onKeepEditing={close} onDiscard={close} /> : null}
      {open === "name" ? (
        <TopicNameDialog
          t={t}
          parentTitle="Atenção e memória"
          top={false}
          busy={false}
          error={null}
          onSubmit={close}
          onCancel={close}
        />
      ) : null}
      {open === "move" && picker ? (
        <TopicMoveDialog
          t={t}
          mode="move"
          subjectTitle="Aprendizado"
          currentParentId={root}
          picker={picker}
          busy={false}
          error={null}
          onConfirm={close}
          onCancel={close}
        />
      ) : null}
    </div>
  );
}
