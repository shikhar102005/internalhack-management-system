# VTOP Events Sync

## First review

1. Run `npm run dev:web` from the repository root.
2. Open [VITSY VTOP Events](http://localhost:5173/dashboard/events?view=vtop&preview=1). The view shows locally synced VTOP events and their capture time. If no sync has succeeded, preview mode shows clearly labeled samples.
3. Choose **Open VTOP to register** to open the official student portal. In VTOP, navigate to **Events → Event Registration** to manage registration.

## Daily refresh on Windows

1. With Google Chrome installed, run `npm run vtop:connect` from the repository root to start a dedicated profile. Sign in and complete verification there. VITSY automatically reads **Events → Event Registration** once the dashboard appears.
2. Run `npm run vtop:schedule` once per machine to install the **VITSY VTOP Events Sync** task at 8:00 a.m. local time. The task runs when the Windows owner is signed in, including after a missed start. On the current machine the configured time zone is India Standard Time.
3. The scheduled command is `npm run vtop:sync`. It reuses the authorized VTOP session and replaces the local feed only after a complete capture. Run the same command for an immediate extra sync. The VITSY page checks the local feed once per minute and on window focus.
4. If VTOP expires the session, the feed keeps the last successful events and shows a sign-in message. Run `npm run vtop:connect` again to reauthorize the worker. Signing in through the regular browser serves a different Chrome profile and does not renew the worker's session.

The cache contains event metadata only. The worker never asks for a password and uses Windows user encryption for saved VTOP session cookies. The development and preview servers expose the cache only over the same local origin. The guest event API, hosted deployments, and Supabase have no access to this feed. The [research notes](VTOP_EVENTS_RESEARCH.md) cover the verified listing.

## Per-student timetable

1. Sign in to VITSY and choose **Academics → Timetable → Connect VTOP**. Sign in to your own VTOP account in the dedicated Chrome window and complete any verification. The connector reads the latest listed semester through **Academics → Time Table**.
2. Courses, times, slots, and rooms appear automatically on the same VITSY page. Day buttons switch the timetable, and every class for the selected day appears together. The normal timetable tab remembers the connection through the verified VITSY account. **Edit a timetable in VITSY** opens the optional editor.
3. The Windows task refreshes each connected student's schedule at 8:00 a.m. VITSY checks for results automatically. If VTOP requires another login, choose **Connect VTOP** again. The last successful timetable stays visible during reconnection.

The Timetable tab renews an expired VITSY session when the saved refresh token is valid. If that session can no longer be renewed, **Sign in to VITSY again** returns to the Timetable tab after Google sign-in.

The earlier `npm run vtop:timetable` command and private link still work for a standalone local preview. If a verified VIT email contains the exact registration number for an earlier account-bound capture, VITSY can display that existing capture while the in-app connection is pending.

The timetable connector is local to the machine running VITSY's development or preview server. Each connection uses its own Chrome profile, protected session cookies, and private timetable file. The event sync profile, guest feed, and saved VITSY timetable API are separate. The local timetable stores class details and a one-way account fingerprint for reconnecting to the correct student.

### Import from an existing VTOP tab

Sign in to VITSY with your campus Google account. In your existing VTOP tab, open **Academics → Time Table**, select your semester, and use your browser’s **Save page as** command to save an HTML file. In VITSY, open **Alerts & Account → Import from a signed-in VTOP tab**, choose the file, and select **Save timetable**.

VITSY reads the file in a detached template and sends the class schedule and semester to the signed-in account. The timetable appears in **Academics → Timetable** with an **Imported** label. Live VTOP events and NS applications require an authorized portal session.

On a local VITSY installation, **Academics → Timetable → Connect in Chrome** opens the existing connector. Complete any verification in the official portal window. The timetable view waits for one completed capture request and displays the result.

**Alerts & Account → Reconnect & Sync** also supports the credential flow. For the same saved portal and username, leave the password blank to reuse the existing VTOP session or saved password. Enter a password to start a fresh login through VTOP's visible Submit button. If VTOP asks for a portal image code, enter it in VITSY. When VTOP asks for an interactive security check, VITSY displays the portal link and timetable import.
