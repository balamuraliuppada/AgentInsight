-- Run outside a transaction after embeddings have been populated.
CREATE INDEX CONCURRENTLY IF NOT EXISTS ix_evidence_embeddings_cosine
ON evidence_embeddings USING hnsw (embedding vector_cosine_ops);
