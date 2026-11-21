-- Rows for `verify-f6-drop.ts` (sidecar mode), written against the schema just before 0068: a row
-- in each table 0068 drops, a non-default value in each column it drops, and the kept rows around
-- them (a source, its document and chunk, two notes, an entity and its mention, an entity only a
-- claim links, a profile with a task). Synthetic values only.
insert into source_items (id, type, title)
  values ('00000000-0000-4000-8000-000000000001', 'Book', 'F6 drop source');
insert into documents (id, source_item_id, title, canonical_markdown, content_hash)
  values ('00000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-000000000001',
          'Document', 'text', 'doc-hash');
insert into chunks (id, document_id, source_item_id, chunk_index, content, content_hash)
  values ('00000000-0000-4000-8000-000000000003', '00000000-0000-4000-8000-000000000002',
          '00000000-0000-4000-8000-000000000001', 0, 'text', 'chunk-hash');
insert into atomic_notes (id, title, body_markdown, idea_statement, created_from_source_item_id,
    evidence_chunk_id, generation_provider, generation_model, generation_runtime,
    generation_prompt_version, generation_key)
  values ('00000000-0000-4000-8000-000000000011', 'Note', 'Body', 'Idea',
          '00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000003',
          'p', 'm', 'local', 'v', 'key-11'),
         ('00000000-0000-4000-8000-000000000012', 'Other note', 'Body', 'Idea',
          '00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000003',
          'p', 'm', 'local', 'v', 'key-12');
insert into entities (id, type, canonical_name, normalized_name, confidence)
  values ('00000000-0000-4000-8000-000000000021', 'Concept', 'Retrieval', 'retrieval', 0.9),
         ('00000000-0000-4000-8000-000000000022', 'Concept', 'Recall', 'recall', 0.7);
insert into entity_mentions (entity_id, source_item_id, chunk_id, surface_text, confidence)
  values ('00000000-0000-4000-8000-000000000021', '00000000-0000-4000-8000-000000000001',
          '00000000-0000-4000-8000-000000000003', 'Retrieval', 0.9);
insert into claims (id, source_item_id, evidence_chunk_id, text, content_hash, confidence)
  values ('00000000-0000-4000-8000-000000000031', '00000000-0000-4000-8000-000000000001',
          '00000000-0000-4000-8000-000000000003', 'A claim extracted before F3.', 'claim-1', 0.9),
         ('00000000-0000-4000-8000-000000000032', '00000000-0000-4000-8000-000000000001',
          '00000000-0000-4000-8000-000000000003', 'Another old claim.', 'claim-2', 0.8);
insert into claim_entity_links (claim_id, entity_id)
  values ('00000000-0000-4000-8000-000000000031', '00000000-0000-4000-8000-000000000021'),
         ('00000000-0000-4000-8000-000000000032', '00000000-0000-4000-8000-000000000022');
insert into atomic_note_source_links (atomic_note_id, source_item_id, chunk_id, claim_id)
  values ('00000000-0000-4000-8000-000000000011', '00000000-0000-4000-8000-000000000001',
          '00000000-0000-4000-8000-000000000003', '00000000-0000-4000-8000-000000000031'),
         ('00000000-0000-4000-8000-000000000012', '00000000-0000-4000-8000-000000000001',
          '00000000-0000-4000-8000-000000000003', null);
insert into ai_profile_sets (id, name, is_default, privacy_mode, output_language)
  values ('00000000-0000-4000-8000-000000000041', 'Writer', true, 'offline_only', 'ui'),
         ('00000000-0000-4000-8000-000000000042', 'Ranker', false, 'allow_remote', 'ui');
insert into ai_profile_tasks (profile_id, task, parameters, fallback_policy)
  values ('00000000-0000-4000-8000-000000000041', 'summarization', '{"maxTokens":256}', 'allow'),
         ('00000000-0000-4000-8000-000000000042', 'class:decide', '{}', 'block');
