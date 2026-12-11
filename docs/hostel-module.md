# Hostel module

The Hostel module accepts authenticated student cleaning and maintenance requests. Room details come from the student's existing profile fields (`hostelBlock` and `roomNumber`), which can be populated through VTOP import or `PATCH /api/v1/auth/me`. A missing room returns `409 Conflict`. Both creation routes share a per-user limit of 10 requests per hour.

Each accepted request and its `notification_outbox` row are written in one PostgreSQL transaction. The outbox worker starts with the Fastify app, claims pending records using `FOR UPDATE SKIP LOCKED`, sends them through the `NotificationChannel` interface, records delivery status, retries up to three times with increasing delays, and stops when the app closes. `GET /api/v1/hostel/requests` is scoped to the authenticated user and includes each request's delivery status.

In non-production environments, open `/hostel-test` for a clickable test page. Paste a Supabase access token, select the target (`cleaning` or `maintenance`), enter a message, and click **Send test message**. The page calls `POST /api/v1/hostel/test-delivery`, sends the token only in that request, and does not store it. The API reports success only after the configured sender reports success. Test sends are limited to one per user per hour and do not create a hostel request or outbox row. Swagger at `/docs` also exposes the underlying test endpoint.

Maintenance photos use the existing Supabase signed-upload endpoint with `folder: "hostel"`. The API verifies the size and type of JPEG, PNG, and WebP uploads up to 5 MB before creating the request. The request stores the object path. The worker creates a 120-second signed download URL for each delivery attempt.

## Environment

Configure the API:

```dotenv
WHATSAPP_SENDER_URL=http://localhost:3001
WHATSAPP_SENDER_SECRET=replace-with-a-long-random-secret
```

Both settings are required when `NODE_ENV=production`. Never log or commit the shared secret. The standalone sender also requires `CLEANING_GROUP_ID`, `MAINTENANCE_GROUP_ID`, and `SUPABASE_URL`; setup and QR pairing instructions are in [`services/whatsapp-sender/README.md`](../services/whatsapp-sender/README.md).

Deploy the sender with a persistent volume at `/data`. Its process health endpoint is `GET /health`. The private `GET /groups/status` endpoint requires the shared `x-secret` and reports whether the device is paired and whether each group is configured. The API checks this state before processing the outbox so unpaired downtime does not consume delivery attempts.

Membership checks send student phone numbers in the JSON body of `POST /groups/:target/check-member`. Requests use the authenticated student's saved location and a verified group membership. Maintenance links are signed per attempt, and the sender fetches the photo from the configured Supabase origin before attaching it.

## Run the WhatsApp sender

From `services/whatsapp-sender`, run `npm install` and `npm start`, then scan the QR code using the dedicated WhatsApp account. Persist the LocalAuth directory across restarts. The sender's `npm run list-groups` script prints available group IDs after pairing. For Docker deployments, mount a persistent volume at `/data`.

Unofficial WhatsApp Web automation may be banned by WhatsApp. Use a dedicated SIM/number in both groups, keep message volume low, and restrict network access to the sender endpoint.

## Swap to Telegram

Implement `NotificationChannel.send(message)` for Telegram and replace the `createNotificationChannel` implementation in `src/modules/hostel/notification-channel.ts`. The routes, transaction, and outbox worker remain unchanged.
