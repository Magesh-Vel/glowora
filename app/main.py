import os, hashlib, hmac, secrets
from datetime import datetime, timedelta, timezone
from typing import Literal
import jwt
from fastapi import FastAPI, Depends, HTTPException
from fastapi.security import HTTPBearer, HTTPAuthorizationCredentials
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, EmailStr, Field
from sqlalchemy import select, func
from .db import Base, engine, Session, User, Product, Order, Item

SECRET = os.environ["SECRET_KEY"]
Base.metadata.create_all(engine)
app = FastAPI(title="Glowora")

def get_db():
    with Session() as db:
        yield db

def hashed(pw, salt=None):
    salt = salt or secrets.token_hex(16)
    return salt + "$" + hashlib.pbkdf2_hmac("sha256", pw.encode(), salt.encode(), 600_000).hex()

def current_user(c: HTTPAuthorizationCredentials = Depends(HTTPBearer()), db=Depends(get_db)):
    try:
        uid = int(jwt.decode(c.credentials, SECRET, algorithms=["HS256"])["sub"])
    except jwt.PyJWTError:
        raise HTTPException(401, "Please log in again")
    user = db.get(User, uid)
    if not user:
        raise HTTPException(401, "Please log in again")
    return user

def admin(user=Depends(current_user)):
    if not user.is_admin:
        raise HTTPException(403, "Admin only")
    return user

class Login(BaseModel):
    email: EmailStr
    password: str = Field(min_length=8)
class Register(Login):
    name: str = Field(min_length=1)
class ProductIn(BaseModel):
    name: str = Field(min_length=1)
    category: Literal["Skincare", "Makeup", "Haircare", "Body Care"]
    description: str = ""
    price: int = Field(gt=0)
    stock: int = Field(ge=0)
class Line(BaseModel):
    product_id: int
    qty: int = Field(gt=0, le=20)
class OrderIn(BaseModel):
    phone: str = Field(min_length=10)
    address: str = Field(min_length=5)
    items: list[Line] = Field(min_length=1)
class Status(BaseModel):
    status: Literal["Placed", "Confirmed", "Processing", "Shipped", "Delivered"]

def token(u):
    exp = datetime.now(timezone.utc) + timedelta(hours=12)
    return {"token": jwt.encode({"sub": str(u.id), "exp": exp}, SECRET, "HS256"), "is_admin": u.is_admin}

@app.post("/api/register")
def register(d: Register, db=Depends(get_db)):
    if db.scalar(select(User).where(User.email == d.email)):
        raise HTTPException(400, "Email already registered")
    u = User(name=d.name, email=d.email, password=hashed(d.password))
    db.add(u); db.commit()
    return token(u)

@app.post("/api/login")
def login(d: Login, db=Depends(get_db)):
    u = db.scalar(select(User).where(User.email == d.email))
    if not u or not hmac.compare_digest(u.password, hashed(d.password, u.password.split("$")[0])):
        raise HTTPException(401, "Wrong email or password")
    return token(u)

def row(o):
    return {c.name: getattr(o, c.name) for c in o.__table__.columns}

def order_out(o):
    return row(o) | {"items": [row(i) for i in o.items]}

@app.get("/api/products")
def products(q: str = "", category: str = "", sort: str = "", db=Depends(get_db)):
    s = select(Product).where(Product.name.ilike(f"%{q}%"))
    if category:
        s = s.where(Product.category == category)
    s = s.order_by({"low": Product.price, "high": Product.price.desc()}.get(sort, Product.id))
    return [row(p) for p in db.scalars(s)]

@app.post("/api/products")
def add_product(d: ProductIn, _=Depends(admin), db=Depends(get_db)):
    p = Product(**d.model_dump())
    db.add(p); db.commit()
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

@app.post("/api/orders")
def place_order(d: OrderIn, user=Depends(current_user), db=Depends(get_db)):
    order = Order(user_id=user.id, phone=d.phone, address=d.address, total=0)
    for line in sorted(d.items, key=lambda x: x.product_id):
        p = db.get(Product, line.product_id, with_for_update=True)
        if not p or p.stock < line.qty:
            raise HTTPException(400, "Not enough stock")
        p.stock -= line.qty
        order.total += p.price * line.qty
        order.items.append(Item(product_id=p.id, name=p.name, price=p.price, qty=line.qty))
    db.add(order); db.commit()
    return order_out(order)

@app.get("/api/orders")
def my_orders(user=Depends(current_user), db=Depends(get_db)):
    s = select(Order).where(Order.user_id == user.id).order_by(Order.id.desc())
    return [order_out(o) for o in db.scalars(s)]

@app.get("/api/admin/dashboard")
def dashboard(_=Depends(admin), db=Depends(get_db)):
    return {
        "count": db.scalar(select(func.count(Order.id))),
        "sales": db.scalar(select(func.coalesce(func.sum(Order.total), 0))),
        "low": db.scalar(select(func.count(Product.id)).where(Product.stock < 10)),
        "orders": [order_out(o) for o in db.scalars(select(Order).order_by(Order.id.desc()).limit(20))],
    }

@app.patch("/api/admin/orders/{oid}")
def set_status(oid: int, d: Status, _=Depends(admin), db=Depends(get_db)):
    o = db.get(Order, oid)
    if not o:
        raise HTTPException(404, "Order not found")
    o.status = d.status
    db.commit()
    return order_out(o)

app.mount("/", StaticFiles(directory="static", html=True))
