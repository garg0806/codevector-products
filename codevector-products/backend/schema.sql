-- schema.sql
-- Run this once to set up the products table and indexes.

CREATE TABLE IF NOT EXISTS products (
  id          BIGSERIAL PRIMARY KEY,
  name        TEXT        NOT NULL,
  category    TEXT        NOT NULL,
  price       NUMERIC(10, 2) NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- INDEXES
-- -------
-- The pagination query sorts by (created_at DESC, id DESC) and may filter
-- by category. We create two indexes to cover both cases.

-- 1. Full-table newest-first scan (no category filter)
CREATE INDEX IF NOT EXISTS idx_products_created_id
  ON products (created_at DESC, id DESC);

-- 2. Per-category newest-first scan (category filter active)
CREATE INDEX IF NOT EXISTS idx_products_category_created_id
  ON products (category, created_at DESC, id DESC);

-- Why these indexes?
-- The cursor WHERE clause resolves to a range scan starting from the
-- cursor position in the B-tree, so Postgres reads exactly `limit+1`
-- rows from the index without a sort step.  This stays O(log N + limit)
-- regardless of how large the table grows.
