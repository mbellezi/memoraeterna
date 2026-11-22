import { useState } from "react";
import type { Translator } from "@app/i18n";

import { Button } from "./ui/button";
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
 * from Settings › Integrations.
 */
export function MovedDialogsGallery({ t }: { t: Translator }) {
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
      data-state="success"
      className="grid h-screen content-start gap-4 bg-background p-8 text-foreground"
    >
      <h1 className="m-0 font-reading text-xl font-semibold">Diálogos</h1>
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
