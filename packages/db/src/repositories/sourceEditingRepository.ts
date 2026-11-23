import { sanitizeStoredValue } from "@app/domain";

import type { PgPool, PgClient } from "../client.js";
import { createDocumentRepository } from "./documentRepository.js";
import { sourceLockRefusal } from "./ingestionRunRepository.js";
import { createSourceItemRepository, markAncestorSummariesStale } from "./sourceItemRepository.js";
import type { JsonObject } from "./types.js";

/** Save an editorial revision without replacing chunks or their reviewed evidence. */
export function createSourceEditingRepository(pool: PgPool) {
  return {
    async save(
      rawInput: {
        sourceItemId: string;
        expectedUpdatedAt: string;
        title: string;
        subtitle: string | null;
        language: string;
        sourceUri: string | null;
        descriptor: JsonObject;
        contentOnly?: boolean;
        content?: { documentId: string | null; markdown: string; hash: string };
      },
      transaction?: PgClient
    ) {
      const input = sanitizeStoredValue(rawInput);
      const client = transaction ?? (await pool.connect());
      try {
        if (!transaction) await client.query("begin");
        const locked = await client.query<{ updatedAt: Date }>(
          'select updated_at as "updatedAt" from source_items where id = $1 for update',
          [input.sourceItemId]
        );
        if (locked.rows[0]?.updatedAt.toISOString() !== input.expectedUpdatedAt)
          throw new Error("sourceWorkspace.conflict");
        const active = await client.query(
          "select id from ingestion_runs where source_item_id = $1 and status::text in ('pending', 'running') limit 1",
          [input.sourceItemId]
        );
        if (active.rows.length) throw new Error("sourceWorkspace.processing");
        const sources = createSourceItemRepository(client);
        const documents = createDocumentRepository(client);
        const source = await sources.findById(input.sourceItemId);
        if (!source) throw new Error("errors.common.validationFailed");
        let documentId: string | null = null;
        let contentChanged = false;
        if (input.content) {
          if (!input.content.documentId && (await documents.listBySourceItem(source.id)).length)
            throw new Error("sourceWorkspace.conflict");
          const previous = input.content.documentId
            ? await documents.findById(input.content.documentId)
            : null;
          if (
            input.content.documentId &&
            (!previous ||
              previous.sourceItemId !== source.id ||
              previous.metadata.supersededByDocumentId ||
              previous.metadata.supersessionPendingFor)
          ) {
            throw new Error("sourceWorkspace.conflict");
          }
          contentChanged = !previous || previous.contentHash !== input.content.hash;
          documentId = previous?.id ?? null;
          if (contentChanged) {
            const next = await documents.create({
              sourceItemId: source.id,
              title: input.title,
              language: input.language,
              canonicalMarkdown: input.content.markdown,
              contentHash: input.content.hash,
              metadata: {
                ...previous?.metadata,
                editorialRevision: true,
                supersedesDocumentId: previous?.id ?? null
              }
            });
            documentId = next.id;
            if (previous) {
              // A processed previous text stays current for Ask, search and its notes until a run
              // supersedes it (`completePendingDocumentSupersession`, MNOTES); for the person it
              // is history already (`listHistory`, the Source page), and it can no longer be
              // edited. It counts as processed only when it has passages AND no older text is
              // still waiting for it: an edit whose update never switched (no writer route, a
              // crash) is not the consultable text, the older one is. Otherwise the previous text
              // is superseded at the save and the older one now waits for this text. An import-only
              // re-import goes through here too, so a processed source saved again without
              // processing keeps its old text consultable until an update.
              const consultable = await client.query(
                `select 1 from chunks where document_id = $1
                  and not exists (select 1 from documents waiting
                                   where waiting.source_item_id = $2
                                     and waiting.metadata->>'supersessionPendingFor' = $1::text)
                  limit 1`,
                [previous.id, source.id]
              );
              await documents.update(previous.id, {
                metadata: {
                  ...previous.metadata,
                  ...(consultable.rows.length
                    ? { supersessionPendingFor: next.id }
                    : { supersededByDocumentId: next.id })
                }
              });
              // An older text still waiting for the one replaced here now waits for this one: its
              // update is the one that will make a text consultable in its place.
              if (!consultable.rows.length)
                await client.query(
                  `update documents
                      set metadata = jsonb_set(metadata, '{supersessionPendingFor}', to_jsonb($3::text)),
                          updated_at = now()
                    where source_item_id = $1 and metadata->>'supersessionPendingFor' = $2::text`,
                  [source.id, previous.id, next.id]
                );
              await client.query(
                "update document_revisions set is_current = false where document_id = $1",
                [previous.id]
              );
            }
            await client.query(
              "insert into document_revisions (document_id, revision, is_current, content_hash, reason, metadata) values ($1, 1, true, $2, 'editorial', $3)",
              [next.id, next.contentHash, { supersedesDocumentId: previous?.id ?? null }]
            );
            await client.query(
              "update source_summaries set is_current = false where source_item_id = $1",
              [source.id]
            );
          }
        }
        await sources.update(source.id, {
          title: input.title,
          subtitle: input.subtitle,
          language: input.language,
          sourceUri: input.sourceUri,
          ...(contentChanged ? { contentHash: input.content!.hash } : {}),
          metadata: {
            ...source.metadata,
            ...(!input.contentOnly ? { descriptor: input.descriptor } : {}),
            ...(contentChanged
              ? { contentChangedAt: new Date().toISOString(), summaryStale: true }
              : {})
          }
        });
        for (const document of await documents.listBySourceItem(source.id)) {
          if (document.title !== input.title || document.language !== input.language) {
            await documents.update(document.id, { title: input.title, language: input.language });
          }
        }
        if (!input.contentOnly) {
          // Child links refer to the parent's work: never rename that work when editing a child.
          const descriptor = input.descriptor;
          if (!source.parentSourceItemId) {
            await client.query(
              `update bibliographic_works work set title = $2, subtitle = $3, language = $4,
               creators = $5::jsonb, updated_at = now()
             from source_item_bibliographic_links link where link.source_item_id = $1 and work.id = link.work_id`,
              [
                source.id,
                input.descriptor.publicationTitle ?? input.title,
                input.subtitle,
                input.language,
                JSON.stringify(input.descriptor.creators ?? [])
              ]
            );
            const identifiers = Object.fromEntries(
              ["isbn10", "isbn13", "doi", "issn"].flatMap((key) =>
                typeof descriptor[key] === "string" ? [[key, descriptor[key]]] : []
              )
            );
            await client.query(
              `update bibliographic_works work set identifiers = $2::jsonb
            from source_item_bibliographic_links link where link.source_item_id = $1 and work.id = link.work_id`,
              [source.id, identifiers]
            );
            await client.query(
              `update bibliographic_instances instance set edition = $2, volume = $3, issue = $4,
            publication_date = $5, publisher = $6, isbn = $7, issn = $8, doi = $9,
            creators = $10::jsonb, page_count = $11, series = $12, updated_at = now()
            from source_item_bibliographic_links link where link.source_item_id = $1 and instance.id = link.instance_id`,
              [
                source.id,
                descriptor.edition ?? null,
                descriptor.volume ?? null,
                descriptor.issue ?? null,
                descriptor.publicationDate ?? null,
                descriptor.publisher ?? null,
                descriptor.isbn13 ?? descriptor.isbn10 ?? null,
                descriptor.issn ?? null,
                descriptor.doi ?? null,
                JSON.stringify(descriptor.creators ?? []),
                descriptor.pageCount ?? null,
                descriptor.series ?? null
              ]
            );
          }
          const pages = descriptor.pages as { start?: string; end?: string } | undefined;
          await client.query(
            "update source_item_bibliographic_links set pages = $2 where source_item_id = $1",
            [source.id, pages?.start ? `${pages.start}${pages.end ? `-${pages.end}` : ""}` : null]
          );
          const cover = descriptor.cover as { assetId?: string } | undefined;
          if (cover?.assetId) {
            const asset = await client.query(
              `update document_assets set source_item_id = $1, role = 'cover'
            where id = $2 and (source_item_id is null or source_item_id = $1) returning id`,
              [source.id, cover.assetId]
            );
            if (!asset.rows.length) throw new Error("errors.common.validationFailed");
          }
        }
        if (contentChanged && source.parentSourceItemId) {
          await markAncestorSummariesStale(client, source.parentSourceItemId);
        }
        await client.query(
          "update source_items set updated_at=greatest(updated_at,$2::timestamptz+interval '1 millisecond') where id=$1",
          [source.id, input.expectedUpdatedAt]
        );
        if (!transaction) await client.query("commit");
        return { sourceItemId: source.id, documentId, contentChanged };
      } catch (error) {
        if (!transaction) await client.query("rollback").catch(() => undefined);
        // A deadlock with a processing request on this source refuses the save as busy (MNOTES).
        throw sourceLockRefusal(error);
      } finally {
        if (!transaction) client.release();
      }
    }
  };
}
