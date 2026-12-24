# Hooking online orders to the CAD schedule sheet (one-time, about 10 minutes, CAD Google account)

Nothing in this repo can create Apps Script projects or Render env vars for you, so these steps are done once by a person
signed in as the CAD account (contact@californiaartdelivery.com) and by whoever owns the Render dashboard.
The script writes orders onto SCHEDULE 2026 only (one tab). It never edits team-written rows; it fills empty slot rows or inserts new rows.

> **ONE TAB (Chad, Nov 25 2026).** The bridge now writes every online order straight onto **SCHEDULE 2026** and nothing else:
> paid orders on their dates (empty slot row of that date, else a new row under it), quote/review requests in the PENDING block at
> the top (PENDINGJOB / CONTACT THEM!!! / Pending Job), mock-payment orders marked "TEST ORDER (not a real job)" in Update Notes.
> The order id is at the start of Update Notes ("ONLINE ORDER <id> · ..."). It creates no tabs and keeps no log tab.
> **Updating an existing install:** open the "CAD online orders bridge" project > replace all of Code.gs with `apps-script/Code.gs` >
> Save > select `migrateToOneTab` > Run (moves old ONLINE ORDERS / TEST ORDERS rows onto SCHEDULE 2026, deletes those two tabs and
> ONLINE ORDERS RAW LOG) > Deploy > Manage deployments > pencil (Edit) > Version: **New version** > Deploy (the /exec URL stays the same).
> The steps below are the original first-time install; where they mention the old tabs, SCHEDULE 2026 now replaces them.

## A. Test against the TEST COPY first
1. script.google.com > New project, name it "CAD online orders bridge". Paste all of `apps-script/Code.gs`.
2. Project Settings > Script properties, add:
   - `SECRET` = a long random string (60+ characters). Keep it out of email/chat.
   - `TARGET_SPREADSHEET_ID` = `1uni9oBqpVTEFyhyq8QZhdel2NiUTro5P818I57OfTRY` (TEST COPY)
   - `ALERT_EMAIL` = `chadsbotchild@mail.grokbot.com` (CAD inbox is always alerted too)
3. Run `installTriggers` once (approve the Sheets, Mail, Script-trigger permissions). It adds the 30-minute `verifyAll` checker.
4. Deploy > New deployment > Web app > Execute as: Me > Who has access: Anyone. Copy the `/exec` URL.
5. Render (service cad-ordering-test) > Environment: `SHEETS_WEBHOOK_URL` = that URL, `SHEETS_WEBHOOK_SECRET` = the same SECRET,
   `SHEETS_ALERT_EMAIL` = contact@californiaartdelivery.com. Leave `DATE_GUARD` unset (legacy) until step 6.
6. Seed the calendar (only adds missing dates, never overwrites):
   `SHEETS_WEBHOOK_URL=<exec url> SHEETS_WEBHOOK_SECRET=<secret> node scripts/seed-calendar.js 240`
   Samantha then edits the ROUTE CALENDAR tab (OPEN/CLOSED, areas, capacity, crew, vehicle). Then set `DATE_GUARD=strict`.
7. Place a few test orders on the test site. Rows appear in TEST ORDERS (mock payments) or ONLINE ORDERS (real payments).

## B. Point at the live schedule sheet (only after Samantha OKs the layout and the test passes)
1. Change `TARGET_SPREADSHEET_ID` to `1E4PDjudgBIXnuOtvHO-Ywc4Fp-Gxiy5qr6yGI_4fXhg` (the new tabs are created next to SCHEDULE 2026).
2. Re-deploy (Deploy > Manage deployments > Edit > New version). Keep the same URL.
3. Check the admin page /api/admin/date-guard (needs the admin key) shows mode `strict`, a fresh calendar, no error.

## What the owner has to know
- Orders are confirmed to the customer only after the sheet read-back matches. Until then the order shows "pending".
- 3 failed attempts = "exception": an alert email goes to CAD and the bot inbox, and the order stays queued and keeps retrying.
- Capacity for a date = 8 job rows (Samantha, Nov 18 2026; the ROUTE CALENDAR capacity column can only lower it for a day) minus job rows on SCHEDULE 2026 and ONLINE ORDERS minus live holds. At 6 rows the CAD inbox is alerted, at 8 the date is full.
- Review rules (lib/date-guard-rules.js): remote areas (Sacramento/Tahoe, San Diego, Palm Springs & desert) are pencil-in requests; an Orange County Monday is never offered and goes to review; NEED HELPER (over 150 lb, any sofa or heavy furniture, ladder/stairwell/custom installs) holds the date; rush and dedicated trips are quoted. These orders are saved as pending requests (nothing charged, date held 72 h, CAD inbox alerted); approving one in the admin page confirms the shown price and opens payment (the admin page shows the client's payment link; the site itself does not send customer email yet, it writes it to the outbox). Switches: `HELPER_HOLD_ORDERS=0`, config.scheduling.helperRules.
- Alerts to the CAD inbox: REVIEW NEEDED (new pending request), NEW ONLINE ORDER (rows saved), Getting busy / FULL (a date at 6 / 8 rows), plus the existing failure, mismatch and exception alerts.

## v7 update (Chad t2122u / t2127u): year tabs, photos, go-live staging
Done by the CAD Google account (contact@californiaartdelivery.com) in the "CAD online orders bridge" project:
1. Replace Code.gs with `apps-script/Code.gs` (v7) > Save.
2. Select `authorizeDrive` > Run > approve the new Google Drive permission (photos go to "CAD Online Order Photos" in this
   account's Drive, one private folder per order).
3. Project Settings > Script properties: add `LIVE_SPREADSHEET_ID` = `1E4PDjudgBIXnuOtvHO-Ywc4Fp-Gxiy5qr6yGI_4fXhg` and
   `LIVE_TAB_NAME` = `SCHEDULE 2026`. These do nothing until Render has `LIVE_PAYMENTS=1`. Leave `TARGET_*` on the test sheet.
4. Deploy > Manage deployments > pencil (Edit) > Version: New version > Deploy (same /exec URL).
5. 2027: when the team adds a "SCHEDULE 2027" tab (same header rows as SCHEDULE 2026) to the live file, and a
   "TEST SCHEDULE 2027" tab to the test file for testing, 2027 dates go there automatically. Until then the site offers no 2027
   dates (no route data), and a 2027 row is never written onto the 2026 tab.

## Go live (one step, only after Chad's go-ahead)
Render > cad-ordering-test > Environment: `STRIPE_SECRET_KEY` = the CAD live secret key (sk_live_… or restricted rk_live_…),
`STRIPE_WEBHOOK_SECRET` = the whsec_… of the live webhook endpoint `https://<site>/api/stripe/webhook` (events
checkout.session.completed, checkout.session.async_payment_succeeded, checkout.session.async_payment_failed), and
`LIVE_PAYMENTS` = `1`. Save (Render restarts). With LIVE_PAYMENTS=1: live keys only, mock payments off, no TEST ORDER tag,
paid orders go onto the real SCHEDULE 2026 / 2027. Rollback: delete LIVE_PAYMENTS (and the live key) and save.

## ABANDONED CART update (Chad t2277u / t2280u, Nov 30 2026)
The site saves clients who typed their name plus a phone or email and then stopped for 30 minutes without ordering (Chad t2307u; was 1 hour) (CAD and Paloma's).
The bridge writes them, through the new action `abandoned`, ONLY to the "ABANDONED CART" tab, immediately right of "SCHEDULE 2027"
on the real SCHEDULE file (1E4PDjudgBIXnuOtvHO-Ywc4Fp-Gxiy5qr6yGI_4fXhg; the tab was already added with its header on Nov 30).
It never writes a SCHEDULE tab, never sends mail, and never writes the team's "Follow-up status" column.
Done by the CAD Google account in the "CAD online orders bridge" project:
1. Replace all of Code.gs with `apps-script/Code.gs` > Save. (No new permissions: same Sheets scope.)
2. Deploy > Manage deployments > pencil (Edit) > Version: New version > Deploy (same /exec URL).
Until then the site keeps every abandoned draft and retries every 5 minutes (the old bridge answers "unknown action"; no alerts).
Optional script property: `ABANDONED_SPREADSHEET_ID` (defaults to the SCHEDULE file above).

## WB-44 (Dec 7 2026, CAD-CHXS4Y): test orders never reach the live SCHEDULE
Code.gs now re-checks every `order` / `photo` post itself (looksTest_): a test-looking order (test flag, qa flag, example.com / QA / test@ emails,
555 or repeated-digit phones such as 333-333-3333, a name with the word "test", "TEST ORDER" / "not a real job") goes to the TEST copy even if the
server sent live:true. Optional script property `LIVE_ALLOWED_ORIGIN` (e.g. `https://cad-ordering-test.onrender.com`): when set, live writes also need the
site's `origin`; a post from anywhere else only reaches the TEST copy. The server only sends live:true from Render (or a local mock bridge).
Update: replace Code.gs > Save > Deploy > Manage deployments > Edit > New version.

## Test capture (Dec 10 2026, CAD-HEIGZL): only the staff test link is a test
Code.gs `looksTest_` now reroutes to the TEST copy only the test flag, the qa flag, or `staffTest` (set by the site only after the staff
test link's STAFF_TEST_TOKEN checked out). Guessed markers (555 / repeated-digit phones, "test" names, example.com, a typed "TEST ORDER")
no longer move an order, so a real client is never silently put on the TEST copy. Every answer now carries `codeGsVersion`
(`CODE_GS_VERSION`), shown by the site at /api/sync-status → codeGs.
Done by the CAD Google account (contact@californiaartdelivery.com) in the "CAD online orders bridge" project, BEFORE the site deploy:
1. Replace all of Code.gs with `apps-script/Code.gs` > Save. (No new permissions, no new script properties.)
2. Deploy > Manage deployments > pencil (Edit) > Version: New version > Deploy (same /exec URL, so Render's SHEETS_WEBHOOK_URL is unchanged).
3. After the site deploy, /api/sync-status should show codeGs.upToDate: true.

## Quote-request sheet writes (Dec 24 2026)
Code.gs adds a read-only `abandonedScheduleFind` action so the site can check whether a Draft ID is already on
`ABANDONED CARTS (Schedule Format)` before retrying a write or sending a failure alert. Paste the new Code.gs and
redeploy (same /exec URL) before or with the site deploy. An older Code.gs still accepts `abandonedSchedule` writes;
the site then retries the idempotent write and cannot confirm the Draft ID until the new script is live.
