-- The pinned bge-small-zh model emits 512 dimensions. Other models retain exact, dimension-checked search.
ALTER TABLE knowledge_chunks ADD COLUMN start_offset integer, ADD COLUMN end_offset integer,
  ADD CONSTRAINT knowledge_chunk_offsets CHECK (
    (start_offset IS NULL AND end_offset IS NULL) OR
    (start_offset IS NOT NULL AND end_offset IS NOT NULL AND start_offset >= 0 AND end_offset > start_offset)
  );
-- Old chunks need their original source to establish page-relative UTF-16 offsets. Leave them unknown.
CREATE INDEX knowledge_chunks_cosine_512 ON knowledge_chunks USING hnsw
  (((CASE WHEN vector_dims(embedding)=512 THEN embedding END)::vector(512)) vector_cosine_ops)
  WHERE vector_dims(embedding)=512;
CREATE INDEX knowledge_chunks_model_dims ON knowledge_chunks(embedding_model,vector_dims(embedding));

-- Keep identifiers as whole terms even when PostgreSQL's simple text parser splits underscores.
CREATE FUNCTION gongxu_knowledge_terms(source text) RETURNS text[]
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE AS $$
  SELECT ARRAY(SELECT DISTINCT term FROM (
    SELECT unnest(tsvector_to_array(to_tsvector('simple'::regconfig,source))) AS term
    UNION ALL
    SELECT lower(m[1]) FROM regexp_matches(source,'([A-Za-z_][A-Za-z_0-9]{1,127})','g') AS m
  ) terms WHERE length(term) BETWEEN 2 AND 128 ORDER BY term)
$$;
CREATE INDEX knowledge_chunks_terms_gin ON knowledge_chunks USING gin(gongxu_knowledge_terms(content));

