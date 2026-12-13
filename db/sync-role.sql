-- Least-privilege login for the Obsidian sync: read/write memories, nothing else, no deletes.
-- Create the role first:  neon roles create --name memory_sync
GRANT USAGE ON SCHEMA public TO memory_sync;
GRANT SELECT, INSERT, UPDATE ON memories TO memory_sync;
GRANT USAGE ON SEQUENCE memories_id_seq TO memory_sync;
