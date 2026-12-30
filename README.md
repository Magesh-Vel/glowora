# Glowora

A cosmetics store built to a 7-page wireframe: HTML/CSS/JavaScript on the front,
FastAPI + PostgreSQL + SQLAlchemy + Pydantic + JWT on the back.

## Run it

1. Create the database:
   `psql -U postgres -c "CREATE DATABASE glowora"`
2. `python -m venv venv`, activate it, then `pip install -r requirements.txt`
3. Copy `.env.example` to `.env` and fill in both values.
   Generate a key with `python -c "import secrets; print(secrets.token_hex(32))"`.
4. `python seed.py` — adds sample products, offers and placeholder images.
5. `.\run.ps1` on Windows, or `uvicorn app.main:app --reload`.
   Open <http://localhost:8000>.

Run both commands from this folder: the app serves `static/` by relative path.

**Admin:** register on the site, then `python seed.py you@mail.com` and log in again.
**Reset everything:** `python seed.py --reset` drops and recreates every table.

## Email

The site sends four kinds of mail: a **confirm your email** link when somebody
registers, a **password reset** link when somebody asks for one, a **low stock**
warning to every admin when a product needs restocking, and a **cancellation**
notice when an order is called off.

Leave `SMTP_HOST` blank and no mail is sent: each one is printed to the terminal
and written to `outbox/`, which is enough to develop against — open the file and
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
| Confirm email | `#/verify/:token` | Opens from the sign-up email and confirms the address |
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
| Email confirmation | `GET/POST /api/verify`, `POST /api/resend-verification` |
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
  mail is down the copy still lands in `outbox/` and the product stays on the
  Stock Alerts page, so nothing is lost.
- **New columns** are added by `migrate()` in `app/db.py`, which runs at start-up.
  `create_all()` only ever makes missing tables, so a column added later needs an
  `ALTER TABLE ... ADD COLUMN IF NOT EXISTS`. Each statement is safe to re-run.
- **Password reset** emails a one-time link that expires in 30 minutes, capped at
  5 requests an hour per account. Only a SHA-256 of the token is stored, so a leaked
  database cannot be used to reset anyone's password, and `/api/forgot-password`
  always answers the same whether or not the address is registered.
- **New accounts must confirm their email before ordering.** Registering works as
  before and signs them straight in, so they can browse, search and fill a cart.
  `POST /api/orders` is the only thing refused (403) until the emailed link is
  opened — the check is on the server, so hiding the button is only a courtesy.
  The link lasts a day, works once, and **Send it again** is capped at 5 an hour.
  Accounts that existed before this feature count as confirmed, so the column is
  added with `DEFAULT TRUE` while new rows are inserted `False`; that is why the
  model default and the migration default differ on purpose.
- **Changing a password signs out every device.** `users.token_version` goes into
  each JWT and is checked on every request, so tokens issued earlier stop working.
  Changing it from Account returns a fresh token, keeping that device signed in.
- **Emailed-link timestamps are `TIMESTAMPTZ`.** A plain `TIMESTAMP` keeps the clock reading
  without the zone, so an expiry written in UTC reads back as local time and a link
  looks hours fresher than it is. The rest of the tables still use plain `TIMESTAMP`,
  which only affects dates shown on screen.
- **Uploads** accept JPG/PNG/WEBP/GIF up to 2 MB, are renamed randomly and land in
  `static/uploads/`.

## Database driver

SQLAlchemy 2.1+ maps plain `postgresql://` URLs to psycopg 3, so this project uses
`psycopg[binary]`. If you pin SQLAlchemy 2.0 with `psycopg2-binary` instead, write
the URL as `postgresql+psycopg2://`.

## Not built

Online payment of any kind — Cash on Delivery is the only method, and the API
rejects every other payment value.
