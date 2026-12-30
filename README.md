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
| Orders | `#/orders`, `#/orders/:id` | History table and a status timeline per order |
| Wishlist | `#/wishlist` | Saved products |
| Addresses | `#/addresses` | Saved delivery addresses |
| Admin | `#/admin/...` | Dashboard, products, orders, customers, offers, reviews, stock alerts, reports |

## API

Interactive docs at `/docs`. Send `Authorization: Bearer <token>` for anything
that is not public.

| Area | Endpoints |
|---|---|
| Auth | `POST /api/register`, `POST /api/login`, `GET/PUT /api/me`, `PUT /api/me/password` |
| Catalogue | `GET /api/products`, `GET /api/products/{id}` |
| Wishlist | `GET /api/wishlist`, `POST/DELETE /api/wishlist/{id}` |
| Addresses | `GET/POST /api/addresses`, `PUT/DELETE /api/addresses/{id}` |
| Offers | `GET /api/offers`, `GET /api/offers/check` |
| Orders | `POST/GET /api/orders`, `GET /api/orders/{id}` |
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
- **New columns** are added by `migrate()` in `app/db.py`, which runs at start-up.
  `create_all()` only ever makes missing tables, so a column added later needs an
  `ALTER TABLE ... ADD COLUMN IF NOT EXISTS`. Each statement is safe to re-run.
- **Uploads** accept JPG/PNG/WEBP/GIF up to 2 MB, are renamed randomly and land in
  `static/uploads/`.

## Database driver

SQLAlchemy 2.1+ maps plain `postgresql://` URLs to psycopg 3, so this project uses
`psycopg[binary]`. If you pin SQLAlchemy 2.0 with `psycopg2-binary` instead, write
the URL as `postgresql+psycopg2://`.

## Not built

Online payment of any kind — Cash on Delivery is the only method, and the API
rejects every other payment value. Also email delivery (verification and
password reset), so stock alerts appear in the admin area rather than by email.
