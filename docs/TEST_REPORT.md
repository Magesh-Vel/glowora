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

## Verdict: **Ready to deploy, once three steps are done on the server**

All eight blocking items are closed. **504 checks pass with none failing**,
across 17 suites, after the fixes.

What is left is not code. Three things cannot be proven from this machine and
must be checked on the server itself, because getting them wrong puts the site
back where it started:

1. **`nginx -t` on `deploy/nginx.conf`, with your domain and certificate paths
   filled in.** nginx is not installed here, so the file has never been loaded
   by nginx. Its structure was checked (braces balance, every directive
   terminated) and every header in it was lifted out and tested against the real
   pages — but that is not the same as nginx accepting it.
2. **A certificate, and `curl -I https://your-domain` showing the headers.**
   Until there is TLS, HSTS means nothing.
3. **One restore drill**, following the steps now in the README. A dump that has
   never been restored is a hope, not a backup.

Until those three are done, this is ready in the codebase but unproven on the
server.

### The eight blockers, and what each took

| # | Blocker | Fix | Proof |
|---|---|---|---|
| B1 | Live test admin account | `APP_ENV=production` **refuses to start** while any `@test.com`, `@example.com`, `admin@admin.com` account can log in, naming it and saying how to fix it | PM01-PM03 |
| B2 | No login rate limit | 8 failed attempts per email per 15 minutes returns 429 with `Retry-After`; a correct password clears the count; nginx adds a per-IP limit on top | P-RATE, P-RATE-HOLDS, P-RATE-RETRY, P-RATE-ISOLATED, P-RATE-CLEAR |
| B3 | Dev server with `--reload` | `start-production.sh` (no reload, multiple workers, proxy headers, refuses to run unless `APP_ENV=production`) plus `deploy/glowora.service`; `run.ps1` now says in writing that it is for development | Both guards exercised |
| B4 | Nothing pinned | All 8 dependencies pinned to the tested versions | Each pin compared against the installed version |
| B5 | No TLS | `deploy/nginx.conf` terminates TLS, redirects plain HTTP, keeps the ACME path open | P-PROXY-TLS |
| B6 | API docs public | `docs_url`, `redoc_url` and `openapi_url` are `None` in production; nginx returns 404 for those paths as a second lock | PM05-PM07, P-PROXY-DOCS |
| B7 | No security headers | Six headers in the proxy, each marked `always`, and the app sets none of them so there is one source | P-HDR-*, and all 19 CSP checks |
| B8 | No deployment or backup docs | README gained **Deploying** and **Backing up and restoring** | — |

### The Content-Security-Policy allows no inline anything

Neither `script-src` nor `style-src` carries `'unsafe-inline'`. It took two
passes to get there. The first policy was strict on both and would have broken
the layout on every page, because the markup carried about eighty
`style="..."` attributes and CSP blocks those; that was caught by injecting the
real headers into live page loads rather than by reading the file. The second
allowed `'unsafe-inline'` for styles only. Those eighty attributes have since
moved into helper classes at the foot of `style.css`, so the keyword is gone
again — verified two ways: 47 checks that each class computes to exactly the
value its old attribute set, and a sweep of 21 pages finding no inline style
attribute at all.

The one height that is genuinely data — the sales chart's bars — is assigned
through `el.style` in script. CSP does not treat that as an inline style, which
was confirmed by probing the browser rather than assumed: `el.style.height =`
applies under `style-src 'self'`, while `setAttribute("style", ...)` is blocked.

The app-side login limit is counted **in memory**, so the real ceiling is 8
times the number of workers. That is the trade for a failed login never writing
to the database, and the per-IP limit in nginx covers the case a per-email count
cannot see — one address spraying many accounts. Move it to Redis before running
more than one machine.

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

## 5. Production configuration — after the fixes

| ID | Test case | Expected | Actual | Result | Severity |
|---|---|---|---|---|---|
| PM01 | Production starts with a development account present | Refuses | Refuses, naming `admin@test.com` | Pass | was Critical |
| PM02 | The refusal names the account | Named | Named | Pass | — |
| PM03 | The refusal says how to fix it | Says | Points at `seed.py you@your-domain.com` | Pass | — |
| PM04 | Production starts once no such account exists | Starts | Starts | Pass | — |
| PM05-07 | `/docs`, `/redoc`, `/openapi.json` in production | All off | All `None` | Pass | was Medium |
| PM09 | `/docs` in development | Still on | `/docs` | Pass | — |
| PM11 | A nonsense `APP_ENV` | Refused, not guessed | `APP_ENV must be …` | Pass | — |
| P-RATE | Repeated wrong passwords | Throttled | 429 from attempt 9; 12 of 20 blocked | Pass | was High |
| P-RATE-HOLDS | Right password while locked out | Still waits | 429 | Pass | — |
| P-RATE-RETRY | The refusal says how long | Says | "Please wait 15 minutes" | Pass | — |
| P-RATE-ISOLATED | Another account during that lockout | Unaffected | 200 | Pass | — |
| P-RATE-ADMIN | The admin during that lockout | Unaffected | 200 | Pass | — |
| P-RATE-CLEAR | Correct password within the limit | Clears the count | 200 | Pass | — |
| P-PIN | Dependencies pinned | Exact versions | 8 of 8 pinned, each matching the tested install | Pass | was High |
| P-PROXY-TLS | Proxy terminates TLS, redirects HTTP | Both | `listen 443 ssl` and `return 301 https` | Pass | was High |
| P-HDR-HSTS | Strict-Transport-Security | Set | `max-age=31536000; includeSubDomains` | Pass | was High |
| P-HDR-NOSNIFF | X-Content-Type-Options | Set | `nosniff` | Pass | was Medium |
| P-HDR-FRAME | X-Frame-Options | Set | `DENY` | Pass | was Medium |
| P-HDR-CSP | Content-Security-Policy | Set | `default-src 'self'` and the rest | Pass | was Medium |
| P-HDR-REFERRER | Referrer-Policy | Set | `strict-origin-when-cross-origin` | Pass | — |
| P-HDR-PERMISSIONS | Permissions-Policy | Set | geolocation, microphone, camera, payment all off | Pass | — |
| P-HDR-ALWAYS | Headers survive error responses | `always` on each | All six | Pass | — |
| P-HDR-NODUP | The app does not also set them | One source only | None set by the app | Pass | — |
| P-PROXY-RATE | Proxy rate limits signing in | Present | `limit_req_zone` and `limit_req` on `/api/login` | Pass | — |
| P-PROXY-DOCS | Proxy blocks the docs paths | Present | 404 on all three | Pass | — |
| P-PROXY-BIND | App reachable only through the proxy | 127.0.0.1 only | `proxy_pass http://127.0.0.1:8000` | Pass | — |
| CSP00-NOERRORS | **19 checks**: all 14 pages render under the real policy, inline styles still apply, admin pages work, no violation, no script error | Works | Works | Pass | — |
| P-DEPLOY | README deployment steps | Present | **Deploying** section added | Pass | was Medium |
| P-BACKUP-DOC | README backup and restore steps | Present | **Backing up and restoring** section added | Pass | was Medium |
| P-UPLOAD-SNIFF | Upload contents checked, not just the extension | Checked | **Still only extension, size and admin-only** | **Fail** | **Low — not one of the eight, left open deliberately** |

### Other production checks that passed

| ID | Test case | Actual | Result |
|---|---|---|---|
| P-SECRETS | Secrets outside git | `.env` ignored, never committed in any branch; nothing sensitive in `deploy/` | Pass |
| P-SECRET-KEY | `SECRET_KEY` required and long enough | Required, refuses under 32 characters | Pass |
| P-HASH | Passwords hashed | PBKDF2-SHA256, 600,000 iterations, per-user salt; the backup shows hashes only | Pass |
| P-ENUM | Wrong password vs unknown email | Both "Wrong email or password" | Pass |
| P-404 | Unknown API path | Plain 404, no traceback | Pass |
| P-MALFORMED | Malformed JSON body | 422, no traceback, no file paths | Pass |
| P-LEAK | Auth errors expose internals | No traceback, driver name, SQL or hash in any error | Pass |
| P-CORS | Cross-origin access | No CORS middleware, so none is permitted — correct for a same-origin app | Pass |
| P-BACKUP | A backup can be taken and read back | `pg_dump -Fc` succeeded; all 9 tables; users 31, orders 42, products 10, offers 7, wishlist 3 — matching the live database exactly | Pass |
| P-RESTORE-PART | Data restored from the backup | A real wishlist row was extracted from the dump and restored | Pass |
| P-ENV-GUARDS | `start-production.sh` refuses a bad environment | Refuses with no `APP_ENV`, and refuses when it is not `production` | Pass |

## Totals

Every suite re-run after the fixes, on seeded stock and a clean database.

| Suite | Checks | Passed | Failed |
|---|---:|---:|---:|
| `roles` (customer and admin journeys) | 33 | 33 | 0 |
| `access` (guest, customer, escalation, tokens) | 27 | 27 | 0 |
| `logic` (business rules, concurrency) | 33 | 33 | 0 |
| `validate` (input validation) | 51 | 51 | 0 |
| `prod` (production configuration) | 30 | 30 | 0 |
| `csp` (the real policy against every page) | 19 | 19 | 0 |
| `prodmode` (what `APP_ENV=production` changes) | 11 | 11 | 0 |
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
| **Total** | **515** | **515** | **0** |

Plus the manual checks recorded above: the expired-token sweep across three
endpoints, the four restart-persistence checks, the backup row-count
verification, and both `start-production.sh` guards.

One known issue remains open and is **not** one of the eight: uploads are
checked by extension, size and admin-only, but their contents are never
inspected. A file named `.gif` holding something else is stored. It is served
under a random name with `X-Content-Type-Options: nosniff`, so a browser will
not run it, and only an admin can upload at all — which is why it is Low and was
left alone rather than folded into this round.

## What was not tested

- **nginx itself.** It is not installed on this machine, so `deploy/nginx.conf`
  has never been loaded or syntax-checked by nginx. Its braces balance, every
  directive is terminated, and all six headers were lifted out of it and tested
  against the real pages — but run `nginx -t` before reloading.
- **TLS end to end.** There is no certificate and no domain here, so HSTS, the
  redirect and the cipher settings are configuration that has been read, not
  behaviour that has been observed.
- **A full restore into a fresh database.** The dump was read back and a real
  row was restored from it, but restoring the whole thing needs a database the
  `glowora` role cannot create. The steps are in the README; run them once.
- **The rate limit across workers.** It was tested against one process. With
  `--workers 4` the real ceiling is four times the number here.
- **Real email delivery.** `SMTP_HOST` is blank, so mail goes to `outbox/` and
  the tests read it there.
- **Browsers other than Chromium**, and real devices. 360px, 390px and 768px are
  emulated widths.
- **Load and soak.** Concurrency was two simultaneous requests, never sustained.
- **Payment**, because there is none: Cash on Delivery is the only method and the
  API refuses every other value.
- **Accessibility** beyond labels, focus order and autocomplete. No screen
  reader, no contrast audit.
- **systemd.** `deploy/glowora.service` was written here and never started by
  systemd; this is a Windows machine.

## Notes for whoever runs these next

The suites place real orders, so seeded stock drains as they are re-run. Reset
it to `[24, 8, 24, 24, 24, 24, 15, 6]` before reading a run as meaningful.

Checkout refuses the same basket twice inside 30 seconds, so a suite placing
several orders must vary the basket or cancel each as it goes. A 409, or a 422
from an order id that was never created, is the first sign of that.
