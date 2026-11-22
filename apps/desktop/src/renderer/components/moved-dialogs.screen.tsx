import { useState } from "react";

import { screenTranslator } from "../workspace/screen-locale";
import type { ScreenModule } from "../workspace/surfaces";
import { Button } from "./ui/button";
import { NoteLeaveDialog } from "./note-page/NoteLeaveDialog";
import { FakeTopics, id } from "./topics/topic-fixtures";
import { TopicMoveDialog } from "./topics/ops/TopicMoveDialog";
import { TopicNameDialog } from "./topics/ops/TopicNameDialog";
import { TopicPickerController } from "./topics/ops/topic-picker";

export const surface = "moved-dialogs";

const t = screenTranslator();

/** No data of its own: the dialogs read nothing but what this screen hands them. */
export const fixtures: ScreenModule["fixtures"] = { success: {}, empty: {} };

/** The screen fills the window; the dialogs stand over it. */
export const fullWindow = true;

const root = id(1);
const topics = new FakeTopics({
  rootId: root,
  topics: [
    { id: root, parentId: null, title: null, children: [id(2), id(3), id(4)] },
    { id: id(2), parentId: root, title: "Atenção e memória", children: [id(5)] },
    { id: id(3), parentId: root, title: "Aprendizado", children: [] },
    { id: id(4), parentId: root, title: "Sono e descanso", children: [] },
    { id: id(5), parentId: id(2), title: "Memória de trabalho", children: [] }
  ]
});

type Open = "leave" | "name" | "move" | null;

/**
 * The three dialogs that stopped being native `<dialog>` elements (T219, D17), each behind a button so
 * the screens tool opens them with `--interact` (`click:[data-open=leave]`, `name`, `move`): the leave
 * question of an unsaved edit, "New subtopic" and "Move to…". The Obsidian comparison, the fourth, opens
 * from Settings › Integrations.
 */
function Screen() {
  const [open, setOpen] = useState<Open>(null);
  const [picker, setPicker] = useState<TopicPickerController | null>(null);
  const close = () => setOpen(null);
  const show = (next: Exclude<Open, null>) => {
    if (next === "move") setPicker(new TopicPickerController(() => topics.api, id(3)));
    setOpen(next);
  };
  return (
    <div className="grid h-screen content-start gap-4 bg-background p-8 text-foreground">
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

export function render() {
  return <Screen />;
}
