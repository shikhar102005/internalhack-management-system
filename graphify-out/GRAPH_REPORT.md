# Graph Report - internalhack-management-system  (2026-12-07)

## Corpus Check
- Corpus is ~25,286 words - fits in a single context window. You may not need a graph.

## Summary
- 374 nodes · 826 edges · 28 communities (26 shown, 2 thin omitted)
- Extraction: 100% EXTRACTED · 0% INFERRED · 0% AMBIGUOUS · INFERRED: 3 edges (avg confidence: 0.95)
- Token cost: 0 input · 0 output

## Community Hubs (Navigation)
- Fastify API & Auth Core
- Prisma Enum Definitions
- VIT Database Seed Script
- Initial SQL Tables & Logs
- HTTP Plugin Dependencies
- TypeScript Compiler Config
- GitHub Actions CI Pipeline
- Academics & Meetups SQL
- ESLint & Dev Tooling
- VTOP Integration & Autofill
- NPM Scripts & Lifecycle
- A* Indoor Pathfinding
- Package Manifest Metadata
- Cab Fare Comparator
- GSD Planning & Architecture
- Mess Menus & Watches SQL
- JWT Auth & Integration Tests
- Trigram Search & Lost/Found
- Navigation Graph SQL
- Buildings & Directory SQL
- Events & Clubs SQL
- Timetable Free-Slot Detector
- Prisma 7 CLI Config
- Mess Credit Coordination SQL
- Collaborators Finder SQL
- Laundry Tracking SQL
- PostgreSQL Driver Adapter
- VTOP & Free-Slot Docs

## God Nodes (most connected - your core abstractions)
1. `getPrisma()` - 43 edges
2. `"user_profiles"` - 29 edges
3. `dispatchNotification()` - 20 edges
4. `createRequireAuth()` - 18 edges
5. `fastify` - 17 edges
6. `buildApp()` - 17 edges
7. `Errors` - 16 edges
8. `fastify-type-provider-zod` - 15 edges
9. `compilerOptions` - 15 edges
10. `scripts` - 14 edges

## Surprising Connections (you probably didn't know these)
- `main()` --calls--> `getPrisma()`  [EXTRACTED]
  prisma/seed.ts → src/lib/prisma.ts
- `Lost & Found Auto-Matcher` --shares_data_with--> `2-Tier Smart Notification Engine`  [INFERRED]
  README.md → .planning/PROJECT.md
- `idx_nav_nodes_searchable_trgm` --indexes--> `"nav_nodes"`  [EXTRACTED]
  prisma/migrations/0002_supabase_extensions/migration.sql → prisma/migrations/0001_init/migration.sql
- `idx_shared_notes_title_trgm` --indexes--> `"shared_notes"`  [EXTRACTED]
  prisma/migrations/0002_supabase_extensions/migration.sql → prisma/migrations/0001_init/migration.sql
- `Campus Indoor Navigation (A* Routing)` --implements--> `VIT Unified Campus Platform`  [EXTRACTED]
  README.md → .planning/PROJECT.md

## Import Cycles
- None detected.

## Hyperedges (group relationships)
- **VIT Cross-Platform Integration & Notification Spine** — readme_vtop_integration, _planning_project_two_tier_notification_engine, _planning_project_mess_credit_coordination, readme_lost_found_auto_matcher [INFERRED 0.85]

## Communities (28 total, 2 thin omitted)

### Community 0 - "Fastify API & Auth Core"
Cohesion: 0.12
Nodes (34): fastify, fastify-type-provider-zod, zod, buildApp(), BuildAppOptions, AppEnv, env, envSchema (+26 more)

### Community 1 - "Prisma Enum Definitions"
Cohesion: 0.14
Nodes (20): getPrisma(), registerAcademicsRoutes(), registerDiningRoutes(), addMessCreditInquiry(), createMessCreditListing(), estimateMessQueue(), resolveQueueSource(), updateMessCreditStatus() (+12 more)

### Community 2 - "VIT Database Seed Script"
Cohesion: 0.10
Nodes (13): ALL_MODULES, main(), classifyNotification(), DEFAULT_MODULE_PRIORITY, NotificationClassification, RankableNotification, RequirementEvaluation, sortRankedNotifications() (+5 more)

### Community 3 - "Initial SQL Tables & Logs"
Cohesion: 0.16
Nodes (19): "cab_fare_query_logs", cab_fare_query_logs_user_id_created_at_idx, "form_autofill_submissions", form_autofill_submissions_user_id_created_at_idx, "form_templates", form_templates_code_key, "lost_found_matches", lost_found_matches_lost_item_id_found_item_id_key (+11 more)

### Community 4 - "HTTP Plugin Dependencies"
Cohesion: 0.11
Nodes (18): dependencies, fastify@5.12.8, @fastify/cors@11.4.3, @fastify/helmet@13.2.1, @fastify/swagger@9.9.5, @fastify/swagger-ui@6.1.5, fastify-type-provider-zod@7.0.0, @prisma/adapter-pg@7.10.1 (+10 more)

### Community 5 - "TypeScript Compiler Config"
Cohesion: 0.11
Nodes (17): compilerOptions, declaration, esModuleInterop, exactOptionalPropertyTypes, forceConsistentCasingInFileNames, module, moduleResolution, noUncheckedIndexedAccess (+9 more)

### Community 6 - "GitHub Actions CI Pipeline"
Cohesion: 0.12
Nodes (16): jobs, verify, name, on, pull_request, push, branches, branches (+8 more)

### Community 7 - "Academics & Meetups SQL"
Cohesion: 0.15
Nodes (17): "courses", courses_code_key, "meetup_participants", "meetups", meetups_meetup_at_idx, "note_votes", "shared_notes", shared_notes_course_id_faculty_name_idx (+9 more)

### Community 8 - "ESLint & Dev Tooling"
Cohesion: 0.14
Nodes (15): devDependencies, eslint@10.16.0, @eslint/js@10.0.1, globals@17.15.0, tsx@4.23.15, @types/pg@8.23.1, typescript@5.9.3, typescript-eslint@8.74.0 (+7 more)

### Community 9 - "VTOP Integration & Autofill"
Cohesion: 0.21
Nodes (12): cheerio@1.2.0, cheerio, registerIntegrationRoutes(), buildPrivacyScopedAutofill(), DEMO_VTOP_SLOTS, importVtopData(), VtopJsonImportInput, ParsedVtopProfile (+4 more)

### Community 10 - "NPM Scripts & Lifecycle"
Cohesion: 0.14
Nodes (14): scripts, build, dev, lint, prisma:generate, prisma:migrate:deploy, prisma:migrate:dev, prisma:seed (+6 more)

### Community 11 - "A* Indoor Pathfinding"
Cohesion: 0.20
Nodes (12): buildInstruction(), findIndoorPath(), GraphEdge, GraphEdgeType, GraphNode, GraphNodeType, heuristic(), IndoorRouteResult (+4 more)

### Community 12 - "Package Manifest Metadata"
Cohesion: 0.17
Nodes (11): @fastify/rate-limit@11.3.0, description, @types/node@26.6.11, main, name, prisma, seed, type (+3 more)

### Community 13 - "Cab Fare Comparator"
Cohesion: 0.27
Nodes (9): CabComparisonResult, CabFareQuote, calculateDistanceKm(), compareCabFares(), CoordinatePoint, getSurgeMultiplier(), ProviderTariff, TARIFFS (+1 more)

### Community 14 - "GSD Planning & Architecture"
Cohesion: 0.20
Nodes (7): VIT Unified Campus Platform, V1 Platform Requirements (R1-R14), Backend & Database Milestone Roadmap, GSD Project Execution State, Fastify v5 + Prisma 7 + Zod + Supabase Stack, Campus Indoor Navigation (A* Routing), Lost & Found Auto-Matcher

### Community 15 - "Mess Menus & Watches SQL"
Cohesion: 0.20
Nodes (10): "mess_credit_watches", mess_credit_watches_user_id_is_active_idx, "mess_menus", mess_menus_mess_id_day_of_week_meal_type_key, "mess_queue_snapshots", mess_queue_snapshots_mess_id_created_at_idx, "mess_reviews", mess_reviews_mess_id_created_at_idx (+2 more)

### Community 16 - "JWT Auth & Integration Tests"
Cohesion: 0.22
Nodes (6): jose@6.3.0, vitest@5.1.2, jose, vitest, mockPrisma, storedNotifications

### Community 17 - "Trigram Search & Lost/Found"
Cohesion: 0.33
Nodes (6): "lost_found_items", lost_found_items_kind_status_category_idx, idx_lost_found_items_description_trgm, idx_lost_found_items_title_trgm, idx_nav_nodes_searchable_trgm, idx_shared_notes_title_trgm

### Community 18 - "Navigation Graph SQL"
Cohesion: 0.29
Nodes (7): "nav_edges", nav_edges_from_node_id_idx, nav_edges_from_node_id_to_node_id_key, nav_edges_to_node_id_idx, "nav_nodes", nav_nodes_code_idx, nav_nodes_floor_id_code_key

### Community 19 - "Buildings & Directory SQL"
Cohesion: 0.33
Nodes (6): "buildings", buildings_code_key, "campus_facilities", campus_facilities_category_is_available_idx, "floors", floors_building_id_floor_number_key

### Community 20 - "Events & Clubs SQL"
Cohesion: 0.33
Nodes (6): "campus_events", campus_events_starts_at_idx, "clubs", clubs_name_key, "event_registrations", event_registrations_event_id_user_id_key

### Community 21 - "Timetable Free-Slot Detector"
Cohesion: 0.53
Nodes (4): detectFreeSlots(), formatMinutes(), FreeSlot, ScheduledSlot

### Community 22 - "Prisma 7 CLI Config"
Cohesion: 0.40
Nodes (4): dotenv@18.0.10, prisma@7.10.1, dotenv, prisma

### Community 23 - "Mess Credit Coordination SQL"
Cohesion: 0.40
Nodes (5): "mess_credit_inquiries", mess_credit_inquiries_listing_id_created_at_idx, "mess_credit_listings", mess_credit_listings_mess_id_status_idx, mess_credit_listings_status_valid_date_idx

### Community 24 - "Collaborators Finder SQL"
Cohesion: 0.50
Nodes (4): "collaborator_interests", collaborator_interests_post_id_user_id_key, "collaborator_posts", collaborator_posts_is_open_domain_idx

### Community 25 - "Laundry Tracking SQL"
Cohesion: 0.50
Nodes (4): "laundry_facilities", laundry_facilities_code_key, "laundry_subscriptions", laundry_subscriptions_user_id_facility_id_key

## Knowledge Gaps
- **6 isolated node(s):** `GSD Project Execution State`, `Fastify v5 + Prisma 7 + Zod + Supabase Stack`, `Campus Indoor Navigation (A* Routing)`, `Lost & Found Auto-Matcher`, `Timetable Free-Slot Detector` (+1 more)
  These have ≤1 connection - possible missing edges or undocumented components. (Counts symbols only; 107 node(s) total have ≤1 connection when file, concept and rationale nodes are included.)
- **2 thin communities (<3 nodes) omitted from report** — run `graphify query` to explore isolated nodes.

## Suggested Questions
_Questions this graph is uniquely positioned to answer:_

- **Why does `vitest` connect `JWT Auth & Integration Tests` to `Prisma Enum Definitions`, `VIT Database Seed Script`, `VTOP Integration & Autofill`, `A* Indoor Pathfinding`, `Package Manifest Metadata`, `Cab Fare Comparator`, `Timetable Free-Slot Detector`?**
  _High betweenness centrality (0.054) - this node is a cross-community bridge._
- **What connects `GSD Project Execution State`, `Fastify v5 + Prisma 7 + Zod + Supabase Stack`, `Campus Indoor Navigation (A* Routing)` to the rest of the system?**
  _6 weakly-connected nodes found - possible documentation gaps or missing edges._
- **Should `Fastify API & Auth Core` be split into smaller, more focused modules?**
  _Cohesion score 0.1161524500907441 - nodes in this community are weakly interconnected._
- **Why does `getPrisma()` connect `Prisma Enum Definitions` to `Fastify API & Auth Core`, `VTOP Integration & Autofill`, `VIT Database Seed Script`, `A* Indoor Pathfinding`?**
  _High betweenness centrality (0.054) - this node is a cross-community bridge._
- **Should `Prisma Enum Definitions` be split into smaller, more focused modules?**
  _Cohesion score 0.1350806451612903 - nodes in this community are weakly interconnected._
- **Why does `scripts` connect `NPM Scripts & Lifecycle` to `Package Manifest Metadata`?**
  _High betweenness centrality (0.044) - this node is a cross-community bridge._
- **Should `VIT Database Seed Script` be split into smaller, more focused modules?**
  _Cohesion score 0.09523809523809523 - nodes in this community are weakly interconnected._