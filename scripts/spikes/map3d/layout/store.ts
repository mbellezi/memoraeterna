// The stored layout file (§2.2, `layout-<dataset>-<step>.bin`): the polygons, the sites and weights of
// every diagram, the note positions and each "notas diretas" cell's note count at its last placement.
// Format: the ASCII line "map3d-layout/1\n", a little-endian u32 header length, the header (UTF-8 JSON),
// zero padding to a multiple of 8, then the Float64 body the header's offsets point into. The encoding
// is canonical (topics and notes in id order, diagrams in cell order), so equal layouts give equal bytes
// and (b1)/(b3) compare SHA-256 of these bytes.
import { createHash } from "node:crypto";

import type { AtlasLayout, Cell, Diagram, NoteState, TopicState } from "./atlas.js";
import type { Polygon } from "./geometry.js";
import { compareIds } from "./prng.js";

const magic = "map3d-layout/1\n";

type Span = [number, number];

interface StoredDiagram {
  region: Span;
  cells: { key: string; site: number; polygon: Span; sub: StoredDiagram | null }[];
}

interface StoredHeader {
  version: string;
  rootId: string;
  meta: Record<string, unknown>;
  topics: {
    id: string;
    parentId: string | null;
    title: string;
    polygon: Span;
    notesPolygon: Span | null;
    notesAtPlacement: number;
    partition: StoredDiagram;
  }[];
  notes: { ids: string[]; topics: number[]; xy: number };
}

class FloatWriter {
  private chunks: number[] = [];
  push(values: ArrayLike<number>): Span {
    const offset = this.chunks.length;
    for (let i = 0; i < values.length; i += 1) this.chunks.push(values[i] as number);
    return [offset, values.length];
  }
  done(): Float64Array {
    return Float64Array.from(this.chunks);
  }
}

export function serializeLayout(layout: AtlasLayout, meta: Record<string, unknown> = {}): Buffer {
  const writer = new FloatWriter();
  const writeDiagram = (diagram: Diagram): StoredDiagram => ({
    region: writer.push(diagram.region),
    cells: diagram.cells.map((cell) => ({
      key: cell.key,
      site: writer.push([cell.x, cell.y, cell.w])[0],
      polygon: writer.push(cell.polygon),
      sub: cell.sub ? writeDiagram(cell.sub) : null
    }))
  });
  const topicIds = [...layout.topics.keys()].sort(compareIds);
  const topicIndex = new Map(topicIds.map((id, i) => [id, i] as const));
  const topics = topicIds.map((id) => {
    const topic = layout.topics.get(id) as TopicState;
    return {
      id,
      parentId: topic.parentId,
      title: topic.title,
      polygon: writer.push(topic.polygon),
      notesPolygon: topic.notesPolygon ? writer.push(topic.notesPolygon) : null,
      notesAtPlacement: topic.notesAtPlacement,
      partition: writeDiagram(topic.partition)
    };
  });
  const noteIds = [...layout.notes.keys()].sort(compareIds);
  const xy = new Float64Array(2 * noteIds.length);
  const noteTopics = noteIds.map((id, i) => {
    const note = layout.notes.get(id) as NoteState;
    xy[2 * i] = note.x;
    xy[2 * i + 1] = note.y;
    const index = topicIndex.get(note.topicId);
    if (index === undefined) throw new Error(`Note ${id} names a topic that is not in the layout.`);
    return index;
  });
  const header: StoredHeader = {
    version: layout.version,
    rootId: layout.rootId,
    meta,
    topics,
    notes: { ids: noteIds, topics: noteTopics, xy: writer.push(xy)[0] }
  };
  const body = writer.done();
  const headerBytes = Buffer.from(JSON.stringify(header), "utf8");
  const prefix = Buffer.from(magic, "ascii");
  const lengthBytes = Buffer.alloc(4);
  lengthBytes.writeUInt32LE(headerBytes.length, 0);
  const used = prefix.length + 4 + headerBytes.length;
  const padding = Buffer.alloc((8 - (used % 8)) % 8);
  const bodyBytes = Buffer.from(body.buffer, body.byteOffset, body.byteLength);
  return Buffer.concat([prefix, lengthBytes, headerBytes, padding, bodyBytes]);
}

export function deserializeLayout(bytes: Buffer): {
  layout: AtlasLayout;
  meta: Record<string, unknown>;
} {
  const prefix = bytes.subarray(0, magic.length).toString("ascii");
  if (prefix !== magic) throw new Error("Not a map3d stored layout.");
  const headerLength = bytes.readUInt32LE(magic.length);
  const headerStart = magic.length + 4;
  const header = JSON.parse(
    bytes.subarray(headerStart, headerStart + headerLength).toString("utf8")
  ) as StoredHeader;
  const used = headerStart + headerLength;
  const bodyStart = used + ((8 - (used % 8)) % 8);
  const body = new Float64Array(
    bytes.byteLength - bodyStart >= 0 ? (bytes.byteLength - bodyStart) / 8 : 0
  );
  // Copy (the Buffer may not be 8-byte aligned).
  new Uint8Array(body.buffer).set(bytes.subarray(bodyStart));
  const span = ([offset, length]: Span): Polygon => body.slice(offset, offset + length);
  const readDiagram = (stored: StoredDiagram): Diagram => ({
    region: span(stored.region),
    cells: stored.cells.map((cell): Cell => ({
      key: cell.key,
      x: body[cell.site] as number,
      y: body[cell.site + 1] as number,
      w: body[cell.site + 2] as number,
      polygon: span(cell.polygon),
      sub: cell.sub ? readDiagram(cell.sub) : null
    }))
  });
  const topics = new Map<string, TopicState>();
  for (const stored of header.topics) {
    topics.set(stored.id, {
      id: stored.id,
      parentId: stored.parentId,
      title: stored.title,
      polygon: span(stored.polygon),
      partition: readDiagram(stored.partition),
      notesPolygon: stored.notesPolygon ? span(stored.notesPolygon) : null,
      notesAtPlacement: stored.notesAtPlacement,
      directNotes: []
    });
  }
  const notes = new Map<string, NoteState>();
  header.notes.ids.forEach((id, i) => {
    const topicId = (header.topics[header.notes.topics[i] as number] as { id: string }).id;
    notes.set(id, {
      id,
      topicId,
      x: body[header.notes.xy + 2 * i] as number,
      y: body[header.notes.xy + 2 * i + 1] as number
    });
    (topics.get(topicId) as TopicState).directNotes.push(id);
  });
  return {
    layout: { version: header.version, rootId: header.rootId, topics, notes },
    meta: header.meta
  };
}

export function layoutSha256(layout: AtlasLayout): string {
  return createHash("sha256").update(serializeLayout(layout)).digest("hex");
}
