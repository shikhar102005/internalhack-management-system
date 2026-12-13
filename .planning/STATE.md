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
| Hostel requests and scheduled campus transport | Follow-up | Product requirements | Hostel uses a durable outbox and transport shows the published shuttle schedule |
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

## Phase 5 production hardening

Railway's access logs near the reported incident included 218 Hostel history reads and 194 preflights out of 469 total requests. Hostel now reads history on entry or manual refresh. Provider calls use bounded concurrency and backoff. The [production audit](../docs/production-audit.md) records the repo map, load results, and remaining production checks.

Railway deployed the migration and passed database readiness. Vercel promoted the updated frontend. An isolated Chromium run against the production frontend verified first-use room setup, membership and delivery controls, and zero Hostel requests during two simulated idle minutes with a pending ticket. Live authenticated portal and sender activity still require account-owner verification.

## Phase 6 VTOP connection recovery

VITSY keeps campus Google sign-in and VTOP portal authorization separate. The hosted timetable import parses the selected HTML on-device and saves the normalized schedule in an account-scoped PostgreSQL table. The local connector opens the official VTOP browser window and returns the capture on the original connection request.

Railway applied all 14 migrations and passed readiness. Vercel published the updated import. The hosted browser workflow passed with test data, and the built API passed real PostgreSQL checks for ownership and independent portal status. The local connector response flow passed with a simulated capture.

The credential reconnect follow-up traced a premature fallback to VTOP's Google-backed Submit control. VITSY now clicks the visible portal form once, distinguishes a visible interactive challenge from a normal submit, and allows a blank password to reuse the same student's saved connection. Railway and Vercel deployed the fix. Browser fixtures passed for standard login, saved reconnect, image verification, and interactive verification.

The next reconnect failure produced 503 responses after about 15 seconds. The public VTOP login form exposed the verification image while its submit script was still loading. The connector now waits for the portal script, keeps replacement verification images in the same account-bound flow, and shares clear recovery actions for timeouts or portal-required sign-in. Portal rejections use a separate status from VITSY's own authentication so they cannot trigger a VITSY token refresh and replay a verification submission.

The next follow-up fixed an account mismatch when status loaded during verification. The pending attempt owns the portal and username. The browser submits only its challenge reference and the student's answer. VITSY keeps the original portal image where available and checks that it is current before submitting.

After Railway showed further rejected verifications, the student portal connector returned to the older one-submit behavior. The service fills the username and password once, keeps the original portal form, and ends verification if VTOP rejects the answer or returns to login. It provides an official portal link for recovery and logs the outcome without credentials or codes. Regression checks cover a late status response, cross-account rejection, first-answer success with a fixture, and no automatic replacement after a failed answer.

The next incident separated VITSY sign-in and VTOP verification clearly in the UI. Hosted users can paste a copied VTOP timetable table for preview and account import. Local Chrome capture sends the normalized timetable to the configured VITSY account. Railway per-deployment metrics attributed the reported 481 MiB to overlapping API deployments. The shared API browser now exits after inactivity once all contexts close, and status reads stop extending browser sessions.

The credential connector returned to the original VTOP form sequence from `6e0abb5` and restored the CAPTCHA type 2 notice when VTOP requires Google verification. The password field now has a Show password control and re-masks the value on submit. The account-bound verification, separate timetable import, and browser cleanup continue through their existing paths.

## Hostel WhatsApp device linking

VITSY admins can link the dedicated hostel WhatsApp sender with a QR or phone code from the Hostel page. The API checks the admin role before fetching pairing credentials from the private sender. Device status refreshes on demand. Railway and Vercel deployed the flow, and the hosted browser passed both pairing paths with test data. The production sender has both groups configured and is waiting for the account owner to complete pairing.

The reconnect action now appears inside **Verify WhatsApp**. Project maintainers can give a signed-in operator a time-limited link scoped to QR and phone-code pairing. Hosted checks exercised both methods, keyboard access, the restricted state, and idle behavior. The API tests cover missing sign-in, missing grants, and expired or invalid grants.

A separate, expiring QR-only link opens the live pairing screen directly. The production Railway QR decoded successfully and rendered in an isolated mobile browser on Vercel. Manual refresh reached the sender. Two simulated idle minutes made no QR requests. Linking completes when the operator scans and approves the QR in WhatsApp.

The designated operator can now reconnect the sender directly from the Hostel panel using their normal VITSY sign-in. Railway configuration identifies their verified profile by UUID. The permission covers sender pairing without changing the account's student role. Other student accounts remain blocked.

## API memory and concurrency

Railway's 15:58 IST memory sample combined about 196 MiB from the outgoing API and 466 MiB from the replacement during migration checks and startup. The replacement dropped to about 186 MiB the following minute. OCR now shares one execution slot across Dining and NS and releases its worker after each scan. Portal, laundry, and fare lookups share one Chromium process with a limit of three contexts. The deployment checks migration names and checksums with PostgreSQL and runs Prisma if any migration is pending or the check is inconclusive.

---
*Last updated: 2026-12-13*
