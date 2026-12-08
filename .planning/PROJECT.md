# VIT Unified Campus Platform (IEEE Huss Huss Huss)

## Vision
A single, student-first backend platform that centralizes everyday campus activities at VIT across seven core domains while keeping existing institutional data unified through VTOP integration and a requirement-first, two-tier notification engine.

## Core Value
Replace fragmented campus apps, WhatsApp maintenance/marketplace chaos, and manual form re-entry with one coherent API and relational database — ensuring zero duplicate data entry, safe buyer-seller coordination, hostel service requests, indoor navigation, and intelligent notification ranking that surfaces active personal requirements before user-configured priority preferences.

## Target Users
- **VIT Students (`STUDENT`)**: Hostel cleaning and maintenance requests, indoor routing, mess discovery & credit marketplace coordination, lost & found, marketplace, collaborators, notes/study groups/timetable free slots, cab fare comparison, events/meetups, laundry & campus directory, form autofill, smart notifications.
- **Club Coordinators (`CLUB_ADMIN`)**: Publishing campus events, tracking capacities/registrations, posting club updates.
- **Campus / Mess / Laundry Staff (`STAFF`)**: Updating mess queue estimations, menus, and laundry facility availability.
- **Platform Administrators (`ADMIN`)**: Managing indoor navigation maps, directory data, and moderation.

## Technical Context
- **Repository Scope** *(User-chosen)*: Standalone Backend API + Database + Seed Data + Swagger/OpenAPI Docs (`TypeScript` + `Fastify v5` + `Prisma 7` + `Zod`).
- **Database & Hosting** *(User-chosen)*: Hosted **Supabase PostgreSQL** (`@prisma/adapter-pg`, `pg_trgm` extension, Supabase Storage for media/notes/blueprints, Supabase Realtime + Fastify SSE).
- **Authentication** *(User-chosen)*: **Supabase Auth** verified in Fastify via `jose` (`ES256` remote JWKS + `HS256` fallback) with PostgreSQL `UserProfile` RBAC sync.
- **VTOP & Cab Adapters** *(User-chosen)*: VTOP JSON/HTML timetable & profile importer + seeded VIT data (respecting CAPTCHA boundaries); heuristic Cab Fare Comparator with deep-links + static campus route schedules.

## Requirements

### Active (v1)
- [ ] Unified Supabase Auth + RBAC (`STUDENT`, `CLUB_ADMIN`, `STAFF`, `ADMIN`)
- [ ] Module 1: Campus Navigation — indoor floor blueprints + cross-floor A* pathfinding (stairs/lifts/accessibility)
- [ ] Module 2: Food & Dining — menus, dish/mess reviews, queue estimation, notification-and-chat Mess Credit Marketplace
- [ ] Module 3: Student Utilities — Lost & Found with `pg_trgm`/weighted auto-matching, Campus Marketplace, Collaborator Finder
- [ ] Module 4: Academics — multi-faculty shared notes, course study groups, timetable free-slot detector + productive suggestions
- [ ] Module 5: Transportation — cab fare comparison + deep-links & static campus route timings *(live shuttle tracking excluded)*
- [ ] Module 6: Events & Communities — event listings, capacity-checked registrations, meetups, club updates
- [ ] Module 7: Hostel — student cleaning and maintenance requests, WhatsApp delivery outbox
- [ ] Module 8: Campus Services — laundry status (automated webhook + manual staff/student updates) & campus directory
- [ ] Cross-Platform: VTOP JSON/HTML import + privacy-scoped Form Autofill
- [ ] Cross-Platform: 2-Tier Smart Notification Engine (Tier 1 active user requirements first, Tier 2 user-set module priorities tie-breaker, SSE + Supabase Realtime)

### Out of Scope
- **Live Shuttle Tracking (Module 5)** — Removed per project review notes.
- **Programmatic Mess Credit Balance Transfers** — College does not permit programmatic credit transfers; handled via listing alerts + buyer-seller messaging thread.
- **VTOP CAPTCHA Bypass / Live Credential Scraping** — Handled safely via VTOP JSON/HTML import + demo seed.

## Key Decisions

| Decision | Source | Rationale | Outcome |
|----------|--------|-----------|---------|
| Standalone Backend API + Swagger Docs | User | Ready for any web/mobile frontend | Locked |
| Hosted Supabase PostgreSQL | User | Full relational ACID + `pg_trgm` + Storage + Realtime without local Docker | Locked |
| TypeScript + Fastify v5 + Prisma 7 + Zod | User | Auto-generated OpenAPI docs, strict type safety, fast routing | Locked |
| Supabase Auth (`jose` JWKS + HS256 fallback) | User | Managed OAuth/email login verified securely in Fastify | Locked |
| VTOP Importer + Cab Deep-Links + Static Routes | User | Reliable hackathon integration without CAPTCHA bypass or commercial cab keys | Locked |
| Notification + Inquiry Thread for Mess Credits | User | College does not allow automated credit transfers | Locked |
| Hostel delivery through a replaceable notification channel | User | Keep WhatsApp group routing outside the API and retain durable request delivery | Locked |
| 2-Tier Notification Engine + Hybrid SSE/Realtime | User | Surface active user requirements before user-set priority tie-breakers | Locked |
| Production-Grade Build + Tests + `/graphify` | User | Full Vitest coverage, realistic VIT seed data, CI, knowledge graph | Locked |

---
*Last updated: 2026-12-07 after initialization*
