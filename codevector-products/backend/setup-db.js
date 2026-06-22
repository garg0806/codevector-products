// setup-db.js — creates the products table and indexes
require("dotenv").config();
const { Pool } = require("pg");

if (!process.env.DATABASE_URL) {
  console.error(
    "Missing DATABASE_URL. Copy backend/.env.example to backend/.env and set DATABASE_URL."
  );
  process.exit(1);
}

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.DATABASE_URL?.includes("neon") || process.env.DATABASE_URL?.includes("supabase")
    ? { rejectUnauthorized: false }
    : false,
});

async function setup() {
  console.log("Creating table and indexes…");

  await pool.query(`
    CREATE TABLE IF NOT EXISTS products (
      id          BIGSERIAL PRIMARY KEY,
      name        TEXT           NOT NULL,
      category    TEXT           NOT NULL,
      price       NUMERIC(10, 2) NOT NULL,
      created_at  TIMESTAMPTZ    NOT NULL DEFAULT NOW(),
      updated_at  TIMESTAMPTZ    NOT NULL DEFAULT NOW()
    )
  `);

  // Index for full-table scan (newest first, no category filter)
  await pool.query(`
    CREATE INDEX IF NOT EXISTS idx_products_created_id
      ON products (created_at DESC, id DESC)
  `);

  // Index for per-category scan (category filter + newest first)
  await pool.query(`
    CREATE INDEX IF NOT EXISTS idx_products_category_created_id
      ON products (category, created_at DESC, id DESC)
  `);

  console.log("Schema ready.");
  await pool.end();
}

setup().catch((err) => {
  console.error("Setup failed:", err);
  process.exit(1);
});
