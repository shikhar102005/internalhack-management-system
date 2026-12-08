# Requirements

## Overview
Functional and non-functional requirements derived from the IEEE CS Internal Hackathon Track 03 proposal and project review revisions.

## V1 — Must Have

| ID | Requirement | Module | Phase | Status |
|----|-------------|--------|-------|--------|
| R1 | Supabase Auth JWT verification (`ES256` JWKS + `HS256` fallback), auth proxy routes, RBAC | Auth & Core | Phase 2 | Complete |
| R2 | Unified VTOP JSON/HTML timetable & profile importer + privacy-scoped Form Autofill | Cross-Platform Integration | Phase 2 | Complete |
| R3 | 2-Tier Smart Notification Engine (Tier 1 active requirements first, Tier 2 user-set module priority tie-breaker, mute/flag, SSE + Realtime) | Cross-Platform Notifications | Phase 2 | Complete |
| R4 | Indoor Campus Navigation: buildings, floor blueprints, room/cabin search, A* cross-floor routing (`accessible` lift preference) | Module 1: Navigation | Phase 3 | Complete |
| R5 | Mess discovery, menus, dish/mess reviews, rolling queue estimation | Module 2: Dining | Phase 3 | Complete |
| R6 | Mess Credit Marketplace: seller listing alerts, buyer-seller inquiry/message thread, watch subscriptions, deal status history | Module 2: Dining | Phase 3 | Complete |
| R7 | Lost & Found CRUD + automatic cross-matching (`pg_trgm`/weighted score) notifying both users | Module 3: Utilities | Phase 3 | Complete |
| R8 | Campus Marketplace + Collaborator/Teammate Finder + Supabase Storage signed upload URLs | Module 3: Utilities | Phase 3 | Complete |
| R9 | Multi-faculty Shared Notes repository, Study Groups, Timetable Free-Slot Detector + productive suggestions | Module 4: Academics | Phase 3 | Complete |
| R10 | Cab Fare Comparison + deep-link redirects (Uber/Ola/Rapido) & static campus transport routes | Module 5: Transport | Phase 3 | Complete |
| R11 | Campus Events (capacity-checked registration), Meetups, and Club updates | Module 6: Events | Phase 3 | Complete |
| R12 | Laundry status tracking (automated webhook + manual staff/student updates) & Campus Directory | Module 8: Services | Phase 3 | Complete |
| R13 | Hostel cleaning and maintenance requests from authenticated students; durable outbox delivery, retry handling, and caller-scoped request history | Module 7: Hostel | Phase 3 | Planned |
| R14 | Realistic VIT seed data (PRP/SJT maps, messes, courses, cabs, events) & OpenAPI/Swagger UI at `/docs` | Platform DX | Phase 1–3 | Complete |
| R15 | Comprehensive Vitest unit & Fastify `.inject()` integration tests + CI + `/graphify` knowledge graph | Quality & Ship | Phase 4 | Complete |

## Out of Scope
- **Live Shuttle Tracking (Module 5)** — Removed per review feedback.
- **Automated Mess Credit Transfer / Payment Settlement** — Not supported by campus mess system; replaced by alert + buyer-seller chat coordination.

---
*Last updated: 2026-12-07*
