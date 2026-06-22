// seed.js — generates 200,000 products fast using a single bulk INSERT
// via unnest() so we avoid 200k round-trips.
//
// Usage:
//   cd backend && node ../scripts/seed.js
//
// Strategy:
//   Build arrays for each column, then do ONE query:
//     INSERT INTO products (name, category, price, created_at, updated_at)
//     SELECT * FROM unnest($1::text[], $2::text[], $3::numeric[], $4::timestamptz[], $5::timestamptz[])
//   Postgres processes this server-side from a single network transfer.
//   200k rows → ~2–4 seconds vs >5 minutes with individual INSERTs.

const path = require("path");
const { createRequire } = require("module");
const backendRequire = createRequire(path.resolve(__dirname, "../backend/package.json"));

backendRequire("dotenv").config({ path: path.resolve(__dirname, "../backend/.env") });
const { Pool } = backendRequire("pg");

if (!process.env.DATABASE_URL) {
  console.error(
    "Missing DATABASE_URL. Set DATABASE_URL in backend/.env or export it before running seed."
  );
  process.exit(1);
}

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.DATABASE_URL?.includes("neon") || process.env.DATABASE_URL?.includes("supabase")
    ? { rejectUnauthorized: false }
    : false,
});

const TOTAL = 200_000;

const CATEGORIES = [
  "Electronics",
  "Clothing",
  "Books",
  "Home & Garden",
  "Sports",
  "Toys",
  "Beauty",
  "Automotive",
  "Food & Grocery",
  "Office Supplies",
];

const ADJECTIVES = [
  "Premium", "Vintage", "Compact", "Deluxe", "Portable", "Smart",
  "Eco", "Pro", "Ultra", "Slim", "Robust", "Mini", "Classic", "Turbo",
];

const NOUNS = [
  "Widget", "Gadget", "Gizmo", "Device", "Tool", "Kit", "Set",
  "Pack", "Bundle", "System", "Unit", "Module", "Panel", "Station",
];

function randomItem(arr) {
  return arr[Math.floor(Math.random() * arr.length)];
}

function randomPrice() {
  // Price between 1.00 and 9999.99
  return (Math.random() * 9998 + 1).toFixed(2);
}

function randomDate(startMs, endMs) {
  return new Date(startMs + Math.random() * (endMs - startMs));
}

async function seed() {
  console.time("seed");

  const now = Date.now();
  const twoYearsAgo = now - 2 * 365 * 24 * 60 * 60 * 1000;

  // Build column arrays
  const names      = new Array(TOTAL);
  const categories = new Array(TOTAL);
  const prices     = new Array(TOTAL);
  const createdAts = new Array(TOTAL);
  const updatedAts = new Array(TOTAL);

  for (let i = 0; i < TOTAL; i++) {
    const adj  = randomItem(ADJECTIVES);
    const noun = randomItem(NOUNS);
    const num  = Math.floor(Math.random() * 9000) + 1000; // 4-digit suffix
    names[i]      = `${adj} ${noun} ${num}`;
    categories[i] = randomItem(CATEGORIES);
    prices[i]     = randomPrice();
    const created = randomDate(twoYearsAgo, now);
    // updated_at is always >= created_at
    const updated = randomDate(created.getTime(), now);
    createdAts[i] = created.toISOString();
    updatedAts[i] = updated.toISOString();
  }

  console.log(`Built ${TOTAL} rows in memory, inserting…`);

  // Single bulk INSERT via unnest — one network round-trip
  await pool.query(
    `INSERT INTO products (name, category, price, created_at, updated_at)
     SELECT * FROM unnest(
       $1::text[],
       $2::text[],
       $3::numeric[],
       $4::timestamptz[],
       $5::timestamptz[]
     )`,
    [names, categories, prices, createdAts, updatedAts]
  );

  const countResult = await pool.query("SELECT COUNT(*) FROM products");
  console.log(`Total rows in table: ${countResult.rows[0].count}`);
  console.timeEnd("seed");
  await pool.end();
}

seed().catch((err) => {
  console.error("Seed failed:", err);
  process.exit(1);
});
