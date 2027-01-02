# Glowora

A cosmetics store built to a 7-page wireframe: HTML/CSS/JavaScript on the front,
FastAPI + PostgreSQL + SQLAlchemy + Pydantic + JWT on the back.

The browser half is in `glowora-frontend/`, the FastAPI half in
`glowora-backend/`, and the backend serves the frontend: there is one process,
not two. `glowora-backend/app/main.py` finds the frontend from its own location
rather than from the working directory, so the two folders have to stay
siblings, but you can start the app from anywhere.

Everything needed to run and work on it is in this file, in short form.
`docs/` has more:

- [Setting it up on another PC](docs/setup-on-a-new-pc.md) — the same steps
  spelled out one command at a time, from a bare Windows machine, without
  `run.ps1`.
- [How it works, file by file](docs/how-it-works.md) — what every file is and
  how the pieces fit together.
- [The production-readiness audit](docs/TEST_REPORT.md) — run on
  30 December 2026.
- [Image credits](docs/image-credits.md) — where each photograph came from.

## Run it

1. Create the database:
   `psql -U postgres -c "CREATE DATABASE glowora"`
2. `python -m venv venv`, activate it, then
   `pip install -r glowora-backend/requirements.txt`
3. In `glowora-backend/`, copy `.env.example` to `.env` and fill in both values.
   Generate a key with `python -c "import secrets; print(secrets.token_hex(32))"`.
4. `python glowora-backend/seed.py` — adds sample products, offers and
   placeholder images.
5. `.\run.ps1` on Windows, or `cd glowora-backend` and
   `uvicorn app.main:app --reload`. Open <http://localhost:8000>.

That is the development setup, and `--reload` belongs to it. Putting this on a
real server takes more than this — see [Production mode](#production-mode).

`uvicorn` has to be started from inside `glowora-backend/`, because that is
the folder that must be on `sys.path` for `app.main` to import — `glowora-backend`
cannot be part of the module path itself, since a hyphen is not legal in a Python
name. `.\run.ps1` changes directory for you.

**Admin:** register on the site, then `python glowora-backend/seed.py you@mail.com`
and log in again.
**Reset everything:** `python glowora-backend/seed.py --reset` drops and recreates
every table.

## Email

The site sends three kinds of mail: a **password reset** link when somebody asks
for one, a **low stock** warning to every admin when a product needs restocking,
and a **cancellation** notice when an order is called off.

Leave `SMTP_HOST` blank and no mail is sent: each one is printed to the terminal
and written to `glowora-backend/outbox/`, which is enough to develop against — open the file and
click the link. Fill the `SMTP_*` values in `.env` to send for real; Gmail needs an
**App Password**, not your normal one. Set `APP_URL` to wherever the site is
reachable, since every link is built from it. Sending uses Python's built-in
`smtplib`, so there is no extra package, and a mail failure never breaks the
request or reveals whether an address is registered.

## Pages

| Page | Route | What it does |
|---|---|---|
| Home | `#/` | Hero, categories, featured products, live offer codes |
| Shop | `#/shop` | Search, category / price / availability filters, sorting, result count |
| Categories | `#/categories` | Four categories, each with a preview row |
| Offers | `#/offers` | Every live coupon code |
| Product | `#/product/:id` | Gallery, star rating, reviews, quantity stepper, related products |
| Cart | `#/cart` | Line editing, saved addresses, coupon, delivery, Cash on Delivery |
| Account | `#/account` | Profile and password |
| Password reset | `#/forgot`, `#/reset/:token` | Ask for a link, then choose a new password |
| Orders | `#/orders`, `#/orders/:id` | History table, a status timeline per order, and cancelling |
| Wishlist | `#/wishlist` | Saved products |
| Addresses | `#/addresses` | Saved delivery addresses |
| Admin | `#/admin/...` | Dashboard, products, orders, customers, offers, reviews, stock alerts, reports |

## API

Interactive docs at `/docs`. Send `Authorization: Bearer <token>` for anything
that is not public.

| Area | Endpoints |
|---|---|
| Auth | `POST /api/register`, `POST /api/login`, `GET/PUT /api/me`, `PUT /api/me/password` |
| Password reset | `POST /api/forgot-password`, `GET/POST /api/reset-password` |
| Catalogue | `GET /api/products`, `GET /api/products/{id}` |
| Wishlist | `GET /api/wishlist`, `POST/DELETE /api/wishlist/{id}` |
| Addresses | `GET/POST /api/addresses`, `PUT/DELETE /api/addresses/{id}` |
| Offers | `GET /api/offers`, `GET /api/offers/check` |
| Orders | `POST/GET /api/orders`, `GET /api/orders/{id}`, `POST /api/orders/{id}/cancel` |
| Reviews | `GET /api/products/{id}/reviews`, `POST /api/reviews`, `PUT/DELETE /api/reviews/{id}` |
| Admin | `/api/admin/dashboard`, `/report`, `/customers`, `/products`, `/offers`, `/reviews`, `/alerts`, `PATCH /api/admin/orders/{id}` |
| Products (admin) | `POST/PUT/DELETE /api/products`, `POST /api/upload` |

`GET /api/products` returns `{"items": [...], "total": n}` and accepts
`q`, `category`, `sort`, `min_price`, `max_price`, `availability`, `limit`, `offset`.
Every product carries `rating` (a one-decimal average, or `null`) and `reviews` (a count).
`low_stock_at` is admin-only and never appears in a shopper-facing reply.

## How some things work

- **Passwords** are PBKDF2-SHA256 with 600,000 iterations and a per-user salt.
  Login always hashes once, even for an unknown email, so timing does not reveal
  which accounts exist.
- **Emails** are stored and compared in lower case, so one address cannot be
  registered twice under different capitalisation.
- **`SECRET_KEY`** must be at least 32 characters; the app refuses to start otherwise.
- **Checkout** locks each product row (`SELECT … FOR UPDATE`) in product-id order,
  so concurrent orders cannot oversell and cannot deadlock. If any line is short
  the whole order rolls back and no stock moves.
- **Order status moves one step forward.** `Placed -> Confirmed -> Processing ->
  Shipped -> Delivered`, in `STATUSES`. Going back, or skipping a step, is refused with
  a message naming the step that comes next, so the history a customer reads is the
  history that happened. Setting the status it already has is a harmless no-op, so a
  double-click on the admin page is not an error.
- **One checkout cannot be sent twice.** The Place Order button disables itself on
  the first click, and the server backs that up: it locks the customer's own row,
  then refuses a basket identical to one they placed in the last 30 seconds
  (`DUPLICATE_WINDOW`), which is what a dropped connection, a retry or a second tab
  produces. Cancelled orders are ignored by that check, so re-ordering after a
  change of mind still works. Two lines of the same product in one order are added
  together into a single line rather than billed twice, and the 20-per-product cap
  is applied to the merged quantity.
- **What counts as filled in.** Text fields are trimmed before they are checked,
  because `min_length=1` alone accepts `"   "` — a space is a character. A name or
  an address of nothing but spaces is refused, in the browser and again on the
  server. Passwords are the exception: they are left exactly as typed, since a space
  in one is part of it. They are capped at 128 characters (`MAX_PASSWORD`); the
  length does not affect hashing cost, as PBKDF2 folds the password into a
  fixed-size key first, so this is a sane bound rather than a defence.
- **Phone numbers** must be an Indian mobile: 10 digits starting 6, 7, 8 or 9
  (`PHONE_RE`), checked at checkout, in the address book and on the profile, where
  it stays optional but must be real if given. The browser enforces the same
  pattern, so the message arrives next to the field.
- **Totals** are always recomputed on the server. Delivery is free above INR 999,
  otherwise INR 49.
- **Deleting a product** hides it (`active = false`) rather than removing the row,
  so past orders still show what was bought.
- **Reviews** may only be written by a customer who has an order containing that
  product, checked on the server; one review per customer per product, enforced by
  a unique constraint. Authors may edit or delete their own; an admin may delete any
  from `#/admin/reviews`. Averages are computed in SQL, never in the browser.
- **Low stock alerts** use each product's own `low_stock_at` level, set with
  *Alert me below* on the Products page and 10 by default. `#/admin/alerts` lists
  everything at or under its level, most urgent first, and the admin menu carries a
  count badge. A level of 0 switches the alert off, but zero stock is always listed.
- **Cancelling returns the stock.** Every line is added back, each row locked the
  same way checkout locks it. A customer may cancel only while the order still says
  *Placed*; an admin may cancel anything that is not yet *Delivered*, since undoing
  a delivered order is a return. `Cancelled` is deliberately kept out of `STATUSES`
  and out of the `Status` schema: it is an end state, not a step, and it needs its
  own endpoint because the stock has to go back. A cancelled order cannot be moved
  on again, or the same stock would be sold twice.
- **Recent Cancellations** on the dashboard shows the same facts the cancellation
  email carries — who, when, the reason, the total, and whether the customer or
  the shop called it off — so there is no need to dig through an inbox. The five
  newest are shown, with a link on to the full order list. `orders.cancelled_by`
  records this; it is blank on orders cancelled before the column existed, and an
  admin cancelling their own order counts as the customer.
- **Cancelling emails both sides, as appropriate.** The customer always gets a
  confirmation, even when they cancelled it themselves, because a Cash on Delivery
  order leaves no other paper trail; the wording switches between *You cancelled*
  and *We have cancelled* to match. Every admin is told only when a customer did
  it, so nobody keeps packing it — there is no point mailing an admin about their
  own click. An admin cancelling their own order gets the customer confirmation
  and nothing else.
- **Cancelled orders do not count as business.** They are left out of the dashboard
  totals, the sales report and each customer's spend, and they no longer earn the
  right to review the product. The dashboard says how many it left out, so the
  Orders figure is not a puzzle.
- **Low stock emails** go to every admin the moment a product first drops to zero
  or below its level, whether that was a customer's order, a stock edit or a level
  change. One email covers every product in the same order, worst first.
  `products.alerted` stops it nagging: it is set when the alert is raised and
  cleared when the product is restocked above its level, which arms it again.
  The flag means "an alert was raised", not "it reached an inbox" — gating it on
  delivery would re-send on every later order whenever `SMTP_HOST` is blank. If
  mail is down the copy still lands in `glowora-backend/outbox/` and the product stays on the
  Stock Alerts page, so nothing is lost.
- **New columns** are added by `migrate()` in `glowora-backend/app/db.py`, which runs at start-up.
  `create_all()` only ever makes missing tables, so a column added later needs an
  `ALTER TABLE ... ADD COLUMN IF NOT EXISTS`. Each statement is safe to re-run.
- **Password reset** emails a one-time link that expires in 30 minutes, capped at
  5 requests an hour per account. Only a SHA-256 of the token is stored, so a leaked
  database cannot be used to reset anyone's password, and `/api/forgot-password`
  always answers the same whether or not the address is registered.
- **Changing a password signs out every device.** `users.token_version` goes into
  each JWT and is checked on every request, so tokens issued earlier stop working.
  Changing it from Account returns a fresh token, keeping that device signed in.
- **Emailed-link timestamps are `TIMESTAMPTZ`.** A plain `TIMESTAMP` keeps the clock reading
  without the zone, so an expiry written in UTC reads back as local time and a link
  looks hours fresher than it is. The rest of the tables still use plain `TIMESTAMP`,
  which only affects dates shown on screen.
- **Uploads** accept JPG/PNG/WEBP/GIF up to 2 MB, are renamed randomly and land in
  `glowora-frontend/uploads/`.

## Production mode

The laptop setup above is not a deployment. `APP_ENV` defaults to `development`.
Set it to `production` and the app closes `/docs`, `/redoc` and
`/openapi.json`, and **refuses to start** while any account looks like a
development one (`@test.com`, `@example.com`, `admin@admin.com`). That last
check is deliberate: a convenient admin left over from building is an open door
once the site is public, and a check that stops the process is worth more than a
line in a checklist.

So, before switching it on: register on the site with your own address, then
`python glowora-backend/seed.py you@your-domain.com` to make it an admin, and delete the
development accounts — production will not start until they are gone. Give it a
fresh 32-character `SECRET_KEY` too, and point `APP_URL` at wherever the site is
actually reachable, since every emailed link is built from it. A new
`SECRET_KEY` signs everyone out, which is the right move if it was ever exposed.

Run it without `--reload` — that file watcher is for development — bound to
`127.0.0.1` only, behind a proxy that terminates TLS and carries the security
headers. The app sets none of those itself. Server and proxy configuration is
not kept in this repository.

**The pages carry no inline anything.** There is no inline `<script>` and no
`style="..."` attribute anywhere — the helper classes at the foot of
`glowora-frontend/style.css`
exist for exactly that, so a `script-src` / `style-src` policy that omits
`'unsafe-inline'` can be set in front of the app. Under such a policy an inline
style you add will simply stop applying, and the browser console will say why;
add a class instead. Where a value genuinely comes from data, such as the height
of a bar in the sales chart, set it in script with `el.style.height = ...`,
which CSP does not count as an inline style.

**Failed sign-ins are limited in the app.** It allows 8 failed attempts per
email per 15 minutes, counted in memory — so the true ceiling is that times the
number of workers, which is the trade for a failed login never touching the
database. That catches one account being guessed at, not one address spraying
many accounts; a per-IP limit in the proxy is what does that. Behind more than
one machine, move the app-side count into Redis.

## Backing up and restoring

Take a backup before every deployment and before any schema change. `-Fc` is
PostgreSQL's own compressed format, which `pg_restore` can read selectively.

```sh
# back up
pg_dump -h localhost -U glowora -d glowora -Fc -f glowora-$(date +%Y%m%d-%H%M%S).dump

# check it is readable, and see what is in it, before trusting it
pg_restore --list glowora-20261230-161044.dump
```

A dump you have never restored is a hope, not a backup. Restore it into a
scratch database and look:

```sh
createdb -h localhost -U postgres glowora_restore_test
pg_restore -h localhost -U postgres -d glowora_restore_test glowora-20261230-161044.dump
psql -h localhost -U postgres -d glowora_restore_test -c "select count(*) from orders"
dropdb -h localhost -U postgres glowora_restore_test
```

To put one table or one row back without touching the rest, extract it first
and read it before running anything:

```sh
pg_restore --data-only --table=wishlist -f wishlist.sql glowora-20261230-161044.dump
```

To restore over a live database, stop the app first, or `pg_restore` will fight
open connections: stop it, restore with `--clean --if-exists`, then start it
again.

## Database driver

SQLAlchemy 2.1+ maps plain `postgresql://` URLs to psycopg 3, so this project uses
`psycopg[binary]`. If you pin SQLAlchemy 2.0 with `psycopg2-binary` instead, write
the URL as `postgresql+psycopg2://`.

## Not built

Online payment of any kind — Cash on Delivery is the only method, and the API
rejects every other payment value. Email confirmation of new accounts: anybody
who registers can order straight away.
