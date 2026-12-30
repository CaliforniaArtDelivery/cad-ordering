# Deploying the CAD ordering prototype to Render

- `render.yaml` (Blueprint): Node web service, **free plan**, `npm ci --omit=dev` then `npm start`, health check `/api/config`.
- The server listens on `process.env.PORT` (Render sets it); defaults to 3000 locally.
- Environment: `ADMIN_KEY` (required for admin; set it in the Render dashboard, never in the repo; no default), `TEST_MODE=1` (mock payments on the test site), `BASE_URL` (used in payment links inside outbox emails; set it to the
  Render URL), optional `STRIPE_SECRET_KEY` (leave unset: payments stay mock).
- **Storage is ephemeral on Render's free plan.** Orders (`data/orders.json`), the schedule CSV (`data/schedule-2026.csv`),
  emails (`outbox/`) and photo uploads (`uploads/`) live on the instance's local disk and reset on every restart, redeploy or
  idle spin-down (~15 min without traffic; the next visit takes ~1 min to wake). Fine for a test link. For persistence
  later: a paid instance + persistent disk, with `STORAGE_DIR` pointed at the mount path.
- Safety: mock payments only; emails are written to `outbox/` and never sent; nothing ever writes to the real CAD Google Sheet.
- Admin: `/admin?key=<ADMIN_KEY>` (the value lives only in the Render dashboard and the owner's secrets file).

Steps: push this folder to a GitHub repo → Render → New → Blueprint → pick the repo → Apply.

## Automated QA checker mode (Dec 30, 2026)
- Set **`QA_CHECKER_TOKEN`** in the Render dashboard only (24+ random characters). Never commit the value. Unset = every checker request is refused (fail closed).
- Checkers send the token as header `x-cad-qa-checker` or body field `qaCheckerToken` on `POST /api/orders` (and Paloma's). The server stores only `qaChecker: true`; the token is stripped and never written.
- A valid token: no route-slot hold, no charge (no-charge test checkout), no team alerts, no customer email send, rows only on the TEST copy of the schedule.
- A request that carries a wrong or empty checker token is **403** and creates nothing. A public visitor cannot enable this with "TEST" in a name, a note, or a client flag.
- The existing staff test link (`STAFF_TEST_TOKEN`, `#staffTest=`) is unchanged and still works on its own.
- Rotate by changing `QA_CHECKER_TOKEN`. Make a token with `openssl rand -base64 32 | tr '+/' '-_' | tr -d '='`.

## Test capture (Dec 10, 2026; CAD-HEIGZL; Dot's reviews #1 and #2)
- **Only the staff test link switches an order into test mode** (no-charge checkout, TEST copy). Staff open
  `https://<site>/#staffTest=<STAFF_TEST_TOKEN>` (main site) or `https://<site>/palomas#staffTest=<STAFF_TEST_TOKEN>` (Paloma's).
  The token is in the URL **fragment** (after `#`), so browsers never send it to the server in a request URL and it never lands in
  hosting logs; both pages also send `Referrer-Policy: no-referrer` (header + `<meta name="referrer">`). The page reads the fragment,
  clears it, keeps the token for that tab only (sessionStorage `cad-staff-test`), and sends it only in POST bodies:
  `POST /api/staff-test/check` (answers only `{ "valid": true|false }`, constant-time compare, wrong tokens rate-limited per visitor,
  `STAFF_CHECK_PER_MIN`, default 10/min) and the order call (`staffTestToken`, or header `x-cad-staff-test`).
  - Valid: a top strip "Staff test link – nothing will be charged"; the Pay button reads "Book test (nothing charged)".
  - Wrong / expired (or the check fails): a full-page block "Test link invalid or expired. No order was placed." Nothing can be booked
    or paid in that tab state (it survives a reload); only the button "Start a real booking instead" clears it and reloads the plain page.
  - Old `?staffTest=<token>` links are never checked or accepted (the token is not kept or sent): they show the same block.
  - The link works in any tab, including one already on the booking page (a fragment-only change reloads the page so it is parsed).
    Any address whose decoded fragment or query mentions "staff test" (any case or separator: `stafftest`, `staff-test`, `%73taffTest`,
    a leading space or `/ ! ? &` prefix, lowercase `?stafftest=`) and is not exactly `#staffTest=<non-empty, decodable value>` blocks.
    Unrelated fragments (`#reviews`, `#Staffing-info`) are left alone. The block is modal (rest of the page inert, focus on its button).
  - If the browser can't keep the staff state (sessionStorage blocked or full: "block all cookies/site data", some in-app browsers),
    even a valid link fails closed: the block shows and any order is refused (403). Use a normal browser tab for staff tests.
  - Server (`server.js staffTestFrom` / `carriesStaffToken`, `lib/golive-guards.js staffTokenOk`): an order or pay request that carries a
    staff-token field which fails the check gets **403 `{ staffTestInvalid: true }` and nothing is created or charged**. No token field
    at all = a normal real order. `STAFF_TEST_TOKEN` must be 24+ characters; unset = every staff link is invalid (fails closed).
  - Make the token: `openssl rand -base64 32 | tr '+/' '-_' | tr -d '='` (URL-safe, 43 characters). Rotate by changing the env var.
- **Deploy steps (test capture)**:
  1. Code.gs first: paste `apps-script/Code.gs` into "CAD online orders bridge", Deploy > Manage deployments > Edit > New version (same /exec URL).
  2. Render: set `STAFF_TEST_TOKEN` (`openssl rand -base64 32 | tr '+/' '-_' | tr -d '='`).
  3. Deploy the site; `/api/sync-status` should show `codeGs.upToDate: true`.
  4. Smoke test (no payment): open `https://<site>/#staffTest=<token>` and `https://<site>/palomas#staffTest=<token>` (any tab works, also
     one already on the booking page): expect "Staff test link – nothing will be charged", the button "Book test…", then "TEST – nothing
     charged", one alert, rows on the TEST copy, no Stripe. Then the same URL with one character changed: expect the red block, and
     "Start a real booking instead" opens the normal page. Never use the old `?staffTest=` form (it only shows the block).
  5. Rollback: revert the site deploy; Code.gs can stay.
- **Typed details are never staff authentication**: a team / QA email, a "TEST ORDER" note, a 555 or repeated-digit phone, the word
  "test" in a name or an example.com address only make an order "suspicious": it stays a normal live order (real Stripe checkout,
  real SCHEDULE) and the team gets one alert, with a "Likely team test" line for team / QA addresses. The existing team discount codes
  (`team free live`, `team live $1`) are unchanged and separate. With `LIVE_PAYMENTS` off (the test site) the payer's guessed markers
  still route to the TEST copy so staging keeps working.
- **Inline phone check** (main page "Let's start with you", Paloma's client step): a payer / client phone that looks fake shows one soft
  message and a "This is my real number" control; Next is held until the number is fixed or confirmed, then the order goes to the real
  checkout. The confirmation is stored (`order.contact.phoneConfirmed`) and shown in the alert. A placeholder recipient or pickup phone
  never stops payment.
- **One alert per flagged or suspicious order** (`lib/test-capture.js`, `server.js possibleRealClientAlert`): subject
  "POSSIBLE REAL CLIENT – please call to verify: <order id>", with an ORDER REFERENCE, sent once when the order is created (main page and
  Paloma's), retried only if the mail bridge fails (30 s, 2 min, 10 min, and on server start).
- **Payment wording**: "Paid" / "Total paid" only for a verified payment (Stripe, or Zelle verified by CAD). Staff tests say
  "TEST – nothing charged"; an order marked paid without a verified payment says "Needs verification – nothing charged"; a $0 team
  code booking says "No payment due (team test code, nothing charged)" (`lib/payment-status.js`, `lib/email.js NO_PAYMENT_DUE`).
- **Code.gs version stamp**: `apps-script/Code.gs` has `CODE_GS_VERSION` and returns `codeGsVersion` in every JSON answer (and
  `version` in the doGet hello). The site logs it once ("Schedule bridge Code.gs version: … (match|EXPECTED …)") and shows it at
  `/api/sync-status` → `codeGs: { version, expected, upToDate, lastSeenAt }`. An older Code.gs without a stamp shows
  "none (older Code.gs …)" and keeps working.
- **List / reconcile the orders that went down the no-charge path**:
  `node scripts/list-test-flagged-orders.js [--days 30] [--json] [--file orders.json] [--stripe]`. Read-only (never writes, sends or
  charges); run it where the data disk is, e.g. a Render shell. `--stripe` checks each listed order against Stripe Checkout Sessions
  (GET `/v1/checkout/sessions` only, matched by `metadata.orderId`) and prints "no Stripe Checkout Session: nothing charged",
  "not paid" or "PAID IN STRIPE $X (cs_…): money was taken, reconcile this order". Key: **`STRIPE_RECON_KEY`** (preferred: a
  restricted `rk_live_…` key with Checkout Sessions = Read only) or, if unset, the existing `STRIPE_SECRET_KEY`.
- **Deploy order matters**: paste the new `apps-script/Code.gs` into the "CAD online orders bridge" project and redeploy it
  (Deploy > Manage deployments > Edit > New version, same /exec URL) BEFORE the site. An old Code.gs still re-checks guessed markers
  (recipient phones, "TEST ORDER") and quietly writes such a job to the TEST copy, and it does not know `staffTest`. After deploying,
  `/api/sync-status` should show `codeGs.upToDate: true`.
- Tests: `node scripts/test-capture-test.js` (includes the token regression and the [S] staging check: a paid real order lands on
  SCHEDULE and a staff-link test on the TEST copy through the new Code.gs in the mock bridge, fake live Stripe, no charge),
  `node scripts/run-with-local-server.js scripts/test-capture-ui-test.js`.

## Go-live safeguards (Nov 29, 2026; round table CAD-GOLIVE-ROUNDTABLE-001)
- **QA orders never reach live Stripe** (`lib/golive-guards.js`, `lib/stripe-checkout.js`): with `LIVE_PAYMENTS=1`, an order with
  the staff test link signal (`staffTest`, set by the server only after STAFF_TEST_TOKEN checks out; since Dec 10 a typed team email, "TEST ORDER" note, 555 phone or the word "test" no longer counts) or `qa:true` stored at creation is refused
  at Pay (403, nothing charged, no Stripe call). `sessionParams` refuses live params for such an order as a second check. The team
  gets one alert per blocked order in case a real client was caught by a marker. `TEST_ONLY_MOCK_AS_LIVE` does not weaken this.
- **Revalidation at submission and before checkout**: `/api/orders`, `/api/palomas/orders` and `/api/orders/:id/pay` re-read the
  schedule calendar when it is over 60 s old (`SUBMIT_SCHEDULE_MAX_AGE_MS`), then check date, route day and time window. A choice
  the schedule no longer supports gets 409 `{ pickAgain, timeConflict }` and the page returns to the dates step. If no calendar
  younger than 30 min can be read, bookable/payable submissions get 503 (fail closed; quote requests still go through).
- **Idempotency**: duplicate submissions return the existing order (checked before date checks); repeat or simultaneous Pay taps
  reuse the order's open Checkout Session; Stripe webhook event ids are recorded (`data/stripe-events.json`, 45 days) and a repeat
  event does nothing; mismatch / ACH-failure alerts fire once per session.
- **Sheet-write failure**: a paid booking or quote request that fails to reach the SCHEDULE alerts the CAD inbox on the first
  failure with the full order (client, dates, windows, addresses, pieces, payment), keeps retrying, reminds every 6 h, and sends
  "Resolved: … now on the SCHEDULE" when it lands. The alert travels through the same Apps Script, so a fully dead bridge also
  silences the alert (see open items in the round-table report).
- Tests: `npm run test:golive` (offline: fake live key, Stripe stand-in `scripts/fixtures/fake-stripe-preload.js`, mock bridge).

## SCHEDULE 2027 (Nov 29 2026)
- Dates: the v7 bridge `days` digest already reads SCHEDULE 2026 + SCHEDULE 2027 (year tabs from LIVE_TAB_NAME / DAYS tab). No property needed.
- Site fixes: week region (NorCal/SoCal) now follows the sheet's route text for that week (anchor alternation only when the week has
  no route text); rows that say "no stops unless confirmed" / "prep for" / "load van" are not route days (Mon Jan 4 2027);
  Friday "SF/Silicon Valley (late & if quick)" quick stop is SF + Peninsula/Silicon Valley ZIPs only (never Marin / Healdsburg).
  Mon Jan 18 2027 (MLK) and Mon Feb 15 2027 (Presidents' Day) are offered: Chad confirmed the routes run (t2180u). Each is the
  usual Monday "LA (all day)/SB (late afternoon/evening)" route on that North week, same windows and labels as Mon Feb 1.
- Writes: live (LIVE_PAYMENTS=1) 2027 orders go to "SCHEDULE 2027" automatically (LIVE_TAB_NAME=SCHEDULE 2026, year swapped).
  Optional explicit form: LIVE_YEAR_TABS = {"2026":"SCHEDULE 2026","2027":"SCHEDULE 2027"}.
  Real (non-QA) orders go to the REAL SCHEDULE whether or not LIVE_PAYMENTS is on (8015ff9; Nov 29: also when the client used
  the test checkout: written as AMT DUE + "PAYMENT NOT COLLECTED", never PAID). Only QA-marked orders (example.com / QA emails,
  555 phones, "not a real job") go to the TEST COPY, which has "TEST SCHEDULE 2026" and "TEST SCHEDULE 2027" (sheetId 132634765,
  copied from SCHEDULE 2027 on Nov 29 2026). Tests: `npm run test:routing`.
- Audit: `npm run audit:2027` (real-sheet snapshot, Dec 20 2026 - Mar 31 2027); `npm run test:2027`.
