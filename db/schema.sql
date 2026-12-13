-- ai-memory schema. Safe to run more than once.
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- array_to_string is only STABLE; tags are plain text, so this wrapper is safe to mark IMMUTABLE.
CREATE OR REPLACE FUNCTION tags_text(text[]) RETURNS text
  LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$ SELECT array_to_string($1, ' ') $$;

CREATE TABLE IF NOT EXISTS memories (
  id          bigserial PRIMARY KEY,
  title       text,                                       -- short name; the note name in Obsidian
  content     text        NOT NULL,
  category    text        NOT NULL DEFAULT 'fact'
              CHECK (category IN ('user','preference','feedback','project','reference','fact')),
  tags        text[]      NOT NULL DEFAULT '{}',
  source      text        NOT NULL DEFAULT 'unknown',     -- which AI tool saved it
  importance  smallint    NOT NULL DEFAULT 3 CHECK (importance BETWEEN 1 AND 5),
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  archived_at timestamptz,                                -- "forget" archives instead of deleting
  search      tsvector GENERATED ALWAYS AS (
                setweight(to_tsvector('english', coalesce(title, '')), 'A') ||
                setweight(to_tsvector('english', content), 'A') ||
                setweight(to_tsvector('simple', tags_text(tags)), 'B')
              ) STORED
);

-- upgrades from earlier versions
ALTER TABLE memories ADD COLUMN IF NOT EXISTS title text;
DO $$
BEGIN
  -- v1.2: titles become searchable (rebuild the generated search column if it predates them)
  IF position('title' IN (
       SELECT pg_get_expr(d.adbin, d.adrelid) FROM pg_attrdef d
         JOIN pg_attribute a ON a.attrelid = d.adrelid AND a.attnum = d.adnum
        WHERE a.attrelid = 'memories'::regclass AND a.attname = 'search')) = 0 THEN
    ALTER TABLE memories DROP COLUMN search;
    ALTER TABLE memories ADD COLUMN search tsvector GENERATED ALWAYS AS (
      setweight(to_tsvector('english', coalesce(title, '')), 'A') ||
      setweight(to_tsvector('english', content), 'A') ||
      setweight(to_tsvector('simple', tags_text(tags)), 'B')
    ) STORED;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS memories_search_idx ON memories USING gin (search);
CREATE INDEX IF NOT EXISTS memories_trgm_idx   ON memories USING gin (content gin_trgm_ops);
CREATE INDEX IF NOT EXISTS memories_tags_idx   ON memories USING gin (tags);
CREATE INDEX IF NOT EXISTS memories_live_idx   ON memories (category, importance DESC) WHERE archived_at IS NULL;
