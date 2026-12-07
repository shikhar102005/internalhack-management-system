# GSD Super — Configuration Locked

- **Project:** VIT Unified Campus Platform (`internalhack-management-system`)
- **Mode:** Autonomous execution after approved `/plan`
- **Testing Mode:** Automated (`vitest` unit + Fastify `.inject()` integration tests)
- **Stack:** TypeScript, Fastify v5 (`5.12.8`), Zod (`4.6.7`), `fastify-type-provider-zod` (`7.0.0`), Prisma 7 (`7.10.1`) + `@prisma/adapter-pg`, `@supabase/supabase-js` (`2.120.0`), `jose` (`6.3.0`)
- **Database:** Supabase PostgreSQL (`pg_trgm`, Realtime, Storage bucket `campus-media`)
- **Auth:** Supabase Auth verified in Fastify via `jose` (JWKS + HS256 fallback)
- **Quality Bar:** Production-grade hackathon backend (strict types, pinned deps, >80% critical path tests, CI, Swagger UI, `/graphify`)
