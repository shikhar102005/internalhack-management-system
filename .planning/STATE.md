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

## Backend hardening pass

- Reviewed Fastify route guards, profile provisioning, PostgreSQL policies, concurrent credit writes, and the notification delivery paths.
- Added migrations for restricted Data API access and the hostel outbox retry schedule.
- Restored missing VTOP profile and event columns in fresh installs, aligned Prisma with the existing trigram indexes and UUID defaults, and kept credit usage history when a mess is removed.
- Local verification covers synthetic identities and data. Applying the migrations to the hosted database and validating live provider behavior are separate deployment checks.
- PostgreSQL 17 applied all ten migrations with zero Prisma schema drift. Native permission checks passed. Local load checks completed 160 loopback HTTP reads and 1,280 in-process reads at 32 concurrent clients with zero errors. Twelve simultaneous completion attempts produced one credit transfer. A failed notification insert rolled back the transfer, eight outbox jobs were processed by eight workers, and stream connections cleaned up on disconnect and shutdown.
- The 97-test backend suite, build, type check, Prisma validation, scoped lint, and dependency audits passed. CI now checks a freshly migrated PostgreSQL database for schema drift.

## Production recovery

- Restored the Vercel frontend build from the current source. Split dashboard routes, reduced the initial JavaScript bundle, and added recovery for unavailable browser storage and route-loading failures.
- Deployed the API with Chromium on Railway and configured separate VTOP encryption. Production is on all ten database migrations. The readiness check covers VTOP and the hostel outbox schema.
- Production auth allows exactly `vitstudent.ac.in` and `vit.ac.in`. Public smoke checks verified that the API rejects other domains and generates the expected Google callback.
- Paired the production WhatsApp sender by phone and verified that the saved session survives a deployment. Limited Chromium memory after a renderer was killed in the 1 GB Railway container and added automatic recovery when Chromium stops responding.
- Configured both WhatsApp destinations to use the same approved group for now. The production outbox sent one labeled test message and WhatsApp acknowledged it. Chromium recorded zero out-of-memory kills during this verification.
- Removed a credential file from tracking on the recovery branch and kept credentials out of deployment uploads. Previously exposed credentials require rotation separately.

## Follow-up website repairs

- Styled the route-loading state and kept dashboard controls visible while a module loads. The grid reacts to mobile taps and returns to rest. Reduced-motion mode keeps it static.
- Added browser handoff guidance for Google sign-in in embedded browsers. Verified the public Google account chooser and campus login policy. A real student sign-in remains an account-owner check.
- Kept Events feeds usable when a stored row is malformed and allowed expired campus sessions to refresh. Added Laundry reconnect handling for expired saved sessions and prevented duplicate wash submissions after an ambiguous portal response.
- Updated the WhatsApp sender to a pinned upstream revision that supports the new logged-out WhatsApp Web login page. Verified that the private phone-pairing form is reachable with both destinations still configured.
- Laundry now fetches QR candidates using the student’s portal session and saved wash order, and returns only a decoded QR image. Mobile users get the ongoing grid wave unless reduced motion is enabled.
- Traced a real laundry order to its authenticated Chota Dhobi confirmation page, where the provider embeds an image from QRServer. The API now retrieves that exact endpoint without forwarding portal session data.
- Reproduced both hostel group membership failures for a saved Indian mobile number with a domestic trunk prefix. The API normalizes saved numbers before checking membership and retries only the read-only lookup after a transient sender failure.
- Switched the linked WhatsApp sender to the lighter Chromium headless shell after renderer crashes on the 1 GB Railway service. Live checks confirmed a scannable QR for the reported wash and successful membership lookups for both configured hostel destinations.
- Traced a failed maintenance photo to the WhatsApp media path after the signed JPEG downloaded successfully. Enabled browser image preparation, extended the outbox deadline for photo uploads, and wait for WhatsApp’s media send result before reporting success.
- Retried only the approved maintenance photo ticket. The production outbox recorded `SENT`, and WhatsApp reported one matching image with delivery acknowledgement.
- Scoped dining bill OCR to priced receipt rows and separated printed totals, balances, and dates. The dashboard clears unread fields on each scan and asks for review before a deduction. Verified scan, deduction, meal history, and Page Log together using a test receipt and account fixture.

---
*Last updated: 2026-12-11*
