# Hostel WhatsApp sender

This standalone service bridges the API notification outbox to two WhatsApp groups. The API sends only the logical target (`cleaning` or `maintenance`); this service maps those values to `CLEANING_GROUP_ID` and `MAINTENANCE_GROUP_ID`.

## Setup

Use a **dedicated SIM and WhatsApp number** and add that account to both groups. Avoid personal accounts. This uses unofficial WhatsApp Web automation; WhatsApp may restrict or ban the account. Keep message volume low and use the service only for the intended campus workflow.

Set these environment variables:

| Variable | Purpose |
|---|---|
| `WHATSAPP_SENDER_SECRET` | Shared secret of at least 32 characters that matches the API configuration |
| `CLEANING_GROUP_ID` | WhatsApp group ID for cleaning requests |
| `MAINTENANCE_GROUP_ID` | WhatsApp group ID for maintenance requests |
| `SUPABASE_URL` | Supabase project URL used to allowlist signed image URLs |
| `PORT` | HTTP port (default `3001`) |
| `WWEBJS_DATA_PATH` | Persistent LocalAuth directory (default `/data/.wwebjs_auth`) |

Install dependencies and run locally:

```shell
npm install
npm start
```

Open `/qr` over localhost or an HTTPS connection. Sign in as `pairing` with `WHATSAPP_SENDER_SECRET` as the password and scan the QR with the dedicated account. The LocalAuth data path must be preserved across restarts. For Docker, mount a persistent volume at `/data`; never bake the session directory into an image or commit it.

If scanning fails, open `/pair` through the same private connection and enter the sender account's number with its country code. Enter the linking code in WhatsApp under **Linked Devices → Link a Device → Link with phone number instead**. Use the account intended for hostel notifications.

To find a group's ID, stop the sender first, then run:

```shell
npm run list-groups
```

Scan the QR code if asked; the script prints group names and IDs for chats the account belongs to. Set the two group ID variables and restart the sender.

## API

`GET /groups/:target/invite` retrieves the invite code for the configured `cleaning` or `maintenance` group. It requires the shared `x-secret`, a linked sender, and permission from WhatsApp to retrieve the group's code. Concurrent requests for the same group share a lookup. Existing invite links stay valid until the group administrator changes them in WhatsApp.

`POST /send` requires the shared secret in `x-secret` and accepts JSON:

```json
{
  "target": "maintenance",
  "text": "Maintenance required | Room 312 | Issue: ELECTRICAL | Details: Broken light",
  "imageUrl": "https://your-project.supabase.co/storage/v1/object/sign/..."
}
```

`imageUrl` is optional and must be a signed URL from the configured Supabase project. Images are sent as WhatsApp media with `text` as the caption. This API should only be reachable by the campus backend over a private network.
