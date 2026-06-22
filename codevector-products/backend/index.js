require("dotenv").config();
const express = require("express");
const cors = require("cors");
const { Pool } = require("pg");

const app = express();
app.use(cors());
app.use(express.json());

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  console.error(
    "Missing DATABASE_URL. Create backend/.env from backend/.env.example and set DATABASE_URL."
  );
  process.exit(1);
}

const pool = new Pool({
  connectionString,
  ssl: connectionString?.includes("neon") || connectionString?.includes("supabase")
    ? { rejectUnauthorized: false }
    : false,
});

// GET /products
// Query params:
//   limit      - page size (default 20, max 100)
//   cursor     - opaque cursor string from previous response (base64 encoded JSON)
//   category   - filter by category name (optional)
//   direction  - "next" (default) | "prev"
//
// PAGINATION DESIGN (cursor-based):
// ------------------------------------------------------------
// Problem with OFFSET pagination:
//   If 50 products are inserted while a user is on page 3,
//   OFFSET 60 now skips 10 different products → duplicates / gaps.
//
// Solution: cursor encodes (created_at, id) of the last seen row.
//   We use WHERE (created_at, id) < (cursor_ts, cursor_id)
//   ordered by (created_at DESC, id DESC).
//
//   Because (created_at, id) is stable — new inserts land at the
//   front and never shift rows the user already passed — you get
//   exactly "newest first, no duplicates, no skips" regardless of
//   concurrent writes.
// ------------------------------------------------------------

app.get("/products", async (req, res) => {
  try {
    const limit = Math.min(parseInt(req.query.limit) || 20, 100);
    const category = req.query.category || null;
    const cursorParam = req.query.cursor || null;

    // Decode cursor
    let cursorTs = null;
    let cursorId = null;
    if (cursorParam) {
      try {
        const decoded = JSON.parse(Buffer.from(cursorParam, "base64").toString("utf8"));
        cursorTs = decoded.ts;
        cursorId = decoded.id;
      } catch {
        return res.status(400).json({ error: "Invalid cursor" });
      }
    }

    // Build query
    const conditions = [];
    const values = [];
    let idx = 1;

    if (category) {
      conditions.push(`category = $${idx++}`);
      values.push(category);
    }

    if (cursorTs && cursorId) {
      // Composite comparison: rows strictly before (created_at, id) in DESC order
      // i.e. (created_at < cursorTs) OR (created_at = cursorTs AND id < cursorId)
      conditions.push(
        `(created_at < $${idx} OR (created_at = $${idx} AND id < $${idx + 1}))`
      );
      values.push(cursorTs, cursorId);
      idx += 2;
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";

    // Fetch limit+1 to know if there's a next page
    values.push(limit + 1);
    const query = `
      SELECT id, name, category, price, created_at, updated_at
      FROM products
      ${whereClause}
      ORDER BY created_at DESC, id DESC
      LIMIT $${idx}
    `;

    const result = await pool.query(query, values);
    const rows = result.rows;

    const hasNextPage = rows.length > limit;
    const products = hasNextPage ? rows.slice(0, limit) : rows;

    // Build next cursor from last item
    let nextCursor = null;
    if (hasNextPage && products.length > 0) {
      const last = products[products.length - 1];
      nextCursor = Buffer.from(
        JSON.stringify({ ts: last.created_at.toISOString(), id: last.id })
      ).toString("base64");
    }

    res.json({
      products,
      pagination: {
        limit,
        hasNextPage,
        nextCursor,
        // Current page cursor (for reference / back-button support)
        currentCursor: cursorParam || null,
      },
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Internal server error" });
  }
});

// GET /categories - distinct category list
app.get("/categories", async (req, res) => {
  try {
    const result = await pool.query(
      "SELECT DISTINCT category FROM products ORDER BY category"
    );
    res.json({ categories: result.rows.map((r) => r.category) });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Internal server error" });
  }
});

// GET /products/count - total count (with optional category filter)
app.get("/products/count", async (req, res) => {
  try {
    const category = req.query.category || null;
    let query = "SELECT COUNT(*) FROM products";
    const values = [];
    if (category) {
      query += " WHERE category = $1";
      values.push(category);
    }
    const result = await pool.query(query, values);
    res.json({ count: parseInt(result.rows[0].count) });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Internal server error" });
  }
});

// Health check
app.get("/health", (req, res) => res.json({ status: "ok" }));

const PORT = process.env.PORT || 3001;
app.listen(PORT, () => console.log(`Server running on port ${PORT}`));
