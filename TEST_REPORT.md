# GLOWORA test report

Run on 30 December 2026, against `main` plus the `qa-fixes` branch, on the real
development database with PostgreSQL 16. Every number below comes from a suite
that was actually run; nothing here is estimated.

## What was run

| Suite | Covers | Checks | Passed | Failed |
|---|---|---:|---:|---:|
| `e2e` | browse, search, filter, cart, register, checkout, My Orders | 10 | 10 | 0 |
| `reviews` | writing, editing, deleting and averaging product reviews | 30 | 30 | 0 |
| `alerts` | low stock levels and the Stock Alerts page | 26 | 26 | 0 |
| `reset` | password reset links, expiry, single use, rate limit | 22 | 22 | 0 |
| `stockmail` | low stock emails and the `alerted` flag | 20 | 20 | 0 |
| `cancel` | cancelling, stock return, who may cancel when | 55 | 55 | 0 |
| `cancelmail` | cancellation emails to customer and admins | 31 | 31 | 0 |
| `cxpanel` | Recent Cancellations on the dashboard | 37 | 37 | 0 |
| `interact` | keyboard, labels, focus, autocomplete on every form | 16 | 16 | 0 |
| `logic` | **business rules** (see below) | 33 | 33 | 0 |
| `validate` | **input validation** (see below) | 51 | 51 | 0 |
| `dblclick` | double-click on Place Order, and the same order sent twice | 4 | 4 | 0 |
| `audit` | 20 pages at 360px, 390px and 768px | 60 | 60 | 0 |
| **Total** | | **395** | **395** | **0** |

`audit` also reports zero console errors at all three widths, and no page
scrolls sideways.

## The six bugs found, and their fixes

Each was reproduced first, fixed, then checked by a test and by hand.

| ID | Bug | Severity | Fix | Test |
|---|---|---|---|---|
| B1 | Order status went backwards and skipped steps | High | `set_status` compares the new status to the old against `STATUSES`; back is refused, so is a skip. Setting the status it already has is a no-op. The admin dropdown now offers only the current step and the next one, and shows a pill at Delivered | `logic` L50-L57 |
| B2 | Phone accepted any 10-20 characters, including letters | High | `PHONE_RE` = 10 digits starting 6-9, applied at checkout, in the address book and on the profile, where it stays optional. The browser enforces the same pattern with a hint under the field | `validate` V10-V17, V82-V85 |
| B3 | Spaces-only names and addresses passed "required" | Medium | Text fields are trimmed before being checked, so `"   "` reads as empty and is refused. Text boxes are also trimmed in the browser as you leave them. Passwords are deliberately excluded | `validate` V01-V06, V44, V86 |
| B4 | The same product could appear twice in one order | Medium | The two lines are added together into one, and the 20-per-product cap is applied to the merged quantity | `validate` V52, V80, V81 |
| B5 | No maximum password length | Low | Capped at 128 characters (`MAX_PASSWORD`) everywhere a password is accepted | `validate` V31, V88, V89 |
| B6 | The same checkout sent twice at once made two orders | Low | Checkout locks the customer's own row, then refuses a basket identical to one they placed in the last 30 seconds. Cancelled orders are ignored, so re-ordering after a change of mind still works | `dblclick` U04 |

**On B5:** the first report of this said a 100,000-character password took 448ms,
which implied it was slow enough to abuse. That was wrong, and measuring it
settled the matter: 12 characters and 1,000,000 characters both take about 500ms,
because PBKDF2 folds the password into a fixed-size key before the 600,000
iterations begin. The cap is a sane bound, not a defence against anything.

## What passed first time

- Price, discount, delivery fee and total are worked out on the server; nothing
  the browser sends can change them.
- Stock drops when an order is placed and a refused order moves no stock at all.
- Two customers buying the last item at the same moment: exactly one succeeds.
- A brand new account can order at once (email confirmation was removed earlier).
- Invalid, expired and under-minimum coupons are refused, as are used, expired
  and forged reset links.
- One customer cannot read or cancel another's order, and cannot reach any
  admin endpoint.
- Email format, duplicates and upper/lower case are handled.
- Unknown product ids, an empty cart and extra fields are refused.
- Price above 0, stock 0 or more, quantity within limits.
- A double-click on Place Order makes one order: the button disables itself on
  the first click.

## What was not tested

- **Real email delivery.** `SMTP_HOST` is blank throughout, so mail is written to
  `outbox/` and the tests read it there. Nothing proves a message reaches an inbox.
- **Browsers other than Chromium.** All browser checks run headless Chromium
  through Playwright. Safari and Firefox are untested, as are real phones;
  360/390/768px are emulated widths, not devices.
- **Load and soak.** The concurrency checks use two simultaneous requests, not
  many. There is no test for sustained traffic.
- **Payment.** There is none to test: Cash on Delivery is the only method and the
  API refuses every other payment value.
- **Image uploads** beyond type and size limits; no malformed-image test.
- **Database restore.** The backup taken before the schema change was listed and
  read, but never restored into a scratch database to prove it works end to end.
- **Accessibility** beyond labels, focus order and autocomplete: no screen reader
  and no contrast audit.

## A note for whoever runs these next

The suites place real orders, so seeded stock drains as they are re-run. Two
checks in `logic` failed once for exactly that reason, with Hydration Cream down
to 1 of 24 — not a bug in the shop. Reset stock to the seeded
`[24, 8, 24, 24, 24, 24, 15, 6]` before reading a run as meaningful.

Because checkout now refuses the same basket twice inside 30 seconds, a suite
that places several orders must vary the basket or cancel each one as it goes.
`cancel`, `cancelmail`, `logic` and `validate` were updated to do this; it is the
first thing to suspect if a new test gets HTTP 409, or a 422 from an order id
that was never created.
