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

## Test capture (Dec 10, 2026; CAD-HEIGZL)
- **Payer-only test markers** (`lib/golive-guards.js payerFields / testMarkerHits`, `lib/schedule.js isTestOrder`, `apps-script/Code.gs looksTest_`):
  only the paying customer's own name / email / phone / notes (and the separate payer's, when someone else pays) can mark an order as a test.
  A recipient, pickup contact, second client or partner record with a placeholder ("John Doe", 333-333-3333, 555, example.com) never does.
- **Every flagged order alerts the CAD inbox** (`lib/test-capture.js`, `server.js possibleRealClientAlert`): subject
  "POSSIBLE REAL CLIENT – please call to verify: <order id>", sent when the order is created (main page and Paloma's), retried
  (30 s, 2 min, 10 min, and on server start) if the mail bridge fails. Team / QA addresses also get a "Likely team test" line.
- **Test confirmations** say "TEST – nothing charged" (confirmation pages, confirmation / receipt emails), never "Paid" / "Total paid".
- **Deploy order matters**: paste the new `apps-script/Code.gs` into the Apps Script project and redeploy it BEFORE (or together with)
  the site. An old Code.gs still re-checks the recipient and pickup contacts and quietly writes such a job to the TEST copy.

## Go-live safeguards (Nov 29, 2026; round table CAD-GOLIVE-ROUNDTABLE-001)
- **QA orders never reach live Stripe** (`lib/golive-guards.js`, `lib/stripe-checkout.js`): with `LIVE_PAYMENTS=1`, an order with
  an `@example.com` / QA email, a 555 phone, or a "not a real job" / "TEST ORDER" note (or `qa:true`, stored at creation) is refused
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
