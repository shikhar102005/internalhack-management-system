# VIT Unified Campus Platform (`internalhack-management-system`)

**IEEE CS Internal Hackathon — Track 03: Campus Innovation & Student Solutions**
**Team:** IEEE Huss Huss Huss

A modular **TypeScript + Fastify v5 + Prisma 7 + Zod + Supabase PostgreSQL** backend centralizing 8 everyday VIT campus services behind one unified authentication layer, VTOP importer, privacy-scoped form autofill, and a 2-tier requirement-first smart notification engine.

---

## Implemented Modules & Architecture

| Module | Capabilities | Key Endpoints |
| :--- | :--- | :--- |
| **1. Campus Navigation** | Building-first interactive map (`/navigation`), floor plans, classroom/lab/cabin search, A* cross-floor shortest path (`accessibleOnly` lift preference), cached map data for offline reopening | `GET /api/v1/navigation/buildings`, `GET /api/v1/navigation/search`, `GET /api/v1/navigation/route` |
| **2. Food & Dining + Mess Credits** | Mess discovery, menus, dish reviews, weighted queue estimation, **notification & chat-based Mess Credit Marketplace** | `GET /api/v1/dining/messes`, `POST /api/v1/dining/mess-credits/listings`, `POST /api/v1/dining/mess-credits/listings/:id/inquire` |
| **3. Student Utilities** | Lost & Found with automatic cross-matching (`pg_trgm` + weighted scoring) & dual alerts, Campus Marketplace, Collaborator Finder, Storage signed URLs | `POST /api/v1/utilities/lost-found`, `GET /api/v1/utilities/marketplace`, `POST /api/v1/utilities/collaborators` |
| **4. Academics** | Multi-faculty Shared Notes repository, course Study Groups, Timetable Free-Slot Detector + productive recommendations | `GET /api/v1/academics/notes`, `GET /api/v1/academics/timetable/free-slots` |
| **5. Transportation** | Google Maps place search and traffic-aware driving routes, separate auto and cab fares from published Vellore tariffs and provider links, static campus route schedules | `POST /api/v1/transport/places/search`, `GET /api/v1/transport/fares`, `POST /api/v1/transport/cabs/compare`, `GET /api/v1/transport/routes` |
| **6. Events & Communities** | Clubs, Events with atomic capacity-checked registrations, student Meetups | `GET /api/v1/events`, `POST /api/v1/events/:id/register`, `POST /api/v1/events/meetups` |
| **7. Hostel** | Room setup, student WhatsApp membership check, cleaning and maintenance with a durable delivery queue | `POST /api/v1/hostel/verify-whatsapp`, `POST /api/v1/hostel/cleaning`, `GET /api/v1/hostel/requests` |
| **8. Campus Services** | Laundry machine status (automated webhook + manual staff/student updates) & Campus Directory | `GET /api/v1/services/laundry`, `POST /api/v1/services/laundry/:id/webhook`, `GET /api/v1/services/directory` |
| **Cross-Platform Integration** | Supabase Auth (`jose` ES256 JWKS + HS256), VTOP JSON/HTML timetable importer, privacy-scoped Form Autofill | `POST /api/v1/auth/login`, `POST /api/v1/integration/vtop/import`, `POST /api/v1/integration/forms/autofill` |
| **Cross-Platform Notifications** | **Tier 1** active user requirements ranked first; **Tier 2** user-set module priority tie-breaker; SSE + Supabase Realtime | `GET /api/v1/notifications`, `GET /api/v1/notifications/stream`, `PUT /api/v1/notifications/preferences` |

Campus transport shows the published shuttle schedule. See the [repo map and production audit](docs/production-audit.md) for service ownership, troubleshooting, and verification.

---

## Tech Stack

- **API Framework:** Fastify `5.12.8`, `fastify-type-provider-zod` `7.0.0`, `zod` `4.6.7`, `@fastify/swagger` + `@fastify/swagger-ui` (`/docs`)
- **Database & ORM:** Supabase PostgreSQL + `pg_trgm` + Realtime, Prisma `7.10.1` (`@prisma/adapter-pg` + `pg`)
- **Auth & Storage:** Supabase Auth (`jose` ES256 remote JWKS + HS256 fallback) & Supabase Storage (`campus-media`)
- **Testing & Tooling:** TypeScript `5.9.3`, Vitest `5.1.2`, ESLint `10.16.0`, GitHub Actions CI

---

## Local Setup & Supabase Connection

Use Node.js 24.15 or newer in the Node 24 line, or Node.js 26, for the frontend test dependencies.

1. **Install dependencies & generate Prisma Client:**
   ```bash
   npm install
   npx prisma generate
   ```
2. **Configure `.env`:**
   ```bash
   cp .env.example .env
   ```
   Fill in your Supabase credentials:
   - `DATABASE_URL`: Supabase **Transaction Pooler** URI (`:6543/postgres?pgbouncer=true`)
   - `DIRECT_URL`: Supabase **Session Pooler** URI (`:5432/postgres`)
   - `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`
3. **Run migrations & seed realistic VIT data:**
   ```bash
   npx prisma migrate deploy
   npx prisma db seed
   ```
4. **Start backend API & frontend website:**
   ```bash
   npm run dev
   npm --prefix web install
   npm run dev:web
   ```
   - Frontend Landing & Dashboard: [http://localhost:5173](http://localhost:5173)
   - Navigation Dashboard (self-hosted interactive 3D campus map): [http://localhost:5173/dashboard/navigation](http://localhost:5173/dashboard/navigation)
   - Swagger API Docs: [http://localhost:3000/docs](http://localhost:3000/docs)

### Enable live transport routes

Set `GOOGLE_MAPS_API_KEY` in the backend `.env` and restart the API. The key needs **Places API (New)** and **Routes API**. A [Google Maps demo key](https://developers.google.com/maps/demo-key) supports local review with usage limits.

Transport uses Google for place search, road distance and traffic-aware driving time. The server reads Maya Call Taxi and Red Taxi's public Vellore rates. Maya meter estimates exclude add-ons, and Red Taxi trip prices are available in its app. Rapido estimates come from its public trip page when it returns a price. The server needs Chromium, Chrome or Edge to read those estimates. The campus shuttle endpoint serves scheduled routes.

### Check the database connection

Use the connection strings from your project’s **Connect** panel for the root `.env`. `DATABASE_URL` is what Fastify uses through Prisma at runtime. `DIRECT_URL` is used by the Prisma migration and seed commands when set. For a local PostgreSQL instance, both can point to the same development database. [Supabase Prisma connection guide](https://supabase.com/docs/guides/database/prisma)

After starting the backend, open [database readiness](http://localhost:3000/health/db). `200` means Prisma reached PostgreSQL and the Academics, Utilities, VTOP, and Hostel schema checks passed. `503` with `schema_missing` means PostgreSQL is reachable and the required schema is incomplete. `503` with `unavailable` means the database check failed. The regular `/health` checks the API process independently.

Check the actual page endpoints with `GET /api/v1/academics/notes` and `GET /api/v1/utilities/lost-found`. These should return `200` with JSON, including when the database has no posts. Write operations require a bearer token. Configure Supabase Auth for sign-in and Supabase Storage for PDF uploads.

### Deploy the hardened backend

Vercel builds the frontend from the repository root using `vercel.json`. Set `VITE_API_BASE_URL` to the public API origin. On Railway, use the root Dockerfile for the API and the Dockerfile in `services/whatsapp-sender` for the private sender. The API image includes Chromium and Linux dependencies for VTOP. Inject a stable `VTOP_CREDENTIALS_SECRET` and use `/health/db` as the readiness probe.

Apply the pending database migrations with `npm run prisma:migrate:deploy` before starting the updated API and hostel worker. The migrations restrict direct Supabase table access and add the retry schedule used by the worker. Use the application database owner or a separately configured server role for Prisma.

Add the exact frontend origins, including any previews used for sign-in, to `CORS_ORIGIN` and allow their callback URLs in Supabase Auth. Use HTTPS for frontend origins in production. A database profile that was pre-provisioned for a staff account must be linked to that account's verified Supabase user ID by an administrator.

Leave `LAUNDRY_WEBHOOK_SECRET` blank if there is no telemetry feed. For a production feed, configure a secret of at least 32 characters on both the API and the telemetry sender.

---

## Verification Commands

```bash
npx prisma validate
npm run typecheck
npm run lint
npm test
npm run build
npm run typecheck:web
npm run lint:web
npm run test:web
npm run build:web
```
