# VTOP Events Research

## Private trial on 9 December 2026

The account holder signed in directly to VIT Vellore VTOP and completed verification in the trial browser. The extraction used the signed-in browser with no ViBoot assistance. The trial read event rows into memory and validated their JSON representation. The repository and database contain no captured VTOP event records from this trial.

## Verified source

1. In the authenticated VTOP sidebar, open **Events**.
2. Select **Event Registration**. The **Clubs & Chapter - Event Registration** view loads while the browser remains on `/vtop/content`.
3. Use the listing table (`#dataTable1`). The page separately renders a table with status and certificate columns (`#dataTable2`). The trial excluded that second table.
4. The listing initially showed 10 rows. Selecting 100 in its entries control (`select[name="dataTable1_length"]`) exposed all 33 rows and disabled **Next** for that snapshot. A future extractor must continue through pagination if more rows remain.

Three extracted records were checked against rows at the beginning, middle, and end of the rendered table. Their titles, associations, dates, and venues matched. The first table displayed **Register** on 20 rows, **Closed** on nine, **Limit Exceeded** on three, and **Closed Limit Exceeded** on one. These are labels shown in this account's session.

## Event fields

| Field | Observed representation |
| --- | --- |
| Event title and organizer | `Event Title` and `Association` columns, present on all 33 rows |
| Event date | Start and end dates in `DD-MMM-YYYY - DD-MMM-YYYY` format on all 33 rows |
| Event time and duration | `Event Time` and `Days` columns. The sampled time range used a 12-hour clock with AM and PM |
| Registration window | `Registration Date` column. The sampled range used `YYYY-MM-DD - YYYY-MM-DD` |
| Venue | `Venue` column, present on all 33 rows |
| Registration label | Visible text in the `Register` column. Preserve the displayed label as account-scoped information |
| Source identifier | The description control's modal target supplied a candidate identifier on all 33 rows. All 33 were distinct. Stability across sessions, edits, or rescheduling is unverified |
| Description | The tested control opened an image viewer. The sample yielded no usable text description or loaded image |
| Registration URL | The listing presented in-portal controls. No standalone link was verified |

The trial verified the rendered DOM extraction path. It did not establish a supported API, a network response contract, or whether the listing is identical for students in other groups or programmes. VIT's public documentation provides historical context, and the official public events calendar is a separate source. [VIT Students’ Welfare newsletter](https://vit.ac.in/wp-content/uploads/2023/09/newsletter-September-22.pdf#page=2) · [VIT public events calendar](https://vit.ac.in/all-events/)

## Integration approach

- Use a dedicated local browser context and let the account holder complete VTOP sign-in. Keep any reused authentication state local and isolated to that account. The Chrome Web Store listing describes ViBoot's CAPTCHA autofill, which the trial did not use. [Playwright authentication documentation](https://playwright.dev/docs/auth) · [ViBoot listing](https://chromewebstore.google.com/detail/viboot/mhbflefepokengbccinkmfhokjkphbol)
- Map the table columns by their labels, validate the headers, and distinguish an explicit empty listing from a missing table or expired session. Preserve the original date ranges. Parse dates as Asia/Kolkata when a timestamp is required, and leave unavailable fields empty.
- Confirm the candidate identifier across sessions before using it for upserts. Cache validated results by account and retain the last successful result when extraction fails. Start with a manual refresh.
- The VTOP Events view reuses the event-card styling and reads the scheduled sync's local cache. The public feed excludes legacy VTOP imports, and the campus registration endpoint rejects attempts to register for those records. The local sync opens the observed VTOP dashboard URL with its authorized session and follows the event menu. See [HANDOVER.md](HANDOVER.md) for setup and refresh details.
