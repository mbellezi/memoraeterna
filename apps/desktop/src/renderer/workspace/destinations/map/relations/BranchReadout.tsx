import { CornerDownLeft, Crosshair } from "lucide-react";
import type { Translator } from "@app/i18n";

import { RelationStanceLabel } from "../../../../components/relations/RelationStanceLabel";
import { Button } from "../../../../components/ui/button";
import { StanceGlyph } from "../../../../components/ui/glyphs";
import {
  Readout,
  ReadoutList,
  ReadoutSection,
  formatCount,
  kind as kindScale,
  kindWord,
  type ReadoutRow,
  type RelationKind
} from "../../../../components/viz";
import { relationPhrase } from "../../../../components/viz/dial/dial-model";
import { connectionCountWords } from "../../../../lib/connection-words";
import {
  branchEdgeDescription,
  nodeGroupLabel,
  type BranchCursorItem,
  type BranchModel,
  type BranchNode
} from "./branch-model";
import { kindTotals, noteConnections, suggestedCount } from "./branch-words";

/**
 * The Grafo's inspector readout (F6 D8; design §4.3): what pointing at, or choosing, a note or a
 * relation says, in the panel beside the drawing, never in a card floating over it. With nothing
 * to read it is the branch's overview (the numbers and the kinds drawn, the same as the headline
 * and the table). The pointer writes it, a click or a key chooses; the live region speaks only on
 * a choice (the canvas announces it, A11).
 */

/** A kind's glyph in its hue: the relation hue is on glyphs and words, never on a fill. */
function KindGlyph({ stance, size = 14 }: { stance: RelationKind; size?: number }) {
  return (
    <span style={{ color: kindScale(stance).color }}>
      <StanceGlyph stance={stance} size={size} />
    </span>
  );
}

export interface BranchReadoutProps {
  t: Translator;
  model: BranchModel;
  /** What the pointer is over, or else what is chosen; null for the overview. */
  item: BranchCursorItem | null;
  /** A row of the readout chose a relation or a note. */
  onSelect: (item: BranchCursorItem) => void;
  onOpenNote: (noteId: string) => void;
  /** Centres the dial on a note (the host writes it into the address); absent when it cannot. */
  onCenter?: ((noteId: string) => void) | undefined;
}

export function BranchReadout({
  t,
  model,
  item,
  onSelect,
  onOpenNote,
  onCenter
}: BranchReadoutProps) {
  const label = t("mapRelations.readout.label");
  if (item?.type === "node") {
    const node = model.nodes.find((entry) => entry.id === item.id);
    if (node)
      return (
        <NoteReadout
          t={t}
          model={model}
          node={node}
          onSelect={onSelect}
          onOpenNote={onOpenNote}
          onCenter={onCenter}
        />
      );
  }
  if (item?.type === "edge") {
    const edge = model.edges.find((entry) => entry.id === item.id);
    if (edge) return <RelationReadout t={t} model={model} edgeId={edge.id} onSelect={onSelect} />;
  }
  return <Overview t={t} model={model} label={label} />;
}

function Overview({ t, model, label }: { t: Translator; model: BranchModel; label: string }) {
  const suggestions = suggestedCount(model);
  const totals = kindTotals(model);
  return (
    <Readout
      label={label}
      kicker={t("mapRelations.readout.kicker.overview")}
      title={model.scopeTitle}
      lines={[t("mapRelations.readout.pick")]}
      facts={[
        {
          id: "notes",
          label: t("mapRelations.readout.facts.notes"),
          value: formatCount(t.locale, model.nodes.length)
        },
        {
          id: "connections",
          label: t("mapRelations.readout.facts.connections"),
          value: formatCount(t.locale, model.edges.length - suggestions)
        },
        ...(suggestions > 0
          ? [
              {
                id: "suggestions",
                label: t("mapRelations.readout.facts.suggestions"),
                value: formatCount(t.locale, suggestions)
              }
            ]
          : [])
      ]}
    >
      <ReadoutSection title={t("mapRelations.readout.byKind")}>
        <ReadoutList
          label={t("mapRelations.readout.byKind")}
          rows={totals.map((total): ReadoutRow => ({
            id: total.kind,
            title: kindWord(t, total.kind, total.count),
            lead: <KindGlyph stance={total.kind} size={14} />,
            // The number at the right; the connections and the suggestions, apart, under the name
            // (a narrow panel has no room for both beside it).
            trailing: formatCount(t.locale, total.count),
            ...(total.suggested > 0
              ? { meta: connectionCountWords(t, total.count - total.suggested, total.suggested) }
              : {})
          }))}
        />
      </ReadoutSection>
    </Readout>
  );
}

function NoteReadout({
  t,
  model,
  node,
  onSelect,
  onOpenNote,
  onCenter
}: {
  t: Translator;
  model: BranchModel;
  node: BranchNode;
  onSelect: (item: BranchCursorItem) => void;
  onOpenNote: (noteId: string) => void;
  onCenter: ((noteId: string) => void) | undefined;
}) {
  const connections = noteConnections(model, node.id);
  const suggested = connections.filter((entry) => entry.edge.suggested).length;
  return (
    <Readout
      label={t("mapRelations.readout.label")}
      kicker={t("mapRelations.readout.kicker.note")}
      title={node.title}
      path={[nodeGroupLabel(model, node, t)]}
      lines={[connectionCountWords(t, connections.length - suggested, suggested)]}
      actions={
        <>
          <Button variant="secondary" onClick={() => onOpenNote(node.id)}>
            {t("map.grafo.center.readout.open")}
            <CornerDownLeft aria-hidden="true" />
          </Button>
          {onCenter ? (
            <Button variant="secondary" onClick={() => onCenter(node.id)}>
              <Crosshair aria-hidden="true" />
              {t("map.grafo.center.readout.centre")}
            </Button>
          ) : null}
        </>
      }
    >
      <ReadoutSection
        title={t("mapRelations.readout.connectionsOf")}
        count={formatCount(t.locale, connections.length)}
      >
        <ReadoutList
          label={t("mapRelations.readout.connectionsOf")}
          selectedId={null}
          onSelect={(id) => onSelect({ type: "edge", id })}
          rows={connections.map(({ edge, other, direction, kind }): ReadoutRow => ({
            id: edge.id,
            title: other.title,
            lead: <KindGlyph stance={kind} size={14} />,
            meta: relationPhrase(t, kind, direction),
            ...(edge.suggested ? { trailing: t("mapRelationsTable.suggested") } : {})
          }))}
        />
      </ReadoutSection>
    </Readout>
  );
}

function RelationReadout({
  t,
  model,
  edgeId,
  onSelect
}: {
  t: Translator;
  model: BranchModel;
  edgeId: string;
  onSelect: (item: BranchCursorItem) => void;
}) {
  const edge = model.edges.find((entry) => entry.id === edgeId)!;
  const notes = new Map(model.nodes.map((node) => [node.id, node]));
  const titleOf = (id: string) => notes.get(id)?.title ?? "";
  const row = (id: string, word: string | undefined): ReadoutRow => {
    const node = notes.get(id);
    return {
      id,
      title: titleOf(id),
      ...(node ? { meta: nodeGroupLabel(model, node, t) } : {}),
      ...(word ? { trailing: word } : {})
    };
  };
  return (
    <Readout
      label={t("mapRelations.readout.label")}
      kicker={t("mapRelations.readout.kicker.relation")}
      lines={[]}
    >
      <div className="grid min-w-0 gap-2">
        <RelationStanceLabel
          type={edge.type}
          t={t}
          size={14}
          linked={edge.direction === "unknown"}
        />
        <p className="m-0 text-sm leading-snug text-foreground [overflow-wrap:break-word]">
          {sentenceOf(t, model, edge.id)}
        </p>
      </div>
      <ReadoutSection title={t("mapRelations.readout.notesOf")}>
        <ReadoutList
          label={t("mapRelations.readout.notesOf")}
          selectedId={null}
          onSelect={(id) => onSelect({ type: "node", id })}
          rows={[
            row(edge.from, edge.directed ? t("mapRelationsTable.from") : undefined),
            row(edge.to, edge.directed ? t("mapRelationsTable.to") : undefined)
          ]}
        />
      </ReadoutSection>
    </Readout>
  );
}

function sentenceOf(t: Translator, model: BranchModel, edgeId: string): string {
  const notes = new Map(model.nodes.map((node) => [node.id, node.title]));
  const edge = model.edges.find((entry) => entry.id === edgeId);
  return edge ? branchEdgeDescription(edge, (id) => notes.get(id) ?? "", t) : "";
}
