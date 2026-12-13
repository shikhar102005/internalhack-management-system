# Production audit and repo map

## Where to start

| Area | Entry point | What to check |
| --- | --- | --- |
| Fastify API | [src/server.ts](../src/server.ts), [src/app.ts](../src/app.ts) | Startup, HTTP limits, route registration, and shutdown |
| Database | [prisma/schema.prisma](../prisma/schema.prisma), [prisma/migrations](../prisma/migrations), [src/lib/prisma.ts](../src/lib/prisma.ts) | Schema, migrations, pooled PostgreSQL connections |
| Hostel | [student routes](../src/modules/hostel/hostel.routes.ts), [operator routes](../src/modules/hostel/hostel-admin.routes.ts), [outbox worker](../src/modules/hostel/outbox.worker.ts) | Membership, ticket writes, worker retry and receipt state |
| WhatsApp | [services/whatsapp-sender](../services/whatsapp-sender) | Dedicated linked device, group settings, and Chromium |
| NS and VTOP | [NS autofill](../src/modules/integration/ns-autofill.service.ts), [NS portal actions](../src/modules/integration/ns-portal.ts), [VTOP connection](../src/modules/integration/vtop-live.service.ts) | Session identity, portal navigation, application acknowledgement, and cached feeds |
| Frontend | [web/src/App.tsx](../web/src/App.tsx), [web/src/pages](../web/src/pages) | Page entry, API calls, and user-visible state |
| Local VTOP connector | [scripts](../scripts), [HANDOVER.md](../HANDOVER.md) | Browser sign-in, locally persisted timetable and event captures |

Railway runs the Fastify API and WhatsApp sender as separate services. The API uses the repository root as its build context because the root Dockerfile includes `src/`, `shared/`, `public/`, and `prisma/`. The isolated sender builds from `services/whatsapp-sender/` and keeps the linked device on its mounted volume. Vercel builds `web/` from the shared repository root. The API runs migrations before starting a release and checks required tables and columns through `/health/db`. [Railway monorepo documentation](https://docs.railway.com/deployments/monorepo)

## Findings

| Symptom | Cause and behavior after the change |
| --- | --- |
| Repeated Hostel requests | The Hostel page and the dashboard-wide delivery notifier both reloaded the complete history every 1.5 seconds while a ticket was pending. Pending tickets can outlive a WhatsApp disconnect. Railway recorded 218 history reads and 194 CORS preflights out of 469 requests from 12:15 to 12:30 p.m. IST on December 12, 2026. History now loads on entry or explicit refresh, returns the latest 20 by default, and renders new tickets from the write response. |
| Other timer-driven requests | Timers also refreshed alerts, notes, VTOP feeds, landing activity, and open lost-and-found conversations. Those now use page entry, focus, existing events, or user actions. The notification stream still uses one open connection with keepalive frames. |
| Sender disconnected or missing receipts | A worker contacted the sender at five-second intervals and retried unacknowledged receipts without a deadline. The worker now checks readiness when jobs are due, backs off up to two minutes during outages, and ends receipt checks after the confirmation window. A lost send response remains unconfirmed so it cannot trigger a second send. |
| `locator.press` timeout | NS navigation used keyboard actions against controls that could be hidden or had not appeared yet. The flow now opens Services if needed, waits for the late-hour action and form, checks student identity, and distinguishes a portal acknowledgement from an uncertain result. |
| VTOP interactive verification | Railway recorded `VTOP_INTERACTIVE_SIGN_IN` on sync while VITSY and the official VTOP entry page were reachable. Students can complete VTOP verification in its own tab, then paste the timetable table or upload the saved HTML. The local Chrome capture saves the normalized timetable to the configured VITSY account. Live event sync continues to depend on a valid portal session. |
| API memory at 02:05 IST on December 13, 2026 | Railway's per-deployment query measured about 230 MiB for the old API deployment and 250 MiB for the replacement in the same minute. The summed chart showed 481 MiB. At 02:06 the old deployment was gone and the remaining API averaged 194 MiB. The shared portal Chromium process now closes after 45 seconds of inactivity once all browser contexts have closed. Contexts for active captures and user verification keep the browser available. [Railway per-deployment metrics](https://docs.railway.com/observability/railql/cookbook) |
| Reported 500 MB in two minutes | The scoped Railway window showed 1.54 MB transmitted and 0.73 MB received. That window establishes the dominant route and preflights. Use the original chart and time range to attribute the 500 MB. Railway reports traffic, memory, and volume usage as separate series. [Railway metrics documentation](https://docs.railway.com/observability/metrics) |
| Legacy Railway config | Railway still reads the existing `railway.toml` for this service through December 31, 2026. Check the migration command and readiness path in Railway's service settings or IaC before the January 1 cutoff. [Railway Infrastructure as Code](https://docs.railway.com/infrastructure-as-code) |

## Write capacity

The local test used PostgreSQL 17, 4,000 synthetic accounts, 32 concurrent clients, and 40,000 authenticated loopback HTTP writes split between cleaning and maintenance. A disposable sender returned HTTP 503. In the run with a separate API process, all 40,000 writes returned HTTP 201 and produced exactly 40,000 tickets and 40,000 outbox rows in 34.09 seconds. The p95 was 43 ms, p99 was 57 ms, and peak API RSS was 698 MiB. The API made eight sender probes during that run and returned 13.52 MB of total response bodies. All 13 migrations applied cleanly with zero schema drift.

Run the same scenario against a migrated, disposable loopback PostgreSQL database by setting `DATABASE_URL` and running `npx tsx scripts/load-hostel-writes.mjs 40000 32`. The script starts its own loopback API and fake sender, uses short-lived synthetic tokens, and removes only the test accounts and their requests.

A separate PostgreSQL integration check confirmed that two concurrent copies of one write produced one ticket and one job. The worker made zero sender requests before the ticket existed, and the queued job dispatched once when the sender fixture recovered.

Keep the API, PostgreSQL, and the Chromium-based sender as separately sized services. The local load result covers API ingestion during a sender outage. Measure the sustained write rate, memory, CPU credits, database pool wait, and oldest due outbox age on the target AWS instance before setting a production capacity target. A burstable T3 small or medium can sustain a different throughput after consuming CPU credits. The local test excludes live portal and WhatsApp browser traffic. [Amazon EC2 T3 specifications](https://aws.amazon.com/ec2/instance-types/t3/)

## Operational checks

- Review Railway HTTP counts, bytes, and p95 by method and path. Check the memory and public traffic charts separately. Fastify suppresses per-request information logs in production while Railway's edge records HTTP metrics.
- Check `/health/db` after a migration and use `/docs` to confirm the deployed route contract. Investigate unexpected `429` and `503` responses alongside pool size and in-flight requests.
- Check outbox counts, oldest eligible ticket, and receipt status when dispatch stalls. A backlog can grow during deliberate disconnect or when incoming work exceeds the single linked sender's throughput. Confirm pairing from the private sender service.
- Add approved `HOSTEL_CLEANING_INVITE_URL` and `HOSTEL_MAINTENANCE_INVITE_URL` values if students should join from Hostel. Without a link, the membership card sends students to their hostel desk.
- Run an authenticated VTOP smoke check with a student account before relying on the current portal markup. Use an appropriate test application and verify exactly one application in VTOP history.
