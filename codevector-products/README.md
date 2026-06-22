# CodeVector Take-Home — Product Browser

Browse 200,000 products (newest first), filter by category, paginate safely with concurrent writes.

**Live URL**: _[replace after deployment]_  
**Repo**: _[replace with your GitHub URL]_

---

## What I Built

A Node.js/Express REST API backed by PostgreSQL, with a vanilla-JS single-page frontend.

### API Endpoints

| Method | Path | Description |
|--------|------|-------------|
| GET | `/products` | Paginated product list |
| GET | `/categories` | Distinct category list |
| `/products/count` | Total product count (filterable) |
| GET | `/health` | Health check |

#### `/products` query params

| Param | Default | Description |
|-------|---------|-------------|
| `limit` | 20 | Page size (max 100) |
| `cursor` | — | Opaque pagination cursor from previous response |
| `category` | — | Filter by category name |

---

## The Core Design Decision: Cursor-Based Pagination

### Why not `OFFSET`?

`OFFSET`-based pagination (`LIMIT 20 OFFSET 40`) is the intuitive choice but breaks under concurrent writes:

- User is on page 3 (offset 40)
- 50 new products are inserted while they browse
- Their next request (offset 60) now skips 50 rows they never saw → **data loss**
- Or they revisit offset 40 and see products they already saw → **duplicates**

### The solution: `(created_at, id)` composite cursor

The cursor encodes the `created_at` timestamp and `id` of the **last row on the current page**.

```sql
-- Page 1 (no cursor):
SELECT ... FROM products
ORDER BY created_at DESC, id DESC
LIMIT 21

-- Page 2 (cursor from last row of page 1):
SELECT ... FROM products
WHERE (created_at < $cursor_ts OR (created_at = $cursor_ts AND id < $cursor_id))
ORDER BY created_at DESC, id DESC
LIMIT 21
```

This uses a **composite keyset scan**: the B-tree index lets Postgres seek directly to the cursor position in O(log N) time, then read exactly `limit+1` rows forward — no full table scan, no shifting rows.

**Why is this stable under writes?**  
New inserts always have newer timestamps, so they appear *before* the user's current position. They never shift the rows the user is currently paginating through. Deleted or updated rows between pages also don't cause skips, because we're keying by the actual row values, not by a volatile offset.

**Why `id` as the tiebreaker?**  
Multiple products can share the same `created_at` millisecond (especially in bulk inserts). Without the `id` tiebreaker, the cursor would be ambiguous and rows could be skipped or repeated.

---

## Database: PostgreSQL

Chosen because:
1. The composite index `(category, created_at DESC, id DESC)` perfectly supports both the filtered and unfiltered cursor query with a single index scan.
2. `unnest()` bulk insert makes seeding 200k rows fast (one network round-trip).
3. Free tiers on Neon/Supabase are production-grade Postgres.

---

## Seed Script

```bash
cd backend && node setup-db.js   # create table + indexes
node ../scripts/seed.js          # insert 200,000 products
```

The seed script **does not loop 200k individual INSERT calls**. Instead it builds in-memory arrays for all columns and sends a single:

```sql
INSERT INTO products (name, category, price, created_at, updated_at)
SELECT * FROM unnest($1::text[], $2::text[], $3::numeric[], $4::timestamptz[], $5::timestamptz[])
```

This is a single TCP round-trip. On Neon/Supabase it runs in ~3–5 seconds.

---

## Indexes

```sql
-- Full-table scan (no category filter)
CREATE INDEX idx_products_created_id
  ON products (created_at DESC, id DESC);

-- Per-category scan (category filter active)
CREATE INDEX idx_products_category_created_id
  ON products (category, created_at DESC, id DESC);
```

Both indexes support the cursor `WHERE` clause as a **range scan** starting at the cursor position, so Postgres never reads more than `limit+1` rows from the index — stays fast at any dataset size.

---

## How to Run Locally

```bash
# 1. Clone
git clone <repo-url>

# 2. Set up backend
cd backend
cp .env.example .env
# Edit .env: add your DATABASE_URL (Neon/Supabase/local postgres)

npm install
node setup-db.js        # creates table and indexes
node ../scripts/seed.js  # inserts 200k products (~5 sec)
npm start               # runs on :3001
```

Frontend is plain HTML — open `frontend/index.html` directly or serve with any static host.

---

## Deployment

### Backend (Render)
1. Create new Web Service → connect GitHub repo
2. Root: `backend/`, Build: `npm install`, Start: `node index.js`
3. Add `DATABASE_URL` env var from Neon/Supabase

### Database (Neon)
1. Create project at [neon.tech](https://neon.tech)
2. Copy connection string → `DATABASE_URL` in Render env
3. Run `node setup-db.js` + `node ../scripts/seed.js` once

### Frontend (Netlify / GitHub Pages)
1. Edit `API` constant in `frontend/index.html` to your Render URL
2. Drop `frontend/` into Netlify

---

## What I'd Improve With More Time

1. **Bi-directional cursor pagination** — current stack-based back-navigation works but stores cursor history client-side; a `prev_cursor` in the response would be cleaner.
2. **Search** — full-text search on `name` with a `tsvector` index.
3. **Sorting options** — sort by price asc/desc in addition to newest-first (requires different cursor fields).
4. **Connection pooling** — use PgBouncer in front of Postgres for high concurrency.
5. **Rate limiting** — add `express-rate-limit` before exposing publicly.
6. **Tests** — integration tests for the cursor edge cases (empty result, single row, concurrent insert during pagination).

---

## How I Used AI

- **Claude** helped me scaffold the Express boilerplate and write the frontend HTML/CSS quickly.
- I designed the cursor pagination logic myself — this is the core of the task and requires understanding, not boilerplate generation.
- Claude suggested using `COPY` for bulk insert; I chose `unnest()` instead as it works within a normal query without needing `COPY` superuser access on hosted Postgres.
- The composite `(category, created_at DESC, id DESC)` index covering both filtered and unfiltered queries was my own addition — the AI initially suggested two separate simpler indexes that would have missed the coverage.

---

## Project Structure

```
codevector-products/
├── backend/
│   ├── index.js       # Express API server
│   ├── setup-db.js    # Creates table + indexes
│   ├── schema.sql     # SQL reference (same as setup-db.js)
│   ├── package.json
│   └── .env.example
├── scripts/
│   └── seed.js        # Bulk-inserts 200,000 products
└── frontend/
    └── index.html     # Vanilla JS single-page app
```
