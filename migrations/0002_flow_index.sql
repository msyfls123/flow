-- Flow index for the shared `editor` D1 database.
--
-- `0001_init.sql` is owned by the article editor and has already been applied
-- remotely; do not re-create or modify `articles` / `resources` /
-- `article_resources` here. All objects for this project use the `flow_`
-- prefix so the two applications can share the database safely.
--
-- Only rebuildable list/search metadata lives in D1. Full documents and their
-- version history are stored per-flow in the FlowDO SQLite database.

CREATE TABLE IF NOT EXISTS flow_index (
  id              TEXT PRIMARY KEY,
  owner_id        TEXT NOT NULL,
  owner_email     TEXT,
  title           TEXT NOT NULL DEFAULT '',
  description     TEXT,
  tags            TEXT NOT NULL DEFAULT '[]',
  visibility      TEXT NOT NULL DEFAULT 'private',
  version         INTEGER NOT NULL DEFAULT 1,
  node_count      INTEGER NOT NULL DEFAULT 0,
  edge_count      INTEGER NOT NULL DEFAULT 0,
  thumbnail_key   TEXT,
  last_run_status TEXT,
  last_run_at     INTEGER,
  created_at      INTEGER NOT NULL,
  updated_at      INTEGER NOT NULL,
  deleted_at      INTEGER
);

CREATE INDEX IF NOT EXISTS idx_flow_index_owner_updated
  ON flow_index (owner_id, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_flow_index_updated
  ON flow_index (updated_at DESC);
