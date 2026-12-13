# Roadmap

## Milestone 1: Production-Grade Backend & Database

### Progress

| Phase | Name | Status | Plans | Date |
|-------|------|--------|-------|------|
| 0 | Project Scaffold & Tooling | Complete | 1 | 2026-12-07 |
| 1 | Prisma 7 Schema, SQL Extensions & VIT Seed | Complete | 1 | 2026-12-07 |
| 2 | Core Infrastructure, Auth, Integration & 2-Tier Notifications | Complete | 1 | 2026-12-07 |
| 3 | All 8 Domain Modules & Algorithms | In progress | 1 | 2026-12-07 |
| 4 | Tests, CI, Documentation & `/graphify` | Complete | 1 | 2026-12-07 |

### Phases

#### Phase 0: Project Scaffold & Tooling
**Goal:** Initialize TypeScript, Fastify v5, Zod, Prisma 7, ESLint, Vitest, and `.env.example`.
- [x] Pin exact dependency versions in `package.json` and install
- [x] Configure `tsconfig.json`, `prisma.config.ts`, `eslint.config.mjs`, `vitest.config.ts`

#### Phase 1: Prisma 7 Schema, SQL Extensions & VIT Seed
**Goal:** Complete PostgreSQL schema for Supabase with `pg_trgm`, Realtime setup, and idempotent VIT seed.
**Requirements:** [R13]
- [x] Author `prisma/schema.prisma` covering all 7 active modules + cross-platform models
- [x] Generate initial SQL migration + `pg_trgm` GIN indexes + Supabase Realtime publication SQL
- [x] Implement `prisma/seed.ts` (PRP/SJT indoor nav graphs, messes, courses, cabs, events, laundry, users)

#### Phase 2: Core Infrastructure, Auth, Integration & 2-Tier Notifications
**Goal:** Build server foundation, Supabase JWT auth + RBAC, VTOP importer, form autofill, and 2-tier notifications.
**Requirements:** [R1, R2, R3]
- [x] Implement env validation, Prisma 7 adapter-pg singleton, Supabase Storage/Auth helper, Swagger UI
- [x] Implement `jose` JWKS/HS256 Auth plugin + RBAC + auth proxy routes
- [x] Implement VTOP JSON/HTML parser + privacy-scoped Form Autofill
- [x] Implement 2-Tier Notification Ranker (Tier 1 active requirements -> Tier 2 user priorities) + SSE stream

#### Phase 3: All 8 Domain Modules & Algorithms
**Goal:** Build and wire REST endpoints and domain algorithms for all 8 modules.
**Requirements:** [R4, R5, R6, R7, R8, R9, R10, R11, R12, R13]
- [x] Module 1: A* cross-floor indoor pathfinder & room search
- [x] Module 2: Mess menus, reviews, queue estimator, notification + chat Mess Credit Marketplace
- [x] Module 3: Lost & Found `pg_trgm`/weighted auto-matcher, Marketplace, Collaborator Finder, Storage URLs
- [x] Module 4: Shared Notes, Study Groups, Timetable Free-Slot Detector + productive suggestions
- [x] Module 5: Cab Fare Comparator + deep-links & static transport routes (no shuttle tracking)
- [x] Module 6: Events (capacity-checked registration), Meetups, Clubs
- [x] Module 7: Hostel cleaning and maintenance requests with durable notification outbox
- [x] Module 8: Laundry status (webhook + manual) & Campus Directory

#### Phase 4: Tests, CI, Documentation & `/graphify`
**Goal:** Verify everything with Vitest, lint, typecheck, build, CI workflow, README, and `/graphify`.
**Requirements:** [R14]
- [x] Write unit tests for all core algorithms and integration tests via Fastify `.inject()`
- [x] Add `.github/workflows/ci.yml` and update `README.md`
- [x] Run `/graphify` across codebase and verify live Supabase DB/Auth/Storage end-to-end

#### Phase 5: Production hardening and integration recovery

- [x] Trace the hosted request loop and the NS and VTOP browser flows.
- [x] Replace timer-based client reads, bound provider work, and add retry-safe Hostel writes.
- [x] Bring student membership verification into Hostel setup and split operator routes from student routes.
- [x] Run the local PostgreSQL migrations, write benchmark, and regression checks.
- [ ] Measure sustained capacity under the target AWS instance, database, and traffic profile.

#### Phase 6: VTOP connection recovery

- [x] Check for an official VTOP sign-in handoff.
- [x] Restore the local browser connector in Academics.
- [x] Import class schedules from an already signed-in VTOP tab into the student's VITSY account.
- [x] Keep live VTOP authorization independent of imported data.

---
*Last updated: 2026-12-12*
