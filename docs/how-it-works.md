# How Glowora works, file by file

A map of the repository: what each file is, what it contains, and how the
pieces fit together. The README tells you how to *run* the project; this tells
you where things *are* and why they sit where they do.

Accurate as of commit `d43b268` (the frontend/backend split).

---

## The shape of it in one minute

Glowora is **one process, not two.** The FastAPI backend serves the API *and*
the browser files. There is no Node, no bundler, no build step: the browser
gets the same `app.js` that is on disk.

```
glowora/
├── run.ps1                  the development launcher (Windows)
├── .gitignore
├── README.md                how to run it, and why things work the way they do
│
├── glowora-backend/         Python. FastAPI + SQLAlchemy + PostgreSQL
│   ├── .env                 real secrets — NOT in git, you create this
│   ├── .env.example         the template to copy
│   ├── requirements.txt     pinned dependencies
│   ├── seed.py              sample data, admin promotion, full reset
│   ├── app/
│   │   ├── __init__.py      empty; it just makes `app` a package
│   │   ├── db.py            tables and migrations
│   │   ├── mail.py          composing and sending email
│   │   └── main.py          every route, all validation, all business rules
│   └── outbox/              emails written to disk in dev — NOT in git
│
├── glowora-frontend/        Browser. Plain HTML/CSS/JS, no framework
│   ├── index.html           the only HTML file
│   ├── style.css            all styling
│   ├── app.js              every page and all behaviour
│   ├── img/                 13 product and category photographs
│   └── uploads/             admin-uploaded images — NOT in git
│
├── docs/
│   ├── how-it-works.md      this file
│   ├── TEST_REPORT.md       a dated QA audit (30 Dec 2026)
│   └── image-credits.md     where each photograph came from
│
└── venv/                    the virtualenv — NOT in git
```

**Why the two folders must stay siblings.** `app/main.py` works out where the
frontend is from its own location on disk — `parents[2] / "glowora-frontend"` —
not from the working directory. Rename or move either folder and the backend
serves nothing. Nothing else depends on the layout.

---

## What actually happens when someone opens the site

This is the whole request cycle. Worth reading once; most confusion about this
codebase dissolves after it.

1. **Browser asks for `/`.** FastAPI has a catch-all mount at the bottom of
   `main.py` — `app.mount("/", StaticFiles(directory=STATIC, html=True))` —
   which hands back `glowora-frontend/index.html`.

2. **`index.html` loads two files and stops.** It is 55 lines: a header, an
   empty `<main id="view">`, a footer, a toast div, and `<script src="app.js">`.
   It contains no page content at all.

3. **`app.js` reads `location.hash` and draws the page.** Everything after the
   `#` is the route — `#/shop`, `#/product/3`, `#/admin/orders`. `route()` looks
   the name up in a `pages` object and calls that function, which fetches what
   it needs and writes HTML into `#view`.

4. **Each page calls the API.** `api("/products")` issues
   `fetch("/api/products")` with the JWT from `localStorage` in an
   `Authorization: Bearer` header when there is one.

5. **FastAPI answers.** The matching route in `main.py` validates the input with
   a Pydantic model, opens a database session, applies the rules, returns JSON.

Two consequences worth holding on to:

- **Routes never hit the server.** Navigation is a hash change, so the server
  only ever serves `index.html` once. Deep links work because the browser asks
  for `/` and `app.js` reads the hash afterwards.
- **The URL order in `main.py` matters.** The static mount is a catch-all at
  `/`, so it is registered *last*, after every `/api/...` route. Move it up and
  the API disappears.

---

## Root files

### `run.ps1` — 20 lines

The development launcher, and the only file that knows the project layout from
outside. It does three things in order:

1. `Set-Location` into `glowora-backend/`.
2. Read `.env` line by line and set each `KEY=value` as a real environment
   variable.
3. Run `venv\Scripts\uvicorn.exe app.main:app --reload`.

**Why it changes directory.** `app.main` has to be importable, which means the
folder *containing* the `app` package must be on `sys.path`. `glowora-backend`
cannot be part of the module path itself — a hyphen is not legal in a Python
name, so `glowora-backend.app.main` is a syntax error. Running from inside the
folder sidesteps that entirely.

`--reload` restarts the server on every save. It is a development convenience
and belongs nowhere near a real server: it runs a single worker and watches the
filesystem.

### `.gitignore` — 6 lines

Keeps four things out of git: `.env` (secrets), `venv/` (rebuildable and
machine-specific), `__pycache__/` and `*.pyc`, `glowora-frontend/uploads/` and
`outbox/` (both generated at runtime).

The `.env` and `outbox/` rules carry no leading slash, so they match at any
depth — which is why moving `.env` into `glowora-backend/` needed no change
here.

### `README.md` — 276 lines

The front door. Setup steps, the page and API tables, a long "How some things
work" section explaining the reasoning behind the tricky decisions (stock
locking, duplicate orders, token invalidation, timezone handling), production
mode, and backup/restore commands. Read its "How some things work" section
before changing any business rule — most of the non-obvious choices are
explained there with their reasons.

---

## The backend — `glowora-backend/`

### `.env.example` — 21 lines, and your `.env`

`.env.example` is the template, committed. You copy it to `.env`, which is
ignored by git and holds the real values.

| Variable | What it does |
|---|---|
| `DATABASE_URL` | PostgreSQL connection string |
| `SECRET_KEY` | signs JWTs; must be 32+ characters or the app refuses to start |
| `APP_ENV` | `development` or `production` — see below |
| `APP_URL` | the base for every emailed link |
| `SMTP_*`, `MAIL_FROM` | outgoing mail; leave `SMTP_HOST` blank to write to `outbox/` instead |

`.env` is loaded in two independent ways, which is deliberate: `run.ps1` sets
the variables before uvicorn starts, and `app/db.py` also calls
`load_dotenv()` on `glowora-backend/.env`. The second is what makes
`python seed.py` work on its own, without the launcher.

### `requirements.txt` — 11 lines

Every version is pinned exactly — `fastapi==0.170.1`, `sqlalchemy==2.1.10`,
`psycopg[binary]==3.3.11`, `pydantic[email]==2.14.4`, `PyJWT==2.15.1`,
`uvicorn[standard]==0.58.0`, `python-dotenv==1.2.5`,
`python-multipart==0.0.37` — so a fresh install cannot quietly pick up a new
major version. Raise them on purpose: change a line, reinstall, re-test.

Note `psycopg[binary]`, which is psycopg **3**. SQLAlchemy 2.1+ maps plain
`postgresql://` URLs to psycopg 3. With psycopg2 you would have to write
`postgresql+psycopg2://` in the URL instead.

### `app/__init__.py` — empty

Zero bytes, and that is correct. Its only job is to make `app` an importable
package so `app.main:app` resolves.

### `app/db.py` — 179 lines

Tables and schema evolution. Nothing else — no business logic lives here.

- Loads `.env`, creates the `engine` from `DATABASE_URL`, and builds a
  `Session` factory.
- Defines **nine** SQLAlchemy models: `User` (`users`), `Product`
  (`products`), `Address` (`addresses`), `Wishlist` (`wishlist`), `Offer`
  (`offers`), `PasswordReset` (`password_resets`), `Review` (`reviews`),
  `Order` (`orders`) and `Item` (`order_items`).
- Ends with `LATER_COLUMNS` and `migrate()`.

**How migrations work here.** `Base.metadata.create_all()` only ever creates
*missing tables* — it will never add a column to a table that already exists.
So every column added after the first release is listed in `LATER_COLUMNS` as
an `ALTER TABLE ... ADD COLUMN IF NOT EXISTS`, and `migrate()` runs the whole
list at start-up. Each statement is safe to re-run, which is what makes that
possible. There is no Alembic and no migration history; the list *is* the
history.

The last entry is a `DO $$ ... $$` block rather than an `ALTER`, because it
converts the `password_resets` timestamps from `TIMESTAMP` to `TIMESTAMPTZ`
and has to read the old values back in whatever zone they were written in. It
guards itself with an `information_schema` check so it only fires on a database
that still has the old column type.

**To add a column:** add the field to the model *and* append an
`ADD COLUMN IF NOT EXISTS` line to `LATER_COLUMNS`. Doing only the first leaves
existing databases broken.

### `app/mail.py` — 258 lines

Composing and sending email. No web framework here; it is plain `smtplib`, so
it adds no dependency.

- `settings()` reads the `SMTP_*` values **fresh on every call**, so editing
  `.env` takes effect without a restart.
- `send()` is the one exit point. With `SMTP_HOST` blank it prints the message
  and writes it to `glowora-backend/outbox/` as a timestamped `.txt`; with a
  host set it sends for real over SSL or STARTTLS.
- The rest are body builders, each returning a `(subject, body)` pair:
  `reset_email()`, `low_stock_email()`, `order_cancelled_customer()` and
  `order_cancelled_admin()`.
- `grouped()` and `_money()` format rupee amounts in the Indian digit grouping
  (1,00,000 rather than 100,000).

**A mail failure never breaks a request.** Sending is fire-and-forget from the
route's point of view, and failures go to the `glowora.mail` logger, which
rides on uvicorn's handlers so they land in the server log rather than on
someone's terminal only.

### `app/main.py` — 1301 lines, 44 routes

The whole application. Everything that is not a table definition or an email
body is in this one file. It reads top to bottom in clear bands:

| Lines | What is there |
|---|---|
| 1–40 | imports; the business constants (`FREE_DELIVERY_OVER`, `DELIVERY_FEE`, `STATUSES`, `MAX_QTY`, `DUPLICATE_WINDOW`) |
| 42–78 | `create_all()`, `migrate()`, then the `APP_ENV` check and `refuse_test_accounts()` |
| 80–137 | the `FastAPI()` app, `get_db()`, password hashing, and the `current_user` / `maybe_user` / `admin` dependencies |
| 139–178 | shared validators — `PHONE_RE`, `not_blank()`, `tidy()`, `real_phone()` |
| 181–305 | the Pydantic request models (`Login`, `Register`, `ProductIn`, `OrderIn`, `ReviewIn`, …) |
| 307–464 | serialisers and helpers (`token()`, `shop_row()`, `order_out()`, `check_stock_alerts()`, `rating_map()`) |
| 466–1286 | the 44 routes |
| 1291–1301 | the webp mimetype registration and the static mount |

Four things in here are worth knowing before you change anything:

**Authentication is three dependencies, not middleware.** `current_user`
requires a valid token, `maybe_user` accepts one or none, `admin` requires the
user to be an admin. A route declares which it needs with `Depends(...)`, so
you can tell a route's access level from its signature alone.

**Changing a password signs out every device.** `users.token_version` goes into
each JWT and is verified on every request. Bump it and every token issued
earlier stops working.

**Login timing does not leak which accounts exist.** `DUMMY_HASH` is hashed
against an unknown email so the work done is the same either way, and failures
are counted in memory — 8 per email per 15 minutes — so a failed login never
touches the database.

**Checkout locks rows in product-id order.** `SELECT … FOR UPDATE` in a fixed
order means concurrent orders can neither oversell nor deadlock. If any line is
short the whole order rolls back. There is also a duplicate guard: an identical
basket from the same customer within `DUPLICATE_WINDOW` (30 seconds) is
refused, which is what a dropped connection or a second tab produces.

**`APP_ENV=production` changes two things.** It closes `/docs`, `/redoc` and
`/openapi.json`, and it **refuses to start** while any account looks like a
development one (`@test.com`, `@example.com`, `admin@admin.com`). That second
check stops the process on purpose — a leftover convenience admin is an open
door once the site is public.

### `seed.py` — 109 lines

Three jobs, picked by argument:

```sh
python seed.py                 # 8 sample products, 3 coupon codes, placeholder images
python seed.py you@mail.com    # promote that registered user to admin
python seed.py --reset         # drop every table, recreate, reseed
```

`placeholder()` writes a small SVG per product — a coloured square with the
product's initials — into `glowora-frontend/uploads/`, so every product has an
image before anyone uploads a real one. `--reset` is destructive and drops
every table.

### `outbox/` — created at runtime

Where emails land when `SMTP_HOST` is blank. One timestamped `.txt` per
message. Git-ignored, and `mail.py` recreates it on demand, so deleting it is
harmless — open the newest file and click the link inside to test password
reset without any mail account.

---

## The frontend — `glowora-frontend/`

### `index.html` — 55 lines

The only HTML file in the project, and it holds no page content. A header with
the brand, nav links, a search box and a cart link; an empty
`<main id="view">`; a footer; a toast div. `app.js` writes everything else.

Two details: the search form sits *inside* `.nav` so it lands mid-header on a
wide screen, and the cart link sits *outside* it so the count stays visible
when the mobile menu is closed.

### `style.css` — 661 lines

All the styling, in 20 commented sections, hand-written with no framework.

The top is a `:root` block of custom properties — `--ink`, `--plum`, `--blush`,
`--line`, `--radius`, `--shadow`, plus `--content: 1280px`,
`--gutter: clamp(16px, 5vw, 64px)` and `--tap: 44px` (the minimum tap target).
Change a colour or the page width there and it changes everywhere.

Five breakpoints — 1000px, 900px, 760px, 640px and 641px — plus a
`prefers-reduced-motion` block that disables every transition.

**The "small helpers" section at the bottom matters more than it looks.** Those
classes exist so the markup needs no `style="..."` attributes anywhere, which
is what lets a Content-Security-Policy without `'unsafe-inline'` be put in
front of the app. If you add an inline style under such a policy it silently
stops applying. Add a class instead. Where a value genuinely comes from data —
the height of a bar in the sales chart — it is set in script with
`el.style.height = ...`, which CSP does not count as an inline style.

### `app.js` — 3265 lines

The entire front end: router, state, API client and every page.

**Top (lines 1–36): the foundations.** `$` and `$$` query helpers, `esc()`
which HTML-escapes every interpolated value, `money()` for rupee formatting,
and `store` — a thin wrapper over `localStorage` holding the token, admin flag,
name, cart and pending coupon.

**`api()` (line 39)** is the single gateway to the backend. It attaches the
bearer token, sets the content type, and turns an error response into a thrown
`Error` carrying the server's message — which is why every page can rely on
`try/catch` and show what the server actually said.

**`pages` (line 415)** is where the pages are registered, keyed by route name. Fifteen
entries: home (`""`), `categories`, `offers`, `shop`, `product`, `cart`,
`wishlist`, `account`, `addresses`, `orders`, `login`, `forgot`, `reset`,
`help`, `admin`. The admin page then branches internally into dashboard,
products, orders, customers, offers, reviews, alerts and reports.

**`route()` (line 3178)** is the router. It parses the hash into
`{ name, arg, query }`, marks the active nav link, closes the mobile menu,
shows "Loading…", awaits the page function, and catches anything thrown into a
visible error message. `go()` exists because assigning a hash that is already
set fires no `hashchange` event — without it, the search re-rendered twice.

**Bottom: delegated event listeners.** A single document-level `click` handler
covers add-to-cart, wishlist toggles and quantity steppers, so freshly-written
HTML needs no rebinding. A `blur` handler trims whitespace from text inputs,
matching the server's `tidy()`.

**Duplicated constants are deliberate.** `FREE_DELIVERY_OVER`, `DELIVERY_FEE`,
`CATS` and `STATUSES` appear in both `app.js` and `main.py`. The server's
copies decide; the browser's exist so no page hardcodes a figure in its text.
**Change one and you must change the other** — the comments at the top of each
file say so.

### `img/` — 13 WebP files, 540 KB

Product photographs and the four category tiles, from Pexels. Committed to git.
`docs/image-credits.md` records each source.

### `uploads/` — created at runtime

Where admin uploads land (JPG/PNG/WEBP/GIF, 2 MB max, renamed randomly) and
where `seed.py` writes its placeholder SVGs. Git-ignored, so a fresh clone has
none until you run the seed.

It sits under the frontend because it is served as static content at
`/uploads/...` by the same catch-all mount, but it is *written* by the backend
in `main.py`. That is the one place the two halves share a directory.

---

## `docs/`

- **`how-it-works.md`** — this file.
- **`TEST_REPORT.md`** (286 lines) — a production-readiness audit run on
  30 December 2026 against branch `qa-production-audit`. Historical: it still
  refers to a `deploy/` folder that has since been removed, and to the
  pre-split layout. Left as written, because editing a dated audit to match
  today's tree would falsify the record.
- **`image-credits.md`** (59 lines) — the Pexels source of each photograph.
  The licence requires no attribution, so this exists as a record rather than
  an obligation.

---

## Where to change what

| You want to… | Go to |
|---|---|
| Add or change an API endpoint | `glowora-backend/app/main.py` |
| Add a database column | `app/db.py` — the model **and** `LATER_COLUMNS` |
| Change delivery cost or the free-delivery threshold | `main.py` lines 26–27, **and** `app.js` line 13 |
| Change order statuses | `main.py` line 29, **and** `app.js` line 18 |
| Change an email's wording | `app/mail.py` |
| Add or change a page | `glowora-frontend/app.js` — add to `pages` |
| Change colours, spacing, breakpoints | `glowora-frontend/style.css` — `:root` at the top |
| Change the header or footer | `glowora-frontend/index.html` |
| Change sample data | `glowora-backend/seed.py` |
| Change how the app starts in dev | `run.ps1` |

---

## Three things that will catch you out

1. **The two top folders must stay siblings and keep their names.**
   `main.py` resolves the frontend as `parents[2] / "glowora-frontend"`.

2. **`uvicorn` must start from inside `glowora-backend/`.** `app.main` needs
   that folder on `sys.path`, and the hyphen in `glowora-backend` means it can
   never be part of a module path. `run.ps1` handles this; remember it if you
   start uvicorn by hand.

3. **`.env` is not in git.** A fresh clone has `.env.example` only. Copy it to
   `glowora-backend/.env` — at the root it will not be found.
