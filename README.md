# Payment API tests

API tests for the mock payment service, written in TypeScript with Playwright Test. Only Playwright's `request` API is used, so no browsers are needed.

## Running the tests

You need Node.js 20 or newer.

```bash
npm ci
npm test
```

By default the tests run against https://payment-testing-983614458473.europe-north1.run.app. Set `BASE_URL` to use a different deployment, and `ADMIN_KEY` if the reset key is different.

Every test calls `POST /admin/reset` before it starts, so there is nothing to clean up between runs. To reset by hand:

```bash
curl -X POST https://payment-testing-983614458473.europe-north1.run.app/admin/reset \
  -H "X-Admin-Key: admin-reset-key-qa-2026"
```

When the run finishes, a small custom reporter prints every scenario code that was hit, followed by the total:

```
Unique codes: 31
Total score: 100
Tests: passed
```

A full run takes around 40 seconds. Some tests have to wait for payments to finish processing or for the account lockout to expire.

To run a single file: `npx playwright test tests/payments.spec.ts`

### Layout

- `src/api.ts` - a small wrapper around Playwright's request context. Every response goes through it, and it logs the scenario code and reward.
- `src/score-reporter.ts` - adds up the unique codes after the run.
- `tests/auth.spec.ts` - login validation, account lockout, bearer token checks
- `tests/payments.spec.ts` - create validation, lifecycle, FAIL_/SLOW_ recipients, idempotency, reading payments
- `tests/rate-limits.spec.ts` - login rate limit, per-user/global payment limits, overload

The GitHub Actions workflow in `.github/workflows/qa-tests.yml` resets the service, runs the tests and prints the score. Runs are queued so that two of them never hit the service at the same time.

## Scenarios discovered

| Scenario code | Points | How you triggered it |
|---|---|---|
| happy_path_login | 1 | POST /login with alice@test.me / somepassword |
| invalid_credentials | 2 | Right user, wrong password (401). Empty username and password gives the same code with a 400 |
| invalid_username_format | 2 | Username that isn't an email, e.g. `not-an-email` |
| unknown_username_domain | 4 | Valid email on another domain, e.g. `alice@gmail.com` |
| username_too_long | 2 | Username over 100 characters |
| account_locked | 3 | 5 wrong passwords in a row, then a 6th attempt (even with the right password) |
| rate_limit_login | 5 | Logging in repeatedly from the same IP, using a different user each time so the lockout doesn't trigger first |
| missing_auth_token | 2 | POST /payments without an Authorization header |
| invalid_auth_token | 2 | A made-up token, the `Basic` scheme, or lowercase `bearer` |
| happy_path_payment | 1 | Valid POST /payments (also amount 10000, the maximum) |
| invalid_amount | 2 | Amount 0, or a required field missing |
| negative_amount | 2 | Amount -5 |
| insufficient_funds | 2 | Amount 10000.01 (returns 402) |
| malformed_request | 2 | Broken JSON body, or amount sent as a string |
| recipient_too_long | 2 | Recipient of 101 characters |
| invalid_recipient | 3 | Recipient starting with INVALID_ (422) |
| unknown_recipient | 3 | Recipient starting with FAKE_ (422) |
| failed_recipient | 2 | Recipient starting with FAIL_ |
| slow_recipient | 2 | Recipient starting with SLOW_ |
| payment_status_created | 1 | GET the payment straight after creating it |
| payment_status_in_progress | 1 | GET it again about a second later |
| payment_status_completed | 1 | GET it once processing has finished |
| payment_status_failed | 1 | GET a FAIL_ payment once processing has finished |
| concurrency_duplicate | 12 | Two POSTs with the same uniqueId sent at the same time |
| idempotency_conflict | 6 | Same uniqueId again after the first payment finished (with a different amount) |
| invalid_payment_id | 2 | GET /payments/not-a-uuid |
| payment_not_found | 2 | GET with a random UUID |
| payment_unauthorized | 6 | GET another user's payment (returns the same 404 as a missing payment) |
| rate_limit_payment | 5 | 15 GETs at once from one user (the burst is 5) |
| rate_limit_global | 8 | 10 users sending 3 requests each at the same time (the global burst is 20) |
| load_test_detected | 11 | 55 requests at once from one user (returns 503) |
| **Total** | **100** | 31 unique codes |

## Approach

I started by calling every endpoint with curl and noting the scenario code and reward on each response, including the errors, so I knew what to aim for before writing any tests. I then grouped the checks into ten tests by area: login, lockout, auth, validation, lifecycle, special recipients, idempotency, access, and rate limits. Most of the tests are table-driven, so one test can go through several inputs. All requests go through a small wrapper that logs the scenario headers, and a custom reporter adds up the unique codes at the end of the run. The hardest part was timing: `payment_status_created` only shows up if you read the payment right after creating it, and a duplicate uniqueId gives `concurrency_duplicate` when both requests are sent together but `idempotency_conflict` once the first payment is done. The global limit can't be reached from one user, because the per-user limit stops you first, so that test logs in ten users and sends a few requests from each at once. A few other things I noticed: the admin reset clears rate limits and lockouts but not used uniqueIds, so every run generates new keys, while a uniqueId rejected with INVALID_ or FAKE_ can be used again. Another user's payment and a wrong email domain return exactly the same response as a missing payment and a wrong password, so only the scenario code tells them apart. The tests run one at a time because the rate limits and the reset are shared, and parallel runs would get in each other's way.
