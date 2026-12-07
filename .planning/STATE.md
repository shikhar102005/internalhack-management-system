# Project State

## Current Position
**Phase:** 4 — Verification, Live Supabase DB & Ship (Complete)
**Status:** Verified & Ready (live Supabase DB migrated & seeded, Storage bucket configured, all tests passing)
**Last activity:** 2026-12-07 — Configured `prisma.config.ts` seed command, deployed migrations `0001_init` & `0002_supabase_extensions` to Supabase PostgreSQL, seeded VIT data, created `campus-media` bucket, and verified all modules end-to-end against live Supabase Auth/DB/Storage.

## Key Decisions

| Decision | Phase | Source | Rationale |
|----------|-------|--------|-----------|
| Backend API + DB + Seed + Swagger | Init | User | Standalone backend ready for any frontend |
| Hosted Supabase PostgreSQL | Init | User | Relational ACID + `pg_trgm` + Storage + Realtime |
| TypeScript + Fastify v5 + Prisma 7 + Zod | Init | User | Type-safe validation + auto-generated OpenAPI |
| Supabase Auth (`jose` ES256 JWKS + HS256) | Init | User | Managed auth verified cleanly in Fastify |
| Notification + Chat Mess Credit flow | Init | User | College does not permit direct credit transfer |
| Remove Hostel module & Shuttle Tracking | Init | User | Explicitly removed per proposal review notes |
| 2-Tier Requirement-First Notifications | Init | User | Active user requirements rank before module priority |

### Blockers/Concerns
- None. Live `.env` Supabase PostgreSQL (`DATABASE_URL`, `DIRECT_URL`), Auth (`SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, ES256 JWKS), Realtime (`supabase_realtime`), and Storage (`campus-media`) are connected and verified.

---
*Last updated: 2026-12-07*
