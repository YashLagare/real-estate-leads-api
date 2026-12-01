# Real Estate Leads API

A REST API built with **Next.js (App Router + TypeScript)** and **Supabase (PostgreSQL)** for capturing, deduplicating, filtering, and managing Greater Toronto Area real estate leads across website forms, social ads, phone inquiries, and referrals.

---

## Local Setup & Running Tests

### 1. Prerequisites
- Node.js 20+ and npm
- A free [Supabase](https://supabase.com/) project

### 2. Database Setup
Run the SQL migration in [`supabase/migrations/001_create_leads.sql`](supabase/migrations/001_create_leads.sql) inside your Supabase **SQL Editor** (or via the Supabase CLI). It creates:
- `public.leads` and `public.lead_notes` tables with constraints and indexes
- `set_updated_at` trigger on `leads`
- Row Level Security (RLS) enabled with no public `anon` policies
- `create_or_merge_lead(...)` PostgreSQL RPC for atomic deduplication

### 3. Environment Variables
Copy `.env.example` to `.env.local` and fill in your credentials:

```bash
cp .env.example .env.local
```

```env
SUPABASE_URL=https://your-project-ref.supabase.co
SUPABASE_SERVICE_ROLE_KEY=your-supabase-service-role-key
API_KEY=your-secret-api-key
```

> **Security:** Never commit `.env.local` or expose `SUPABASE_SERVICE_ROLE_KEY` or `API_KEY` in client code.

### 4. Install, Run & Test
```bash
npm install
npm run dev        # Starts API locally at http://localhost:3000
npm test           # Runs Vitest suite (auth, phone, status, endpoints)
npm run typecheck  # Runs TypeScript type checking
npm run build      # Verifies production Next.js build
```

---

## API Reference

All `/api/leads` endpoints require the `x-api-key` header.  
Unauthenticated check: `GET /api/health` returns `{ "status": "ok" }`.

### 1. Create (or Deduplicate) a Lead — `POST /api/leads`
```bash
curl -X POST http://localhost:3000/api/leads \
  -H "Content-Type: application/json" \
  -H "x-api-key: YOUR_API_KEY" \
  -d '{
    "name": "Samira Patel",
    "phone": "(416) 555-0199",
    "email": "samira@example.ca",
    "source": "website",
    "budget": 950000,
    "looking_for": "3-bed detached in Brampton",
    "notes": "Prefers evening calls"
  }'
```
- **201 Created** (new lead) / **200 OK** (duplicate phone merged):
```json
{
  "data": {
    "id": "8e4c1d9e-9c12-4c22-8f8a-0f1b61d1c101",
    "name": "Samira Patel",
    "phone": "+14165550199",
    "email": "samira@example.ca",
    "source": "website",
    "budget": 950000,
    "looking_for": "3-bed detached in Brampton",
    "status": "new",
    "notes": [
      {
        "id": "5c14f0d1-62b1-4a91-9b30-2a1d1f9b9001",
        "content": "Prefers evening calls",
        "created_at": "2026-12-01T13:30:00.000Z"
      }
    ],
    "created_at": "2026-12-01T13:30:00.000Z",
    "updated_at": "2026-12-01T13:30:00.000Z"
  },
  "duplicate": false
}
```

### 2. List Leads — `GET /api/leads`
Supports filtering by `status` and `source`, plus pagination (`page`, `limit`, default `20`, max `100`):
```bash
curl "http://localhost:3000/api/leads?status=new&source=website&page=1&limit=20" \
  -H "x-api-key: YOUR_API_KEY"
```
- **200 OK**:
```json
{
  "data": [ /* array of leads */ ],
  "pagination": {
    "page": 1,
    "limit": 20,
    "total": 1,
    "totalPages": 1,
    "hasNextPage": false,
    "hasPrevPage": false
  }
}
```

### 3. Get Single Lead — `GET /api/leads/:id`
```bash
curl http://localhost:3000/api/leads/8e4c1d9e-9c12-4c22-8f8a-0f1b61d1c101 \
  -H "x-api-key: YOUR_API_KEY"
```
- **200 OK** returns `{ "data": { ...lead } }`. Invalid UUIDs return `400`; unknown IDs return `404`.

### 4. Update Status and/or Add Note — `PATCH /api/leads/:id`
Supports updating `status`, adding a `note` without changing status, or both:
```bash
curl -X PATCH http://localhost:3000/api/leads/8e4c1d9e-9c12-4c22-8f8a-0f1b61d1c101 \
  -H "Content-Type: application/json" \
  -H "x-api-key: YOUR_API_KEY" \
  -d '{
    "status": "contacted",
    "note": "Spoke for 10 mins; sending listings in Brampton West"
  }'
```
- **200 OK** returns `{ "data": { ...updatedLead } }`.
- **422 Unprocessable Entity** if the status transition is disallowed (returned before any DB mutation so `updated_at` stays untouched).

---

## Assumptions & Design Decisions

- **Canadian Phone Validation & Normalization:** Uses `libphonenumber-js` (`parsePhoneNumberFromString(input, "CA")`) and requires `isValid()` and `country === "CA"`. This accepts messy local/international formats (`(416) 555-0199`, `416-555-0199`, `+1 416 555 0199`, `14165550199`) while rejecting non-Canadian NANP numbers (e.g., US `212-555-0199`), normalizing every stored number to E.164 (`+1XXXXXXXXXX`).
- **Duplicate Leads (`200 OK` Atomic Merge):** Phone number is the primary unique identifier (`leads.phone` `UNIQUE`). Instead of rejecting duplicate form/ad submissions with `409`, `POST /api/leads` calls the `create_or_merge_lead` PostgreSQL RPC (`INSERT ... ON CONFLICT (phone) DO UPDATE`). Concurrent submissions are serialized at the row lock level, previously `null` optional fields (`email`, `budget`, `looking_for`) are backfilled via `COALESCE` without overwriting existing data, and an audit note (`"Duplicate inquiry received from <source>"`) is written in the **same transaction** so no partial merge can occur.
- **Notes Data Model:** Rather than overwriting a single `notes` text column, notes are stored in a separate append-only `lead_notes` table (`lead_id` FK `ON DELETE CASCADE`). In API responses, `notes` is returned as a chronological array of `{ id, content, created_at }` records so agents retain full history.
- **Status Transitions:** Every lead starts as `new` (client-supplied `status` on `POST` is rejected with `400`). Allowed transitions:
  - `new` → `contacted`, `qualified`, `closed_lost`
  - `contacted` → `qualified`, `closed_won`, `closed_lost`
  - `qualified` → `closed_won`, `closed_lost`
  - `closed_lost` → `contacted` (re-engagement)
  - `closed_won` → *(terminal)*
  Invalid transitions return `422` with `allowed_transitions` before touching the database.
- **Authentication & Errors:** All `/api/leads` endpoints validate `x-api-key` by hashing both values with SHA-256 and comparing fixed 32-byte digests via `crypto.timingSafeEqual` (preventing length-mismatch errors). All failures use a consistent `{ "error": { "code", "message", "details?" } }` envelope (`400`, `401`, `404`, `422`, `500`).
- **Pagination at Scale:** `GET /api/leads` enforces `limit <= 100`, sorts by `created_at DESC`, and is backed by composite PostgreSQL indexes on `(status, created_at DESC)`, `(source, created_at DESC)`, and `(status, source, created_at DESC)`.

---

## What Was Skipped / Future Improvements

- **Keyset (cursor) pagination:** Offset pagination works well for thousands of leads; at 100k+ rows, cursor pagination (`created_at, id`) would keep deep pages `O(1)`.
- **Multi-key Auth & Rate Limiting:** Replace the single `API_KEY` env var with hashed per-integration API keys in Supabase (`api_keys` table) plus rate limiting per source.
- **Search & Agent Assignment:** Add `q` search across `name`/`looking_for` (`pg_trgm`) and an `assigned_agent_id` field for multi-agent routing.
- **Live DB Integration Tests:** Current automated tests mock the Supabase client to run fast without external credentials; adding a CI step against a local Supabase instance would verify the PL/pgSQL RPC end-to-end.

---

## AI Tools Note

AI assistance was used for scaffolding Next.js route structure, Zod schemas, and test cases. A few things needed manual correction after reviewing the generated approach:
1. **Phone validation:** A naive NANP regex accepts US numbers (`212-...`) as valid; switched to `libphonenumber-js` with an explicit `country === "CA"` check.
2. **Constant-time auth:** Calling `crypto.timingSafeEqual()` directly on raw header strings throws `RangeError` when key lengths differ; fixed by hashing both strings with SHA-256 to 32-byte digests first.
3. **Duplicate race condition:** A naive app-level `SELECT` then `INSERT`/`UPDATE` can race under concurrent webhooks or leave partial state if saving the audit note fails; replaced with a single transactional `create_or_merge_lead` PostgreSQL RPC.
