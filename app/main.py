import os, hashlib, hmac, secrets, re
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Literal, Optional
import jwt
from fastapi import FastAPI, Depends, HTTPException, UploadFile, File
from fastapi.security import HTTPBearer, HTTPAuthorizationCredentials
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, EmailStr, Field, field_validator
from sqlalchemy import select, func, delete
from .db import (Base, engine, Session, User, Product, Order, Item,
                 Address, Wishlist, Offer)

SECRET = os.environ["SECRET_KEY"]
if len(SECRET) < 32:
    raise RuntimeError("SECRET_KEY must be at least 32 characters. "
                       'Generate one: python -c "import secrets; print(secrets.token_hex(32))"')

STATIC = Path(__file__).resolve().parent.parent / "static"
UPLOADS = STATIC / "uploads"
UPLOADS.mkdir(parents=True, exist_ok=True)

FREE_DELIVERY_OVER = 999
DELIVERY_FEE = 49
STATUSES = ["Placed", "Confirmed", "Processing", "Shipped", "Delivered"]
CATEGORIES = ["Skincare", "Makeup", "Haircare", "Body Care"]

Base.metadata.create_all(engine)
app = FastAPI(title="Glowora API", version="1.0")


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
        uid = int(jwt.decode(c.credentials, SECRET, algorithms=["HS256"])["sub"])
    except (jwt.PyJWTError, ValueError, KeyError):
        raise HTTPException(401, "Please log in again")
    user = db.get(User, uid)
    if not user:
        raise HTTPException(401, "Please log in again")
    return user


def maybe_user(c: Optional[HTTPAuthorizationCredentials] = Depends(bearer_optional), db=Depends(get_db)):
    if not c:
        return None
    try:
        return db.get(User, int(jwt.decode(c.credentials, SECRET, algorithms=["HS256"])["sub"]))
    except Exception:
        return None


def admin(user=Depends(current_user)):
    if not user.is_admin:
        raise HTTPException(403, "Admin only")
    return user


# ---------- schemas ----------

class Login(BaseModel):
    email: EmailStr
    password: str = Field(min_length=8)

    @field_validator("email")
    @classmethod
    def lower(cls, v):
        return v.lower().strip()


class Register(Login):
    name: str = Field(min_length=1, max_length=80)


class ProfileIn(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    phone: str = Field(default="", max_length=20)


class PasswordIn(BaseModel):
    current: str = Field(min_length=8)
    new: str = Field(min_length=8)


class ProductIn(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    category: Literal["Skincare", "Makeup", "Haircare", "Body Care"]
    description: str = ""
    price: int = Field(gt=0, le=10_000_000)
    stock: int = Field(ge=0, le=1_000_000)
    image: str = ""
    active: bool = True


class AddressIn(BaseModel):
    label: str = Field(default="Home", max_length=30)
    name: str = Field(min_length=1, max_length=80)
    phone: str = Field(min_length=10, max_length=20)
    line: str = Field(min_length=5, max_length=200)
    city: str = Field(default="", max_length=60)
    pincode: str = Field(default="", max_length=10)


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
    qty: int = Field(gt=0, le=20)


class OrderIn(BaseModel):
    name: str = Field(default="", max_length=80)
    phone: str = Field(min_length=10, max_length=20)
    address: str = Field(min_length=5, max_length=300)
    coupon: str = Field(default="", max_length=20)
    payment: Literal["Cash on Delivery", "Online Payment"] = "Cash on Delivery"
    items: list[Line] = Field(min_length=1)


class Status(BaseModel):
    status: Literal["Placed", "Confirmed", "Processing", "Shipped", "Delivered"]


def token(u):
    exp = datetime.now(timezone.utc) + timedelta(hours=12)
    return {"token": jwt.encode({"sub": str(u.id), "exp": exp}, SECRET, "HS256"),
            "is_admin": u.is_admin, "name": u.name}


def row(o):
    return {c.name: getattr(o, c.name) for c in o.__table__.columns}


def order_out(o):
    return row(o) | {"items": [row(i) for i in o.items]}


# ---------- auth ----------

@app.post("/api/register")
def register(d: Register, db=Depends(get_db)):
    if db.scalar(select(User).where(func.lower(User.email) == d.email)):
        raise HTTPException(400, "Email already registered")
    u = User(name=d.name, email=d.email, password=hashed(d.password))
    db.add(u)
    db.commit()
    return token(u)


@app.post("/api/login")
def login(d: Login, db=Depends(get_db)):
    u = db.scalar(select(User).where(func.lower(User.email) == d.email))
    # Always hash once, so a missing account takes the same time as a wrong password.
    stored = u.password if u else DUMMY_HASH
    ok = hmac.compare_digest(stored, hashed(d.password, stored.split("$")[0]))
    if not u or not ok:
        raise HTTPException(401, "Wrong email or password")
    return token(u)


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
    user.password = hashed(d.new)
    db.commit()
    return {"ok": True}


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
    return {"items": [row(p) for p in db.scalars(s)], "total": total}


@app.get("/api/products/{pid}")
def product_detail(pid: int, db=Depends(get_db)):
    p = db.get(Product, pid)
    if not p or not p.active:
        raise HTTPException(404, "Product not found")
    related = db.scalars(select(Product).where(
        Product.category == p.category, Product.id != p.id,
        Product.active.is_(True)).limit(4))
    return row(p) | {"related": [row(r) for r in related]}


@app.post("/api/products")
def add_product(d: ProductIn, _=Depends(admin), db=Depends(get_db)):
    p = Product(**d.model_dump())
    db.add(p)
    db.commit()
    return row(p)


@app.put("/api/products/{pid}")
def edit_product(pid: int, d: ProductIn, _=Depends(admin), db=Depends(get_db)):
    p = db.get(Product, pid)
    if not p:
        raise HTTPException(404, "Product not found")
    for k, v in d.model_dump().items():
        setattr(p, k, v)
    db.commit()
    return row(p)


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


# ---------- wishlist ----------

@app.get("/api/wishlist")
def get_wishlist(user=Depends(current_user), db=Depends(get_db)):
    s = (select(Product).join(Wishlist, Wishlist.product_id == Product.id)
         .where(Wishlist.user_id == user.id, Product.active.is_(True))
         .order_by(Wishlist.id.desc()))
    return [row(p) for p in db.scalars(s)]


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
        raise HTTPException(400, f"Spend at least INR {o.min_total} to use {o.code}")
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

@app.post("/api/orders")
def place_order(d: OrderIn, user=Depends(current_user), db=Depends(get_db)):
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
    return order_out(order)


@app.get("/api/orders")
def my_orders(user=Depends(current_user), db=Depends(get_db)):
    s = select(Order).where(Order.user_id == user.id).order_by(Order.id.desc())
    return [order_out(o) for o in db.scalars(s)]


@app.get("/api/orders/{oid}")
def order_detail(oid: int, user=Depends(current_user), db=Depends(get_db)):
    o = db.get(Order, oid)
    if not o or (o.user_id != user.id and not user.is_admin):
        raise HTTPException(404, "Order not found")
    return order_out(o)


# ---------- admin ----------

@app.get("/api/admin/dashboard")
def dashboard(_=Depends(admin), db=Depends(get_db)):
    return {
        "count": db.scalar(select(func.count(Order.id))),
        "sales": db.scalar(select(func.coalesce(func.sum(Order.total), 0))),
        "low": db.scalar(select(func.count(Product.id)).where(
            Product.stock < 10, Product.active.is_(True))),
        "customers": db.scalar(select(func.count(User.id)).where(User.is_admin.is_(False))),
        "orders": [order_out(o) for o in db.scalars(
            select(Order).order_by(Order.id.desc()).limit(20))],
    }


@app.get("/api/admin/report")
def report(days: int = 14, _=Depends(admin), db=Depends(get_db)):
    days = max(1, min(days, 90))
    since = datetime.now(timezone.utc) - timedelta(days=days)
    rows = db.execute(
        select(func.date(Order.created).label("day"),
               func.sum(Order.total), func.count(Order.id))
        .where(Order.created >= since)
        .group_by(func.date(Order.created))
        .order_by(func.date(Order.created))
    ).all()
    return {"days": days,
            "points": [{"day": str(d), "sales": int(s or 0), "orders": c} for d, s, c in rows]}


@app.get("/api/admin/customers")
def customers(_=Depends(admin), db=Depends(get_db)):
    rows = db.execute(
        select(User.id, User.name, User.email, User.phone, User.created,
               func.count(Order.id), func.coalesce(func.sum(Order.total), 0))
        .outerjoin(Order, Order.user_id == User.id)
        .where(User.is_admin.is_(False))
        .group_by(User.id).order_by(User.id.desc())
    ).all()
    return [{"id": i, "name": n, "email": e, "phone": p, "created": c,
             "orders": oc, "spent": int(sp or 0)} for i, n, e, p, c, oc, sp in rows]


@app.get("/api/admin/products")
def admin_products(q: str = "", category: str = "", _=Depends(admin), db=Depends(get_db)):
    s = select(Product)
    if q:
        s = s.where(Product.name.ilike(f"%{q}%"))
    if category:
        s = s.where(Product.category == category)
    return [row(p) for p in db.scalars(s.order_by(Product.id.desc()))]


@app.patch("/api/admin/orders/{oid}")
def set_status(oid: int, d: Status, _=Depends(admin), db=Depends(get_db)):
    o = db.get(Order, oid)
    if not o:
        raise HTTPException(404, "Order not found")
    o.status = d.status
    db.commit()
    return order_out(o)


@app.get("/api/health")
def health():
    return {"status": "ok"}


app.mount("/", StaticFiles(directory=str(STATIC), html=True))
