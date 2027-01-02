import os, hashlib, hmac, secrets, re
import mimetypes
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Annotated, Literal, Optional
import jwt
from fastapi import (FastAPI, BackgroundTasks, Depends, HTTPException,
                     UploadFile, File)
from fastapi.security import HTTPBearer, HTTPAuthorizationCredentials
from fastapi.staticfiles import StaticFiles
from pydantic import AfterValidator, BaseModel, EmailStr, Field, field_validator
from sqlalchemy import select, func, delete, or_, and_
from .db import (Base, engine, Session, User, Product, Order, Item,
                 Address, Wishlist, Offer, Review, PasswordReset, migrate)
from . import mail

SECRET = os.environ["SECRET_KEY"]
if len(SECRET) < 32:
    raise RuntimeError("SECRET_KEY must be at least 32 characters. "
                       'Generate one: python -c "import secrets; print(secrets.token_hex(32))"')

STATIC = Path(__file__).resolve().parents[2] / "glowora-frontend"
UPLOADS = STATIC / "uploads"
UPLOADS.mkdir(parents=True, exist_ok=True)

FREE_DELIVERY_OVER = 999
DELIVERY_FEE = 49
# an order walks this line one step at a time and never turns back
STATUSES = ["Placed", "Confirmed", "Processing", "Shipped", "Delivered"]
# not a step in that line but an end state, so it is kept out of STATUSES and
# out of the Status schema: cancelling has to return stock, so it gets its own
# endpoint rather than riding on the status dropdown
CANCELLED = "Cancelled"
# a retry or a second tab can send one checkout twice; treat a repeat as the same order
DUPLICATE_WINDOW = timedelta(seconds=30)
# a customer may only cancel before the shop has confirmed the order
CUSTOMER_MAY_CANCEL = {"Placed"}
# once it is in their hands, undoing it is a return, which this shop does not do
ADMIN_MAY_NOT_CANCEL = {"Delivered", CANCELLED}
CATEGORIES = ["Skincare", "Makeup", "Haircare", "Body Care"]

Base.metadata.create_all(engine)
migrate()  # adds columns that arrived after the tables were first created

# ---------- which kind of machine is this ----------
# Everything that is fine on a laptop and wrong on a real server hangs off this
# one setting, so there is a single thing to get right when deploying.
APP_ENV = os.getenv("APP_ENV", "development").strip().lower()
IS_PRODUCTION = APP_ENV == "production"
if APP_ENV not in {"development", "production"}:
    raise RuntimeError(
        f'APP_ENV must be "development" or "production", not "{APP_ENV}"')


def refuse_test_accounts():
    """In production, refuse to start while a test account can still log in.

    This is the mistake worth making impossible rather than remembering: a
    convenient admin from development is an open door once the site is public.
    Emails are checked, not passwords, because hashing every candidate at
    start-up would cost seconds and still miss a weak password nobody listed.
    """
    marks = ("@test.com", "@example.com", "@example.org", "@localhost")
    with Session() as db:
        found = sorted(
            u.email for u in db.scalars(select(User))
            if u.email.endswith(marks) or u.email in {"admin@admin.com", "admin@glowora.com"})
    if found:
        raise RuntimeError(
            "APP_ENV=production, but these look like development accounts and can "
            "still log in: " + ", ".join(found) + ". Remove them, or move the real "
            "admin across first:  python seed.py you@your-domain.com")


if IS_PRODUCTION:
    refuse_test_accounts()

# The API's own documentation lists every route, admin ones included. That is a
# map worth having while building and worth not publishing.
app = FastAPI(
    title="Glowora API", version="1.0",
    docs_url=None if IS_PRODUCTION else "/docs",
    redoc_url=None if IS_PRODUCTION else "/redoc",
    openapi_url=None if IS_PRODUCTION else "/openapi.json",
)


def get_db():
    with Session() as db:
        yield db


def hashed(pw, salt=None):
    salt = salt or secrets.token_hex(16)
    return salt + "$" + hashlib.pbkdf2_hmac("sha256", pw.encode(), salt.encode(), 600_000).hex()


DUMMY_HASH = hashed("not-a-real-password")

bearer = HTTPBearer(auto_error=True)
bearer_optional = HTTPBearer(auto_error=False)


def current_user(c: HTTPAuthorizationCredentials = Depends(bearer), db=Depends(get_db)):
    try:
        claims = jwt.decode(c.credentials, SECRET, algorithms=["HS256"])
        uid = int(claims["sub"])
    except (jwt.PyJWTError, ValueError, KeyError):
        raise HTTPException(401, "Please log in again")
    user = db.get(User, uid)
    # a password change bumps token_version, retiring every earlier token
    if not user or claims.get("v", 0) != user.token_version:
        raise HTTPException(401, "Please log in again")
    return user


def maybe_user(c: Optional[HTTPAuthorizationCredentials] = Depends(bearer_optional), db=Depends(get_db)):
    if not c:
        return None
    try:
        claims = jwt.decode(c.credentials, SECRET, algorithms=["HS256"])
        user = db.get(User, int(claims["sub"]))
        return user if user and claims.get("v", 0) == user.token_version else None
    except Exception:
        return None


def admin(user=Depends(current_user)):
    if not user.is_admin:
        raise HTTPException(403, "Admin only")
    return user


# ---------- schemas ----------

# Shared field rules. They live here so every form agrees on what "a name"
# or "a phone number" means, instead of each model inventing its own.

PHONE_RE = re.compile(r"[6-9]\d{9}")      # Indian mobile: 10 digits, starts 6-9
MAX_PASSWORD = 128                        # long enough for any passphrase
MAX_QTY = 20                              # most of one product in one order


def not_blank(label):
    """Trim the text and refuse it if nothing is left.

    min_length=1 alone lets "   " through, because a space is a character.
    """
    def check(v: str) -> str:
        v = v.strip()
        if not v:
            raise ValueError(f"{label} cannot be blank")
        return v
    return check


def tidy(v: str) -> str:
    """Trim a field that is allowed to be empty."""
    return v.strip()


def real_phone(v: str) -> str:
    v = v.strip()
    if not PHONE_RE.fullmatch(v):
        raise ValueError("Enter a 10-digit mobile number starting with 6, 7, 8 or 9")
    return v


def phone_or_blank(v: str) -> str:
    """Profile phone is optional, but a given one must still be real."""
    v = v.strip()
    return real_phone(v) if v else v


Name = Annotated[str, AfterValidator(not_blank("Name"))]
Phone = Annotated[str, AfterValidator(real_phone)]
OptPhone = Annotated[str, AfterValidator(phone_or_blank)]
Tidy = Annotated[str, AfterValidator(tidy)]


class Login(BaseModel):
    email: EmailStr
    password: str = Field(min_length=8, max_length=MAX_PASSWORD)

    @field_validator("email")
    @classmethod
    def lower(cls, v):
        return v.lower().strip()


class Register(Login):
    name: Name = Field(min_length=1, max_length=80)


class ProfileIn(BaseModel):
    name: Name = Field(min_length=1, max_length=80)
    phone: OptPhone = Field(default="", max_length=20)


class PasswordIn(BaseModel):
    current: str = Field(min_length=8, max_length=MAX_PASSWORD)
    new: str = Field(min_length=8, max_length=MAX_PASSWORD)
    confirm: str = Field(min_length=8, max_length=MAX_PASSWORD)


class ForgotIn(BaseModel):
    email: EmailStr

    @field_validator("email")
    @classmethod
    def lower(cls, v):
        return v.lower().strip()


class ResetIn(BaseModel):
    token: str = Field(min_length=20, max_length=200)
    password: str = Field(min_length=8, max_length=MAX_PASSWORD)


class ProductIn(BaseModel):
    name: Name = Field(min_length=1, max_length=120)
    category: Literal["Skincare", "Makeup", "Haircare", "Body Care"]
    description: str = ""
    price: int = Field(gt=0, le=10_000_000)
    stock: int = Field(ge=0, le=1_000_000)
    image: str = ""
    active: bool = True
    low_stock_at: int = Field(default=10, ge=0, le=10_000)


class AddressIn(BaseModel):
    label: Tidy = Field(default="Home", max_length=30)
    name: Name = Field(min_length=1, max_length=80)
    phone: Phone = Field(max_length=20)
    line: Annotated[str, AfterValidator(not_blank("Address"))] = Field(min_length=5, max_length=200)
    city: Tidy = Field(default="", max_length=60)
    pincode: Tidy = Field(default="", max_length=10)


class OfferIn(BaseModel):
    code: str = Field(min_length=3, max_length=20)
    title: str = Field(default="", max_length=80)
    percent: int = Field(ge=1, le=90)
    min_total: int = Field(default=0, ge=0)
    active: bool = True

    @field_validator("code")
    @classmethod
    def upper(cls, v):
        v = v.strip().upper()
        if not re.fullmatch(r"[A-Z0-9]+", v):
            raise ValueError("Code must contain only letters and numbers")
        return v


class Line(BaseModel):
    product_id: int
    qty: int = Field(gt=0, le=MAX_QTY)


class OrderIn(BaseModel):
    name: Tidy = Field(default="", max_length=80)
    phone: Phone = Field(max_length=20)
    address: Annotated[str, AfterValidator(not_blank("Address"))] = Field(min_length=5, max_length=300)
    coupon: Tidy = Field(default="", max_length=20)
    payment: Literal["Cash on Delivery"] = "Cash on Delivery"
    items: list[Line] = Field(min_length=1)

    @field_validator("items")
    @classmethod
    def one_line_per_product(cls, v):
        """Two lines for the same product mean the same thing twice.

        Add the quantities together rather than billing for two lines.
        """
        merged: dict[int, int] = {}
        for line in v:
            merged[line.product_id] = merged.get(line.product_id, 0) + line.qty
        for pid, qty in merged.items():
            if qty > MAX_QTY:
                raise ValueError(f"You can order at most {MAX_QTY} of one product")
        return [Line(product_id=pid, qty=qty) for pid, qty in merged.items()]


class ReviewIn(BaseModel):
    rating: int = Field(ge=1, le=5)
    body: str = Field(default="", max_length=1000)

    @field_validator("body")
    @classmethod
    def tidy(cls, v):
        return v.strip()


class ReviewCreate(ReviewIn):
    product_id: int


class Status(BaseModel):
    status: Literal["Placed", "Confirmed", "Processing", "Shipped", "Delivered"]


class CancelIn(BaseModel):
    reason: str = Field(default="", max_length=200)


def token(u):
    exp = datetime.now(timezone.utc) + timedelta(hours=12)
    claims = {"sub": str(u.id), "exp": exp, "v": u.token_version}
    return {"token": jwt.encode(claims, SECRET, "HS256"),
            "is_admin": u.is_admin, "name": u.name}


def row(o):
    return {c.name: getattr(o, c.name) for c in o.__table__.columns}


# the reorder level and the alert flag are the shop's own business,
# so they stay out of public replies
SHOP_HIDDEN = {"low_stock_at", "alerted"}


def shop_row(p):
    return {k: v for k, v in row(p).items() if k not in SHOP_HIDDEN}


def needs_restock():
    """Out of stock, or below this product's own alert level.

    A level of 0 switches the warning off, but something at zero stock is
    always worth flagging.
    """
    return and_(Product.active.is_(True),
                or_(Product.stock == 0,
                    and_(Product.low_stock_at > 0,
                         Product.stock < Product.low_stock_at)))


def notify_cancelled(db, order, by_admin, owner_email):
    """Email about a cancellation. Never raises, so it cannot undo the cancel.

    The customer always gets a confirmation, even when they cancelled it
    themselves: a Cash on Delivery order leaves no other paper trail. The
    admins are told only when a customer did it, so they stop packing — there
    is no point mailing an admin about their own click.
    """
    link = f"{mail.app_url()}/#/orders/{order['id']}"
    if owner_email:
        subject, body = mail.order_cancelled_customer(order, by_admin, link)
        mail.send(owner_email, subject, body)
    if not by_admin:
        subject, body = mail.order_cancelled_admin(order, link)
        for address in alert_recipients(db):
            if address != owner_email:        # they already have the other one
                mail.send(address, subject, body)


def alert_recipients(db):
    """Every admin's email. Adding a second admin needs no extra setting."""
    return list(db.scalars(select(User.email).where(User.is_admin.is_(True))))


def check_stock_alerts(db, product_ids):
    """Email the admins about products that have just dropped too low.

    Call this after stock has been committed. A product is reported once per
    dip: `alerted` is set when the alert is raised and cleared when the product
    is restocked above its level, which arms the warning again. Without that
    flag every later order on the same product would send another email.
    """
    if not product_ids:
        return
    products = db.scalars(select(Product).where(Product.id.in_(set(product_ids)))).all()
    low = select(Product.id).where(needs_restock(), Product.id.in_(set(product_ids)))
    low_ids = set(db.scalars(low))

    fresh = []
    for p in products:
        if p.id in low_ids and not p.alerted:
            p.alerted = True
            fresh.append({"name": p.name, "stock": p.stock,
                          "low_stock_at": p.low_stock_at})
        elif p.id not in low_ids and p.alerted:
            p.alerted = False          # restocked, so warn again next time
    db.commit()

    if not fresh:
        return
    subject, body = mail.low_stock_email(
        fresh, f"{mail.app_url()}/#/admin/alerts")
    for address in alert_recipients(db):
        # mail.send never raises, so a mail problem cannot fail the order.
        # The flag is already set at this point, which is deliberate: it means
        # "an alert has been raised for this dip", not "it reached an inbox".
        # mail.send always writes a copy to outbox/ when it cannot deliver, and
        # the product stays on the Stock Alerts page either way, so nothing is
        # lost; gating the flag on delivery would re-send on every later order
        # whenever SMTP_HOST is blank, which is the normal way to develop.
        mail.send(address, subject, body)


def order_out(o):
    return row(o) | {"items": [row(i) for i in o.items]}


def order_brief(o):
    """Only the fields the admin dashboard's recent-orders table prints.

    order_out carries the customer's phone number and postal address, and the
    dashboard is the page the shop lands on: that was twenty people's contact
    details fetched on sight, into a table that shows an order number, a date,
    a total and a status. It also pulled every line of every order to show
    none of them, which cost a query per order on top of the bytes.
    """
    return {"id": o.id, "name": o.name, "total": o.total, "status": o.status,
            "created": o.created, "cancel_reason": o.cancel_reason}


def cancellation_brief(o, items):
    """A cancelled order as the dashboard's panel shows it: the same facts the
    cancellation email carried, plus how many items went back into stock."""
    return order_brief(o) | {"cancelled": o.cancelled,
                             "cancelled_by": o.cancelled_by, "items": items}


# ---------- review helpers ----------

def rating_map(db, product_ids):
    """{product_id: {"rating": 4.3, "reviews": 12}} for the ids given."""
    if not product_ids:
        return {}
    rows = db.execute(
        select(Review.product_id, func.avg(Review.rating), func.count(Review.id))
        .where(Review.product_id.in_(product_ids))
        .group_by(Review.product_id)
    ).all()
    return {pid: {"rating": round(float(avg), 1), "reviews": n} for pid, avg, n in rows}


def with_ratings(db, products):
    """Attach rating + review count to a list of product dicts."""
    stats = rating_map(db, [p["id"] for p in products])
    return [p | stats.get(p["id"], {"rating": None, "reviews": 0}) for p in products]


def has_bought(db, user_id, product_id):
    """True when this customer has an order containing this product.

    A cancelled order does not count: they never received it, so it earns
    no review.
    """
    return db.scalar(
        select(func.count(Item.id))
        .join(Order, Order.id == Item.order_id)
        .where(Order.user_id == user_id, Item.product_id == product_id,
               Order.status != CANCELLED)
    ) > 0


def review_out(r, name):
    return row(r) | {"name": name}


# ---------- auth ----------

@app.post("/api/register")
def register(d: Register, db=Depends(get_db)):
    if db.scalar(select(User).where(func.lower(User.email) == d.email)):
        raise HTTPException(400, "Email already registered")
    u = User(name=d.name, email=d.email, password=hashed(d.password))
    db.add(u)
    db.commit()
    return token(u)


# ---------- slowing down password guessing ----------
# Kept in memory on purpose: it costs nothing, needs no table, and a failed
# login should not write to the database. The cost is that each worker counts
# on its own, so the real ceiling is this number times the worker count. For a
# shop this size that is still the difference between thousands of guesses an
# hour and a handful, and the reverse proxy limits the raw request rate as
# well. Move this into Redis before running many machines.
LOGIN_TRIES = 8                                  # per email, per window
LOGIN_WINDOW = timedelta(minutes=15)
_failed: dict[str, list[datetime]] = {}


def _recent_failures(email):
    cutoff = datetime.now(timezone.utc) - LOGIN_WINDOW
    kept = [t for t in _failed.get(email, []) if t > cutoff]
    if kept:
        _failed[email] = kept
    else:
        _failed.pop(email, None)
    return kept


def locked_out(email):
    return len(_recent_failures(email)) >= LOGIN_TRIES


def note_failure(email):
    _failed.setdefault(email, []).append(datetime.now(timezone.utc))
    # one wrong address should not grow the table without end
    if len(_failed) > 10_000:
        for stale in [k for k in _failed if not _recent_failures(k)]:
            _failed.pop(stale, None)


@app.post("/api/login")
def login(d: Login, db=Depends(get_db)):
    if locked_out(d.email):
        # The same wording as a wrong password would give away nothing, but a
        # person locked out of their own account deserves to know why.
        raise HTTPException(
            429, "Too many sign-in attempts. Please wait 15 minutes and try again.",
            headers={"Retry-After": str(int(LOGIN_WINDOW.total_seconds()))})
    u = db.scalar(select(User).where(func.lower(User.email) == d.email))
    # Always hash once, so a missing account takes the same time as a wrong password.
    stored = u.password if u else DUMMY_HASH
    ok = hmac.compare_digest(stored, hashed(d.password, stored.split("$")[0]))
    if not u or not ok:
        note_failure(d.email)
        raise HTTPException(401, "Wrong email or password")
    _failed.pop(d.email, None)          # a good password clears the slate
    return token(u)


# ---------- emailed one-time links ----------
# Written to be shared: password reset is the only user today, but the
# helpers take the model, so another kind of link needs no new code.

RESET_MINUTES = 30
MAX_PER_HOUR = 5                 # per account, so nobody can be mail-bombed
# One answer for every branch, so the reply cannot say who has an account.
# minutes rides along because the page used to print its own copy of 30, which
# would have gone stale the moment RESET_MINUTES changed; it is the same
# constant for everyone, so it tells an attacker nothing.
SAME_ANSWER = {"ok": True,
               "message": "If that email is registered, a reset link is on its way.",
               "minutes": RESET_MINUTES}


def token_digest(raw):
    return hashlib.sha256(raw.encode()).hexdigest()


def issue_link(db, model, user_id, minutes):
    """Store a new one-time link and return the raw token to email."""
    raw = secrets.token_urlsafe(32)
    db.add(model(user_id=user_id, token_hash=token_digest(raw),
                 expires=datetime.now(timezone.utc) + timedelta(minutes=minutes)))
    return raw


def live_link(db, model, raw):
    """The unused, unexpired row for this token, or None."""
    if not raw:
        return None
    r = db.scalar(select(model).where(model.token_hash == token_digest(raw)))
    if not r or r.used is not None:
        return None
    # expires is TIMESTAMPTZ, so this compares two real instants
    return None if r.expires < datetime.now(timezone.utc) else r


def too_many(db, model, user_id):
    hour_ago = datetime.now(timezone.utc) - timedelta(hours=1)
    recent = db.scalar(select(func.count(model.id)).where(
        model.user_id == user_id, model.created >= hour_ago))
    return recent >= MAX_PER_HOUR


@app.post("/api/forgot-password")
def forgot_password(d: ForgotIn, bg: BackgroundTasks, db=Depends(get_db)):
    """Always answers the same, so nobody can use it to discover who has an account.

    The same wording is not enough on its own. Sending used to happen inline,
    so an unknown address returned at once while a known one waited on SMTP --
    up to the 20 second timeout. The clock said what the words would not. The
    send is handed to a background task now, and the reply leaves immediately
    whichever branch was taken.
    """
    user = db.scalar(select(User).where(func.lower(User.email) == d.email))
    if not user:
        return SAME_ANSWER

    if too_many(db, PasswordReset, user.id):
        return SAME_ANSWER

    raw = issue_link(db, PasswordReset, user.id, RESET_MINUTES)
    db.commit()

    link = f"{mail.app_url()}/#/reset/{raw}"
    subject, body = mail.reset_email(user.name, link, RESET_MINUTES)
    bg.add_task(mail.send, user.email, subject, body)
    return SAME_ANSWER


@app.get("/api/reset-password")
def check_reset(token: str, db=Depends(get_db)):
    """Lets the page say the link is stale before someone types a new password."""
    return {"valid": live_link(db, PasswordReset, token) is not None,
            "minutes": RESET_MINUTES}


@app.post("/api/reset-password")
def reset_password(d: ResetIn, db=Depends(get_db)):
    r = live_link(db, PasswordReset, d.token)
    if not r:
        raise HTTPException(400, "That reset link has expired or has already been used")
    user = db.get(User, r.user_id)
    if not user:
        raise HTTPException(400, "That reset link is no longer valid")

    user.password = hashed(d.password)
    user.token_version += 1          # signs out every device
    r.used = datetime.now(timezone.utc)
    # retire this account's other outstanding links as well
    db.execute(delete(PasswordReset).where(
        PasswordReset.user_id == user.id, PasswordReset.used.is_(None)))
    db.commit()
    db.refresh(user)
    return {"ok": True} | token(user)


@app.get("/api/me")
def me(user=Depends(current_user)):
    return {"id": user.id, "name": user.name, "email": user.email,
            "phone": user.phone, "is_admin": user.is_admin}


@app.put("/api/me")
def update_me(d: ProfileIn, user=Depends(current_user), db=Depends(get_db)):
    user.name, user.phone = d.name, d.phone
    db.commit()
    return {"id": user.id, "name": user.name, "email": user.email,
            "phone": user.phone, "is_admin": user.is_admin}


@app.put("/api/me/password")
def change_password(d: PasswordIn, user=Depends(current_user), db=Depends(get_db)):
    if not hmac.compare_digest(user.password, hashed(d.current, user.password.split("$")[0])):
        raise HTTPException(400, "Current password is wrong")
    # The browser checks this too, but it is a courtesy, not a guarantee: a
    # plain POST can skip it. Compared directly rather than with compare_digest,
    # which rejects non-ASCII and has no secret to protect here anyway.
    if d.new != d.confirm:
        raise HTTPException(400, "The new passwords do not match")
    user.password = hashed(d.new)
    user.token_version += 1          # signs out every other device
    db.commit()
    db.refresh(user)
    return {"ok": True} | token(user)   # a fresh token keeps this device signed in


# ---------- products ----------

@app.get("/api/products")
def products(q: str = "", category: str = "", sort: str = "",
             min_price: int = 0, max_price: int = 0, availability: str = "",
             limit: int = 100, offset: int = 0, db=Depends(get_db)):
    s = select(Product).where(Product.active.is_(True))
    if q:
        s = s.where(Product.name.ilike(f"%{q}%"))
    if category:
        s = s.where(Product.category == category)
    if min_price:
        s = s.where(Product.price >= min_price)
    if max_price:
        s = s.where(Product.price <= max_price)
    if availability == "in":
        s = s.where(Product.stock > 0)
    elif availability == "out":
        s = s.where(Product.stock == 0)
    total = db.scalar(select(func.count()).select_from(s.subquery()))
    s = s.order_by({"low": Product.price, "high": Product.price.desc(),
                    "name": Product.name}.get(sort, Product.id))
    s = s.limit(max(1, min(limit, 100))).offset(max(0, offset))
    return {"items": with_ratings(db, [shop_row(p) for p in db.scalars(s)]), "total": total}


@app.get("/api/products/{pid}")
def product_detail(pid: int, user=Depends(maybe_user), db=Depends(get_db)):
    p = db.get(Product, pid)
    if not p or not p.active:
        raise HTTPException(404, "Product not found")
    related = db.scalars(select(Product).where(
        Product.category == p.category, Product.id != p.id,
        Product.active.is_(True)).limit(4))

    reviews = db.execute(
        select(Review, User.name).join(User, User.id == Review.user_id)
        .where(Review.product_id == pid).order_by(Review.id.desc())
    ).all()
    stats = rating_map(db, [pid]).get(pid, {"rating": None, "reviews": 0})
    mine = next((r for r, _ in reviews if user and r.user_id == user.id), None)
    bought = bool(user) and has_bought(db, user.id, pid)

    return shop_row(p) | stats | {
        "related": with_ratings(db, [shop_row(r) for r in related]),
        "review_list": [review_out(r, n) for r, n in reviews],
        "my_review": row(mine) if mine else None,
        "bought": bought,
        # only a customer who bought it, and has not reviewed it yet, may write one
        "can_review": bought and not mine,
    }


@app.post("/api/products")
def add_product(d: ProductIn, _=Depends(admin), db=Depends(get_db)):
    p = Product(**d.model_dump())
    db.add(p)
    db.commit()
    out = row(p)
    check_stock_alerts(db, [p.id])
    return out


@app.put("/api/products/{pid}")
def edit_product(pid: int, d: ProductIn, _=Depends(admin), db=Depends(get_db)):
    p = db.get(Product, pid)
    if not p:
        raise HTTPException(404, "Product not found")
    for k, v in d.model_dump().items():
        setattr(p, k, v)
    db.commit()
    out = row(p)
    # covers restocking too: that clears the flag so the next dip warns again
    check_stock_alerts(db, [p.id])
    return out


@app.delete("/api/products/{pid}")
def delete_product(pid: int, _=Depends(admin), db=Depends(get_db)):
    p = db.get(Product, pid)
    if not p:
        raise HTTPException(404, "Product not found")
    p.active = False  # keep it, so past order items still make sense
    db.commit()
    return {"ok": True}


ALLOWED_IMAGES = {".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png",
                  ".webp": "image/webp", ".gif": "image/gif"}
MAX_IMAGE_BYTES = 2 * 1024 * 1024


@app.post("/api/upload")
async def upload_image(file: UploadFile = File(...), _=Depends(admin)):
    ext = Path(file.filename or "").suffix.lower()
    if ext not in ALLOWED_IMAGES:
        raise HTTPException(400, "Use a JPG, PNG, WEBP or GIF image")
    data = await file.read(MAX_IMAGE_BYTES + 1)
    if len(data) > MAX_IMAGE_BYTES:
        raise HTTPException(400, "Image must be 2 MB or smaller")
    if not data:
        raise HTTPException(400, "The file is empty")
    name = f"{secrets.token_hex(8)}{ext}"
    (UPLOADS / name).write_bytes(data)
    return {"image": f"/uploads/{name}"}


# ---------- reviews ----------

@app.get("/api/products/{pid}/reviews")
def product_reviews(pid: int, db=Depends(get_db)):
    if not db.get(Product, pid):
        raise HTTPException(404, "Product not found")
    rows = db.execute(
        select(Review, User.name).join(User, User.id == Review.user_id)
        .where(Review.product_id == pid).order_by(Review.id.desc())
    ).all()
    return (rating_map(db, [pid]).get(pid, {"rating": None, "reviews": 0})
            | {"items": [review_out(r, n) for r, n in rows]})


@app.post("/api/reviews")
def add_review(d: ReviewCreate, user=Depends(current_user), db=Depends(get_db)):
    p = db.get(Product, d.product_id)
    if not p or not p.active:
        raise HTTPException(404, "Product not found")
    if not has_bought(db, user.id, d.product_id):
        raise HTTPException(403, "You can only review a product you have ordered")
    if db.scalar(select(Review).where(Review.user_id == user.id,
                                     Review.product_id == d.product_id)):
        raise HTTPException(400, "You have already reviewed this product")
    r = Review(product_id=d.product_id, user_id=user.id, rating=d.rating, body=d.body)
    db.add(r)
    db.commit()
    return review_out(r, user.name)


@app.put("/api/reviews/{rid}")
def edit_review(rid: int, d: ReviewIn, user=Depends(current_user), db=Depends(get_db)):
    r = db.get(Review, rid)
    if not r or r.user_id != user.id:
        raise HTTPException(404, "Review not found")
    r.rating, r.body = d.rating, d.body
    db.commit()
    return review_out(r, user.name)


@app.delete("/api/reviews/{rid}")
def delete_review(rid: int, user=Depends(current_user), db=Depends(get_db)):
    r = db.get(Review, rid)
    # the author may remove their own; an admin may remove any
    if not r or (r.user_id != user.id and not user.is_admin):
        raise HTTPException(404, "Review not found")
    db.delete(r)
    db.commit()
    return {"ok": True}


@app.get("/api/admin/reviews")
def admin_reviews(q: str = "", rating: int = 0, limit: int = 25, offset: int = 0,
                  _=Depends(admin), db=Depends(get_db)):
    """Reviews with who wrote them, a page at a time.

    This used to return every review in one response. The average is worked
    out over the whole filtered set rather than the page, so paging cannot
    quietly turn "3.8 stars on average" into the average of twenty-five.
    """
    if rating and not 1 <= rating <= 5:
        raise HTTPException(400, "A rating is a whole number from 1 to 5")
    s = (select(Review, User.name, User.email, Product.name)
         .join(User, User.id == Review.user_id)
         .join(Product, Product.id == Review.product_id))
    if q:
        term = f"%{q.strip()}%"
        s = s.where(or_(Product.name.ilike(term), User.name.ilike(term),
                        User.email.ilike(term), Review.body.ilike(term)))
    if rating:
        s = s.where(Review.rating == rating)

    counted = s.with_only_columns(Review.id.label("id"),
                                  Review.rating.label("rating")).subquery()
    total, avg = db.execute(
        select(func.count(counted.c.id), func.avg(counted.c.rating))).one()
    rows = db.execute(
        s.order_by(Review.id.desc())
         .limit(max(1, min(limit, 100))).offset(max(0, offset))).all()
    return {"items": [row(r) | {"name": n, "email": e, "product": pname}
                      for r, n, e, pname in rows],
            "total": total,
            "average": round(float(avg), 1) if avg is not None else None}


# ---------- wishlist ----------

@app.get("/api/wishlist")
def get_wishlist(user=Depends(current_user), db=Depends(get_db)):
    s = (select(Product).join(Wishlist, Wishlist.product_id == Product.id)
         .where(Wishlist.user_id == user.id, Product.active.is_(True))
         .order_by(Wishlist.id.desc()))
    return with_ratings(db, [shop_row(p) for p in db.scalars(s)])


@app.post("/api/wishlist/{pid}")
def add_wishlist(pid: int, user=Depends(current_user), db=Depends(get_db)):
    if not db.get(Product, pid):
        raise HTTPException(404, "Product not found")
    exists = db.scalar(select(Wishlist).where(
        Wishlist.user_id == user.id, Wishlist.product_id == pid))
    if not exists:
        db.add(Wishlist(user_id=user.id, product_id=pid))
        db.commit()
    return {"ok": True, "in_wishlist": True}


@app.delete("/api/wishlist/{pid}")
def remove_wishlist(pid: int, user=Depends(current_user), db=Depends(get_db)):
    db.execute(delete(Wishlist).where(
        Wishlist.user_id == user.id, Wishlist.product_id == pid))
    db.commit()
    return {"ok": True, "in_wishlist": False}


# ---------- addresses ----------

@app.get("/api/addresses")
def list_addresses(user=Depends(current_user), db=Depends(get_db)):
    s = select(Address).where(Address.user_id == user.id).order_by(Address.id)
    return [row(a) for a in db.scalars(s)]


@app.post("/api/addresses")
def add_address(d: AddressIn, user=Depends(current_user), db=Depends(get_db)):
    a = Address(user_id=user.id, **d.model_dump())
    db.add(a)
    db.commit()
    return row(a)


@app.put("/api/addresses/{aid}")
def edit_address(aid: int, d: AddressIn, user=Depends(current_user), db=Depends(get_db)):
    a = db.get(Address, aid)
    if not a or a.user_id != user.id:
        raise HTTPException(404, "Address not found")
    for k, v in d.model_dump().items():
        setattr(a, k, v)
    db.commit()
    return row(a)


@app.delete("/api/addresses/{aid}")
def delete_address(aid: int, user=Depends(current_user), db=Depends(get_db)):
    a = db.get(Address, aid)
    if not a or a.user_id != user.id:
        raise HTTPException(404, "Address not found")
    db.delete(a)
    db.commit()
    return {"ok": True}


# ---------- offers ----------

@app.get("/api/offers")
def public_offers(db=Depends(get_db)):
    s = select(Offer).where(Offer.active.is_(True)).order_by(Offer.percent.desc())
    return [row(o) for o in db.scalars(s)]


def find_offer(db, code, subtotal):
    """Return (offer, discount) for a code, raising if it cannot be used."""
    if not code:
        return None, 0
    o = db.scalar(select(Offer).where(Offer.code == code.strip().upper()))
    if not o or not o.active:
        raise HTTPException(400, "This coupon code is not valid")
    if subtotal < o.min_total:
        # This one is read in the browser, beside figures the page writes with
        # the rupee sign, so it uses the sign too rather than "INR 2000".
        raise HTTPException(
            400, f"Spend at least \u20b9{mail.grouped(o.min_total)} to use {o.code}")
    return o, subtotal * o.percent // 100


@app.get("/api/offers/check")
def check_offer(code: str, subtotal: int, db=Depends(get_db)):
    o, discount = find_offer(db, code, subtotal)
    return {"code": o.code, "percent": o.percent, "discount": discount}


@app.get("/api/admin/offers")
def admin_offers(_=Depends(admin), db=Depends(get_db)):
    return [row(o) for o in db.scalars(select(Offer).order_by(Offer.id.desc()))]


@app.post("/api/admin/offers")
def create_offer(d: OfferIn, _=Depends(admin), db=Depends(get_db)):
    if db.scalar(select(Offer).where(Offer.code == d.code)):
        raise HTTPException(400, "That code already exists")
    o = Offer(**d.model_dump())
    db.add(o)
    db.commit()
    return row(o)


@app.put("/api/admin/offers/{oid}")
def update_offer(oid: int, d: OfferIn, _=Depends(admin), db=Depends(get_db)):
    o = db.get(Offer, oid)
    if not o:
        raise HTTPException(404, "Offer not found")
    clash = db.scalar(select(Offer).where(Offer.code == d.code, Offer.id != oid))
    if clash:
        raise HTTPException(400, "That code already exists")
    for k, v in d.model_dump().items():
        setattr(o, k, v)
    db.commit()
    return row(o)


@app.delete("/api/admin/offers/{oid}")
def delete_offer(oid: int, _=Depends(admin), db=Depends(get_db)):
    o = db.get(Offer, oid)
    if not o:
        raise HTTPException(404, "Offer not found")
    db.delete(o)
    db.commit()
    return {"ok": True}


# ---------- orders ----------

def recent_twin(db, user_id, items):
    """The same basket, from the same customer, moments ago.

    Compares contents rather than the total, because the total is not worked
    out until the stock has already been taken.
    """
    since = datetime.now(timezone.utc) - DUPLICATE_WINDOW
    want = sorted((l.product_id, l.qty) for l in items)
    s = select(Order).where(Order.user_id == user_id,
                            Order.created >= since,
                            Order.status != CANCELLED)
    for o in db.scalars(s):
        if sorted((i.product_id, i.qty) for i in o.items) == want:
            return o
    return None


@app.post("/api/orders")
def place_order(d: OrderIn, user=Depends(current_user), db=Depends(get_db)):
    # Hold this customer's own row for the rest of the checkout. Two of their
    # requests arriving together then queue up instead of each missing the
    # other. Products are locked after this, always in id order, so two
    # customers can never hold what the other is waiting for.
    db.get(User, user.id, with_for_update=True)
    twin = recent_twin(db, user.id, d.items)
    if twin:
        raise HTTPException(
            409, "You just placed that order. Open My Orders to see it before ordering again.")
    order = Order(user_id=user.id, name=d.name or user.name, phone=d.phone,
                  address=d.address, payment=d.payment)
    subtotal = 0
    for line in sorted(d.items, key=lambda x: x.product_id):
        p = db.get(Product, line.product_id, with_for_update=True)
        if not p or not p.active:
            raise HTTPException(400, "That product is no longer available")
        if p.stock < line.qty:
            raise HTTPException(400, f"Only {p.stock} left of {p.name}")
        p.stock -= line.qty
        subtotal += p.price * line.qty
        order.items.append(Item(product_id=p.id, name=p.name, price=p.price,
                                qty=line.qty, image=p.image))
    offer, discount = find_offer(db, d.coupon, subtotal)
    payable = subtotal - discount
    delivery = 0 if payable >= FREE_DELIVERY_OVER else DELIVERY_FEE
    order.subtotal, order.discount, order.delivery = subtotal, discount, delivery
    order.total = payable + delivery
    order.coupon = offer.code if offer else ""
    db.add(order)
    db.commit()
    out = order_out(order)      # read before the alert touches the session
    check_stock_alerts(db, [line.product_id for line in d.items])
    return out


@app.get("/api/orders")
def my_orders(limit: int = 20, offset: int = 0,
              user=Depends(current_user), db=Depends(get_db)):
    """One customer's own orders, newest first, a page at a time.

    This returned every order they had ever placed, each with every one of
    its items, in a single reply. Order history is the one list in the shop
    that only grows, so that reply grew without limit -- about half a
    kilobyte an order. Paged the same way the order book is.
    """
    s = select(Order).where(Order.user_id == user.id)
    total = db.scalar(select(func.count()).select_from(s.subquery()))
    s = s.order_by(Order.id.desc()).limit(max(1, min(limit, 100))).offset(max(0, offset))
    return {"items": [order_out(o) for o in db.scalars(s)], "total": total}


@app.get("/api/orders/{oid}")
def order_detail(oid: int, user=Depends(current_user), db=Depends(get_db)):
    o = db.get(Order, oid)
    if not o or (o.user_id != user.id and not user.is_admin):
        raise HTTPException(404, "Order not found")
    return order_out(o)


# ---------- admin ----------

@app.get("/api/admin/dashboard")
def dashboard(_=Depends(admin), db=Depends(get_db)):
    live = Order.status != CANCELLED
    recent = list(db.scalars(
        select(Order).where(Order.status == CANCELLED)
        .order_by(Order.cancelled.desc().nullslast(), Order.id.desc())
        .limit(5)))
    # One count for all five, rather than a lazy load of every line per order
    # just to measure the list's length.
    counts = dict(db.execute(
        select(Item.order_id, func.count(Item.id))
        .where(Item.order_id.in_([o.id for o in recent]))
        .group_by(Item.order_id)).all()) if recent else {}
    return {
        "count": db.scalar(select(func.count(Order.id)).where(live)),
        "sales": db.scalar(
            select(func.coalesce(func.sum(Order.total), 0)).where(live)),
        "cancelled": db.scalar(
            select(func.count(Order.id)).where(Order.status == CANCELLED)),
        # what the cancellation email said, so the shop can catch up on screen
        "cancellations": [cancellation_brief(o, counts.get(o.id, 0))
                          for o in recent],
        # Split the way the Stock Alerts page splits them. These used to come
        # back as one number under the heading "Low stock", so a product that
        # had run out entirely was reported as merely running low -- the more
        # urgent case reading as the less urgent one.
        "out_of_stock": db.scalar(select(func.count(Product.id))
                                  .where(Product.active.is_(True), Product.stock == 0)),
        "low": db.scalar(select(func.count(Product.id))
                         .where(needs_restock(), Product.stock > 0)),
        "customers": db.scalar(select(func.count(User.id)).where(User.is_admin.is_(False))),
        "orders": [order_brief(o) for o in db.scalars(
            select(Order).order_by(Order.id.desc()).limit(20))],
    }


@app.get("/api/admin/alerts")
def stock_alerts(_=Depends(admin), db=Depends(get_db)):
    """Products that are out of stock or below their alert level, worst first."""
    s = (select(Product).where(needs_restock())
         .order_by(Product.stock, Product.name))
    items = [row(p) for p in db.scalars(s)]
    out = sum(1 for p in items if p["stock"] == 0)
    return {"items": items, "out_of_stock": out,
            "low": len(items) - out, "total": len(items)}


@app.get("/api/admin/report")
def report(days: int = 14, _=Depends(admin), db=Depends(get_db)):
    days = max(1, min(days, 90))
    since = datetime.now(timezone.utc) - timedelta(days=days)
    rows = db.execute(
        select(func.date(Order.created).label("day"),
               func.sum(Order.total), func.count(Order.id))
        .where(Order.created >= since, Order.status != CANCELLED)
        .group_by(func.date(Order.created))
        .order_by(func.date(Order.created))
    ).all()
    return {"days": days,
            "points": [{"day": str(d), "sales": int(s or 0), "orders": c} for d, s, c in rows]}


CUSTOMER_SORTS = {"recent", "spent", "orders", "name"}


@app.get("/api/admin/customers")
def customers(q: str = "", sort: str = "recent", limit: int = 25, offset: int = 0,
              _=Depends(admin), db=Depends(get_db)):
    """Customers with what they have ordered, a page at a time.

    This used to return every customer in one response with no limit, which
    the page rendered as one table. Paged and searched like the other two
    admin lists.

    Orders and spend count live orders only, so a customer who ordered once
    and cancelled read the same as one who never ordered at all; the count of
    cancelled orders comes back too, so the page can tell them apart.
    """
    if sort not in CUSTOMER_SORTS:
        raise HTTPException(400, f"There is no {sort!r} order for this list")
    live_orders = func.count(Order.id)
    spent = func.coalesce(func.sum(Order.total), 0)
    cancelled = (select(func.count(Order.id))
                 .where(Order.user_id == User.id, Order.status == CANCELLED)
                 .correlate(User).scalar_subquery())

    s = (select(User.id, User.name, User.email, User.phone, User.created,
                live_orders, spent, cancelled)
         .outerjoin(Order, and_(Order.user_id == User.id,
                                Order.status != CANCELLED))
         .where(User.is_admin.is_(False)))
    if q:
        term = f"%{q.strip()}%"
        s = s.where(or_(User.name.ilike(term), User.email.ilike(term),
                        User.phone.ilike(term)))
    total = db.scalar(select(func.count()).select_from(
        s.with_only_columns(User.id).group_by(User.id).subquery()))
    s = s.group_by(User.id).order_by({
        "spent": spent.desc(), "orders": live_orders.desc(),
        "name": User.name,
    }.get(sort, User.id.desc()))
    rows = db.execute(s.limit(max(1, min(limit, 100))).offset(max(0, offset))).all()
    return {"items": [{"id": i, "name": n, "email": e, "phone": p, "created": c,
                       "orders": oc, "spent": int(sp or 0), "cancelled": cx}
                      for i, n, e, p, c, oc, sp, cx in rows],
            "total": total}


@app.get("/api/admin/products")
def admin_products(q: str = "", category: str = "", limit: int = 50, offset: int = 0,
                   _=Depends(admin), db=Depends(get_db)):
    """The catalogue, newest first, a page at a time.

    This returned every product in one reply, however many there were, while
    the order book directly below was already paged. The Products page reloads
    this list on every pause in its search box, so a large catalogue was fetched
    again and again to fill at most a screenful -- and each row carries its
    full description, which the table does not print.
    """
    s = select(Product)
    if q:
        s = s.where(Product.name.ilike(f"%{q}%"))
    if category:
        s = s.where(Product.category == category)
    total = db.scalar(select(func.count()).select_from(s.subquery()))
    s = s.order_by(Product.id.desc()).limit(max(1, min(limit, 100))).offset(max(0, offset))
    return {"items": [row(p) for p in db.scalars(s)], "total": total}


@app.get("/api/admin/orders")
def admin_order_list(q: str = "", status: str = "", limit: int = 20, offset: int = 0,
                     _=Depends(admin), db=Depends(get_db)):
    """The whole order book, newest first, a page at a time.

    The Orders page used to read the dashboard's list, which stops at the
    twenty most recent, so an older order could not be reached at all.
    Paged and filtered the same way /api/products is.
    """
    s = select(Order)
    if q:
        term = q.strip()
        conds = [Order.name.ilike(f"%{term}%"), Order.phone.ilike(f"%{term}%")]
        # the shop reads order numbers as #GLW-706, so let that be typed in
        digits = term.lstrip("#").upper().removeprefix("GLW-")
        if digits.isdigit():
            conds.append(Order.id == int(digits))
        s = s.where(or_(*conds))
    if status:
        if status not in STATUSES + [CANCELLED]:
            raise HTTPException(400, f"There is no {status!r} status")
        s = s.where(Order.status == status)
    total = db.scalar(select(func.count()).select_from(s.subquery()))
    s = s.order_by(Order.id.desc()).limit(max(1, min(limit, 100))).offset(max(0, offset))
    return {"items": [order_out(o) for o in db.scalars(s)], "total": total}


@app.patch("/api/admin/orders/{oid}")
def set_status(oid: int, d: Status, _=Depends(admin), db=Depends(get_db)):
    o = db.get(Order, oid)
    if not o:
        raise HTTPException(404, "Order not found")
    if o.status == CANCELLED:
        # its stock has already gone back; moving it on would sell it twice
        raise HTTPException(400, "This order was cancelled and cannot be updated")
    if d.status == o.status:
        return order_out(o)                 # already there; a double-click is harmless
    here, want = STATUSES.index(o.status), STATUSES.index(d.status)
    if want < here:
        raise HTTPException(400, f"An order cannot go back from {o.status} to {d.status}")
    if want > here + 1:
        raise HTTPException(
            400, f"{o.status} comes next to {STATUSES[here + 1]}, so {d.status} skips a step")
    o.status = d.status
    db.commit()
    return order_out(o)


@app.post("/api/orders/{oid}/cancel")
def cancel_order(oid: int, d: CancelIn, user=Depends(current_user), db=Depends(get_db)):
    """Cancel an order and put its stock back.

    A customer may cancel only while the order is still Placed. An admin may
    cancel anything that is not already Delivered or Cancelled.
    """
    o = db.get(Order, oid)
    if not o or (o.user_id != user.id and not user.is_admin):
        raise HTTPException(404, "Order not found")

    if o.status == CANCELLED:
        raise HTTPException(400, "That order is already cancelled")
    if user.is_admin:
        if o.status in ADMIN_MAY_NOT_CANCEL:
            raise HTTPException(400, "A delivered order cannot be cancelled")
    elif o.status not in CUSTOMER_MAY_CANCEL:
        raise HTTPException(
            400, f"This order is already {o.status.lower()}, so it can no longer be "
                 "cancelled. Please contact us and we will help.")

    # put the stock back, locking each row the same way checkout does
    for it in o.items:
        p = db.get(Product, it.product_id, with_for_update=True)
        if p:                      # a product deleted outright would be gone
            p.stock += it.qty
    # an admin cancelling their own order counts as the customer doing it
    by_admin = user.is_admin and o.user_id != user.id
    o.status = CANCELLED
    o.cancelled = datetime.now(timezone.utc)
    o.cancel_reason = d.reason.strip()
    o.cancelled_by = "shop" if by_admin else "customer"
    db.commit()

    out = order_out(o)             # read before the alert touches the session
    owner_email = db.scalar(select(User.email).where(User.id == o.user_id))
    # returning stock can lift a product back above its level, which clears the
    # alert flag so the next dip warns again
    check_stock_alerts(db, [it.product_id for it in o.items])
    notify_cancelled(db, out, by_admin, owner_email)
    return out


@app.get("/api/health")
def health():
    return {"status": "ok"}


# StaticFiles asks mimetypes for the Content-Type, and mimetypes reads the
# system's map: the Windows registry, or /etc/mime.types on Linux. Neither is
# guaranteed to know .webp, and when it does not the file goes out as
# application/octet-stream. Nothing looks wrong in development, because without
# nosniff a browser sniffs the bytes and renders it anyway -- but a proxy in
# front of the app will set nosniff, and a browser told not to sniff refuses to
# render an image typed as a byte stream. Registering it here keeps the answer the same
# on every machine instead of leaving it to whatever the host happens to list.
mimetypes.add_type("image/webp", ".webp")

app.mount("/", StaticFiles(directory=str(STATIC), html=True))
