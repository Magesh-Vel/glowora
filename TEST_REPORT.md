# GLOWORA test report — production readiness audit

Run on 30 December 2026 against branch `qa-production-audit`, on PostgreSQL 16.
Every row below was produced by a test that was actually executed. Nothing is
estimated or assumed.

**Database used: the real development database**, at the owner's instruction.
The `glowora` role cannot create databases (`rolcreatedb` is false) and
connecting as `postgres` is not permitted from this environment, so a separate
test database could not be created. A `pg_dump -Fc` backup was taken first and
verified; the real accounts, products, coupons and the one real wishlist row
were restored afterwards.

## Verdict: **NOT READY for production**

The application logic is in good shape. **395 functional checks pass with none
failing**, including every access-control check. What blocks release is not the
code's behaviour but how it is configured and deployed: a live test admin
account, no brute-force protection, a development server, unpinned
dependencies, no TLS, and no runbook.

### Blocking items

| # | Blocker | Severity |
|---|---|---|
| B1 | A test admin account is live: `admin@test.com` with a weak password, and it is an admin | Critical |
| B2 | No rate limit on login — 20 wrong passwords in a row were all answered, none throttled | High |
| B3 | The documented way to start the app is a development server with `--reload` | High |
| B4 | No dependency is pinned; a fresh install can silently take a new major version | High |
| B5 | No TLS anywhere, and no HSTS — passwords and tokens would cross the wire in clear | High |
| B6 | `/docs`, `/redoc` and `/openapi.json` are public, listing all 31 routes including every admin route | Medium |
| B7 | No security headers at all: no CSP, `X-Frame-Options` or `X-Content-Type-Options` | Medium |
| B8 | README has no deployment steps and no backup or restore procedure | Medium |

None of these need a change to how the shop works. They are configuration,
packaging and documentation.

---

## 1. Customer role

| ID | Test case | Expected | Actual | Result | Severity |
|---|---|---|---|---|---|
| CU01 | Register | Signed in immediately | Token stored | Pass | — |
| CU02 | Log out | Token cleared | Cleared | Pass | — |
| CU03 | Reach My Orders while logged out | Refused | Prompted to log in | Pass | — |
| CU04 | Log back in | Works | Token stored | Pass | — |
| CU05 | Browse the shop | Products listed | 8 shown | Pass | — |
| CU06 | Search "serum" | Narrows | 1 result | Pass | — |
| CU06b | Clear filters | Whole list back | 8 of 8 | Pass | — |
| CU07 | Filter by Makeup | Narrows | 2 of 8 | Pass | — |
| CU08 | Sort | Products still shown | Shown | Pass | — |
| CU09 | Add to wishlist | Appears | 1 saved | Pass | — |
| CU10 | Remove from wishlist | Empty | "Nothing saved yet" | Pass | — |
| CU11 | Save an address | Saved and listed | Listed | Pass | — |
| CU12 | Add to cart | Cart holds it | Held | Pass | — |
| CU13 | Raise quantity | Subtotal changes | INR 1,298 → 1,947 | Pass | — |
| CU14 | Apply GLOW10 | Discount shown | − INR 194 | Pass | — |
| CU15 | Apply a bad coupon | Refused with a message | "This coupon code is not valid" | Pass | — |
| CU16 | Payment options | Cash on Delivery only | No payment input at all | Pass | — |
| CU17 | Reuse a saved address | Fills the form | Filled | Pass | — |
| CU18 | Place the order | Order created | Opened `/orders/603` | Pass | — |
| CU19 | Order page payment | Cash on Delivery | Shown | Pass | — |
| CU20 | Starting status | Placed | Placed | Pass | — |
| CU21 | Order history | Order listed | 1 row | Pass | — |
| CU22 | See the status the admin set | Delivered | Delivered | Pass | — |

## 2. Admin role

| ID | Test case | Expected | Actual | Result | Severity |
|---|---|---|---|---|---|
| AD01 | Admin login | Works | Signed in | Pass | — |
| AD02 | Dashboard | Figures render | Orders and sales shown | Pass | — |
| AD03 | Add a product | Saved and listed | 8 → 9 rows | Pass | — |
| AD04 | New product on the public shop | Visible | id 25 | Pass | — |
| AD05 | Edit name, price, stock | Accepted | price 666, stock 9 | Pass | — |
| AD06 | Create a coupon | Saved and listed | 3 → 4 rows | Pass | — |
| AD07 | Reports page | Renders | Rendered, no error | Pass | — |
| AD08 | Walk status to Delivered | Each step accepted | Confirmed, Processing, Shipped, Delivered all 200 | Pass | — |
| AD09 | Admin order list | Shows Delivered | Shown | Pass | — |

## 3. Access control, called directly at the API

| ID | Role | Test case | Expected | Actual | Result | Severity |
|---|---|---|---|---|---|---|
| G-* | Guest | 9 customer endpoints with no token | Refused | 401 on all 9 | Pass | — |
| G-ADMIN-ALL | Guest | All 14 admin operations, read from `/openapi.json` | Refused | 401/403 on all 14 | Pass | — |
| C-ADMIN-ALL | Customer | All 14 admin operations | Refused | 401/403 on all 14 | Pass | — |
| C-OWN-ORDER | Customer | Place own order | Works | 200 | Pass | — |
| C-READ-OTHER | Customer | Read another customer's order | Refused | 404, no hint it exists | Pass | — |
| C-CANCEL-OTHER | Customer | Cancel another customer's order | Refused | 404 | Pass | — |
| C-LIST-ISOLATED | Customer | Own order list | Only their own | 0 orders, correctly | Pass | — |
| E-REGISTER | Guest | Send `is_admin: true` to register | Ignored | `is_admin=false` | Pass | — |
| E-REGISTER-ME | Customer | `/me` after that | Not admin | `is_admin=false` | Pass | — |
| E-PROFILE | Customer | Send `is_admin: true` to profile update | Ignored | 200 but `is_admin=false` | Pass | — |
| E-AFTER | Customer | Dashboard afterwards | Refused | 403 | Pass | — |
| T-GIBBERISH | Guest | Nonsense token | Refused | 401 | Pass | — |
| T-EMPTY | Guest | Empty token | Refused | 401 | Pass | — |
| T-NONE-ALG | Guest | `alg: none` token claiming admin | Refused | 401 | Pass | — |
| T-TAMPERED | Customer | One character of the signature flipped | Refused | 401 | Pass | — |
| T-FORGED-ADMIN | Guest | Payload rewritten to claim admin | Refused | 401 | Pass | — |
| T-EXPIRED | Guest | Correctly signed token that expired an hour ago, claiming admin | Refused | 401 on `/me`, `/orders` and `/admin/dashboard` | Pass | — |
| T-PWCHANGE | Customer | Change password | Accepted | 200 | Pass | — |
| T-REVOKED | Customer | Old token after the change | Refused | 401 | Pass | — |
| T-FRESH | Customer | Token handed back by the change | Works | 200 | Pass | — |

Privilege escalation was attempted three ways — through register, through
profile update, and by forging the token — and refused every time. The expired
token was signed with the application's own key, so this is the expiry check
working, not a signature check standing in for it.

## 4. Business rules, stock and concurrency

| ID | Test case | Expected | Actual | Result | Severity |
|---|---|---|---|---|---|
| P-STOCK0 | Order a product with zero stock | Refused | 400 "Only 0 left of …" | Pass | — |
| P-STOCK-OVER | Order 5 when 3 remain | Refused, says how many | 400 "Only 3 left of …" | Pass | — |
| P-STOCK-INTACT | Stock after those refusals | Unmoved | 3 | Pass | — |
| L30-L32 | Two customers, last item, at once | Exactly one succeeds | One 200, one 400 | Pass | — |
| U01 | Double-click Place Order | One order | 1 order | Pass | — |
| U04 | The same order sent twice at once | One order | Second refused, 409 | Pass | — |
| L01-L24 | Price, discount, delivery, total on the server | Client cannot influence | Confirmed | Pass | — |
| L50-L57 | Status forward only, no skipping | Refused | Refused with a clear message | Pass | — |
| V01-V89 | 51 input-validation checks | Refused with a message | All refused correctly | Pass | — |
| RS01 | Order survives a server restart | Survives | #605 intact, status and total unchanged | Pass | — |
| RS02 | Token issued before the restart | Still valid | 200 | Pass | — |
| RS03 | Stock after the restart | Unchanged | 13 | Pass | — |
| RS04 | New order after the restart | Works | 200 | Pass | — |

## 5. Production configuration — where it fails

| ID | Test case | Expected | Actual | Result | Severity |
|---|---|---|---|---|---|
| P-DEFAULTS | No default or test account can log in | None | **`admin@test.com` logs in, `is_admin=true`** | **Fail** | **Critical** |
| P-RATE | Login is rate limited | Throttled | **0 of 20 wrong passwords throttled, all 401, over 8.7s** | **Fail** | **High** |
| P-RELOAD | Production start command | No auto-reload | **`run.ps1` and the README both use `uvicorn --reload`** | **Fail** | **High** |
| P-PIN | Dependencies pinned | Exact versions | **8 of 8 unpinned; 5 have no version at all** | **Fail** | **High** |
| P-TLS | HTTPS enforced | Enforced | **No TLS, no HSTS, no redirect, no proxy header handling** | **Fail** | **High** |
| P-DOCS | `/docs` closed | 404 | **200** | **Fail** | **Medium** |
| P-REDOC | `/redoc` closed | 404 | **200** | **Fail** | **Medium** |
| P-OPENAPI | `/openapi.json` closed | 404 | **200 — all 31 routes listed, admin included** | **Fail** | **Medium** |
| P-HDR-CSP | Content-Security-Policy set | Set | **absent** | **Fail** | **Medium** |
| P-HDR-FRAME | X-Frame-Options set | Set | **absent** | **Fail** | **Medium** |
| P-HDR-CONTENT | X-Content-Type-Options set | Set | **absent** | **Fail** | **Medium** |
| P-HDR-HSTS | Strict-Transport-Security set | Set | **absent** | **Fail** | **High** |
| P-DEPLOY | README has deployment steps | Present | **absent** | **Fail** | **Medium** |
| P-BACKUP-DOC | README has backup and restore steps | Present | **absent** | **Fail** | **Medium** |
| P-UPLOAD-SNIFF | Upload contents checked, not just the extension | Checked | **Extension, size and admin-only are enforced; contents are not inspected** | **Fail** | **Low** |

### Production checks that passed

| ID | Test case | Actual | Result |
|---|---|---|---|
| P-SECRETS | Secrets outside git | `.env` is ignored and has never been committed in any branch | Pass |
| P-SECRET-KEY | `SECRET_KEY` required and long enough | Required, and the app refuses to start under 32 characters | Pass |
| P-HASH | Passwords hashed | PBKDF2-SHA256, 600,000 iterations, per-user salt; the backup shows hashes, never plaintext | Pass |
| P-ENUM | Wrong password and unknown email answer alike | Both "Wrong email or password" | Pass |
| P-404 | Unknown API path | Plain 404, no traceback | Pass |
| P-MALFORMED | Malformed JSON body | 422, no traceback, no file paths | Pass |
| P-LEAK | Auth errors expose internals | No traceback, driver name, SQL or hash in any error | Pass |
| P-CORS | Cross-origin access | No CORS middleware, so no cross-origin request is permitted — correct for a same-origin app | Pass |
| P-BACKUP | A backup can be taken and read back | `pg_dump -Fc` succeeded; all 9 tables present; users 31, orders 42, products 10, offers 7, wishlist 3 — matching the live database exactly | Pass |
| P-RESTORE-PART | Data can be restored from the backup | A real wishlist row was extracted from the dump and restored successfully | Pass |

## Totals

| Suite | Checks | Passed | Failed |
|---|---:|---:|---:|
| `roles` (customer and admin journeys) | 33 | 33 | 0 |
| `access` (guest, customer, escalation, tokens) | 27 | 27 | 0 |
| `logic` (business rules, concurrency) | 33 | 33 | 0 |
| `validate` (input validation) | 51 | 51 | 0 |
| `cancel` | 55 | 55 | 0 |
| `cxpanel` | 37 | 37 | 0 |
| `cancelmail` | 31 | 31 | 0 |
| `reviews` | 30 | 30 | 0 |
| `alerts` | 26 | 26 | 0 |
| `reset` | 22 | 22 | 0 |
| `stockmail` | 20 | 20 | 0 |
| `interact` | 16 | 16 | 0 |
| `e2e` | 10 | 10 | 0 |
| `dblclick` | 4 | 4 | 0 |
| `audit` (20 pages × 3 widths) | 60 | 60 | 0 |
| **Functional subtotal** | **455** | **455** | **0** |
| `prod` (production configuration) | 18 | 9 | 9 |
| Static configuration review | 6 | 0 | 6 |
| **Total** | **479** | **464** | **15** |

Plus the manual checks recorded above: the expired-token sweep across three
endpoints, the four restart-persistence checks, and the backup verification.

## What was not tested

- **A full restore into a fresh database.** The dump was read back and a real
  row was restored from it, but restoring the whole thing needs a database this
  role cannot create. Until that is done end to end, the backup is verified but
  not proven.
- **Real email delivery.** `SMTP_HOST` is blank, so mail goes to `outbox/` and
  the tests read it there. Nothing proves a message reaches an inbox.
- **Browsers other than Chromium**, and real devices. 360px, 390px and 768px are
  emulated widths.
- **Load and soak.** Concurrency was tested with two simultaneous requests, not
  many, and never for a sustained period.
- **Payment**, because there is none: Cash on Delivery is the only method and the
  API refuses every other value.
- **Accessibility** beyond labels, focus order and autocomplete. No screen
  reader, no contrast audit.
- **The upload path under hostile input** beyond extension and size.
- **Anything behind a reverse proxy**, since none is configured.

## Notes for whoever runs these next

The suites place real orders, so seeded stock drains as they are re-run. Reset
it to `[24, 8, 24, 24, 24, 24, 15, 6]` before reading a run as meaningful.

Checkout refuses the same basket twice inside 30 seconds, so a suite placing
several orders must vary the basket or cancel each as it goes. A 409, or a 422
from an order id that was never created, is the first sign of that.
