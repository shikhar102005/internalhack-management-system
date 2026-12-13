# Hostel module

The Hostel module accepts authenticated student cleaning and maintenance requests. Room details come from the student's existing profile fields (`hostelBlock` and `roomNumber`), which can be populated through VTOP import or `PATCH /api/v1/auth/me`. A missing room returns `409 Conflict`. Both creation routes share a per-user limit of 10 requests per hour.

On the Hostel page, save the room, then add or edit your number in **Verify WhatsApp**. Use **Save number & check** to update the account number and check both groups. The authenticated `POST /api/v1/hostel/verify-whatsapp` accepts an optional `phone` and returns membership results for the saved number.

Select **Get invite link** if a group needs a join link. The authenticated `POST /api/v1/hostel/groups/:target/join-link` returns an approved link when configured or asks the linked sender for the group's current invite code. Join with your saved number in WhatsApp. Returning to VITSY triggers one membership check. A group shows **Verified** after the sender confirms membership. Use **Refresh status** separately to check ticket delivery.

Open **Reconnect WhatsApp sender** under **Verify WhatsApp** on the Hostel page. VITSY admins and the designated operator can open it directly. Configure the operator by setting `HOSTEL_WHATSAPP_OPERATOR_ID` to their verified VITSY profile UUID in the API environment. This setting grants only device pairing. A signed-in operator can also open a time-limited pairing link from the project maintainer. Use the dedicated hostel WhatsApp account to scan the QR or enter the code from **Link with phone number**, then select **Check connection**. Both actions use the private sender through the authenticated API and are available even when the development test page is disabled.

Maintainers can issue a pairing link by calling `signHostelPairingGrant` in `src/modules/hostel/hostel-pairing-access.ts` with the sender secret and a Unix timestamp in milliseconds up to one hour in the future. Append the result as `#hostel-pairing=<grant>` to the Hostel URL and share it privately with the signed-in operator. The grant permits device pairing only.

For a direct QR page, sign with scope `'qr'` and send `/hostel/reconnect#qr=<grant>` privately to the sender account owner. The page fetches the current QR when opened and on manual refresh. This grant can read QR and connection status only. Phone-code requests continue to use the signed-in Hostel page.

Each accepted request and its `notification_outbox` row are written in one PostgreSQL transaction. Both write routes accept an optional UUID `requestId`. A retry with the same ID returns the existing ticket for that student. `GET /api/v1/hostel/requests` returns the signed-in user's recent requests and defaults to 20 records, with a maximum of 50.

The worker claims due jobs using `FOR UPDATE SKIP LOCKED` and checks sender readiness only when jobs are due. It backs off when the sender disconnects and verifies deferred memberships before dispatch. Uncertain sends are never automatically resent. Receipt checks stop after the confirmation window. A job accepted during an outage can remain queued until the sender reconnects.

The separate `/hostel-test` page provides operator diagnostics. Group configuration requires an administrator. Production test delivery is limited to administrators when `HOSTEL_TEST_UI_ENABLED=true`; each test send is limited to one per user per hour.

Maintenance photos use the existing Supabase signed-upload endpoint with `folder: "hostel"`. The API verifies the size and type of JPEG, PNG, and WebP uploads up to 5 MB before creating the request. The request stores the object path. The worker creates a 120-second signed download URL for each delivery attempt.

## Environment

Configure the API:

```dotenv
WHATSAPP_SENDER_URL=http://localhost:3001
WHATSAPP_SENDER_SECRET=replace-with-a-long-random-secret
```

Both settings are required when `NODE_ENV=production`. Never log or commit the shared secret. The standalone sender also requires `CLEANING_GROUP_ID`, `MAINTENANCE_GROUP_ID`, and `SUPABASE_URL`; setup and QR pairing instructions are in [`services/whatsapp-sender/README.md`](../services/whatsapp-sender/README.md).

Optionally set `HOSTEL_CLEANING_INVITE_URL` and `HOSTEL_MAINTENANCE_INVITE_URL` to use approved links. Otherwise, the sender retrieves an invite for its existing group when WhatsApp permits the linked account to do so.

Deploy the sender with a persistent volume at `/data`. Its process health endpoint is `GET /health`. The private `GET /groups/status` endpoint requires the shared `x-secret` and reports whether the device is paired and whether each group is configured. The API checks this state before processing the outbox so unpaired downtime does not consume delivery attempts.

Membership checks use the authenticated student's saved number and the private sender's `POST /groups/:target/check-member` endpoint. Results have a short cache and disconnected checks back off per destination. Maintenance links are signed per attempt, and the sender fetches the photo from the configured Supabase origin before attaching it.

## Run the WhatsApp sender

From `services/whatsapp-sender`, run `npm install` and `npm start`, then scan the QR code using the dedicated WhatsApp account. Persist the LocalAuth directory across restarts. The sender's `npm run list-groups` script prints available group IDs after pairing. For Docker deployments, mount a persistent volume at `/data`.

Unofficial WhatsApp Web automation may be banned by WhatsApp. Use a dedicated SIM/number in both groups, keep message volume low, and restrict network access to the sender endpoint.

## Swap to Telegram

Implement `NotificationChannel.send(message)` for Telegram and replace the `createNotificationChannel` implementation in `src/modules/hostel/notification-channel.ts`. The routes, transaction, and outbox worker remain unchanged.
