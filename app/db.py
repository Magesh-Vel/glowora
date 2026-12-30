import os
from datetime import datetime, timezone
from typing import Optional
from sqlalchemy import create_engine, ForeignKey, UniqueConstraint, Index, DateTime
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, relationship, sessionmaker

try:  # load .env when present, so seed.py and uvicorn both pick it up
    from dotenv import load_dotenv
    load_dotenv(os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), ".env"))
except ImportError:
    pass

engine = create_engine(os.environ["DATABASE_URL"])
Session = sessionmaker(engine)

def now():
    return datetime.now(timezone.utc)

class Base(DeclarativeBase): pass

class User(Base):
    __tablename__ = "users"
    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str]
    email: Mapped[str] = mapped_column(unique=True)
    phone: Mapped[str] = mapped_column(default="")
    password: Mapped[str]
    is_admin: Mapped[bool] = mapped_column(default=False)
    created: Mapped[datetime] = mapped_column(default=now)
    # bumped whenever the password changes, which retires every token issued before
    token_version: Mapped[int] = mapped_column(default=0, server_default="0")
    # new sign-ups start False; see migrate() for why the column default is True
    verified: Mapped[bool] = mapped_column(default=False, server_default="true")

class Product(Base):
    __tablename__ = "products"
    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(index=True)
    category: Mapped[str] = mapped_column(index=True)
    description: Mapped[str] = mapped_column(default="")
    price: Mapped[int]
    stock: Mapped[int]
    image: Mapped[str] = mapped_column(default="")
    active: Mapped[bool] = mapped_column(default=True)
    # warn the admin once stock falls below this; 0 turns the warning off
    low_stock_at: Mapped[int] = mapped_column(default=10, server_default="10")
    # True once an email has gone out about this dip, so a second order does not
    # send a second email. Restocking above the level sets it back to False.
    alerted: Mapped[bool] = mapped_column(default=False, server_default="false")

class Address(Base):
    __tablename__ = "addresses"
    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    label: Mapped[str] = mapped_column(default="Home")
    name: Mapped[str]
    phone: Mapped[str]
    line: Mapped[str]
    city: Mapped[str] = mapped_column(default="")
    pincode: Mapped[str] = mapped_column(default="")

class Wishlist(Base):
    __tablename__ = "wishlist"
    __table_args__ = (UniqueConstraint("user_id", "product_id", name="uq_wishlist_user_product"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    product_id: Mapped[int] = mapped_column(ForeignKey("products.id", ondelete="CASCADE"))

class Offer(Base):
    __tablename__ = "offers"
    id: Mapped[int] = mapped_column(primary_key=True)
    code: Mapped[str] = mapped_column(unique=True)
    title: Mapped[str] = mapped_column(default="")
    percent: Mapped[int] = mapped_column(default=0)
    min_total: Mapped[int] = mapped_column(default=0)
    active: Mapped[bool] = mapped_column(default=True)

class PasswordReset(Base):
    __tablename__ = "password_resets"
    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    # only a SHA-256 of the emailed token is kept, so a leaked database
    # cannot be used to reset anybody's password
    token_hash: Mapped[str] = mapped_column(unique=True, index=True)
    # TIMESTAMPTZ, not plain TIMESTAMP: a plain one stores the clock reading
    # without the zone, so an expiry written in UTC reads back as local time
    # and the link appears hours fresher than it is
    created: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    expires: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    used: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), default=None)


class EmailVerification(Base):
    __tablename__ = "email_verifications"
    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    token_hash: Mapped[str] = mapped_column(unique=True, index=True)
    created: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=now)
    expires: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    used: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True), default=None)


class Review(Base):
    __tablename__ = "reviews"
    # one review per customer per product; the API also checks they bought it
    __table_args__ = (UniqueConstraint("user_id", "product_id", name="uq_review_user_product"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    product_id: Mapped[int] = mapped_column(ForeignKey("products.id", ondelete="CASCADE"), index=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    rating: Mapped[int]
    body: Mapped[str] = mapped_column(default="")
    created: Mapped[datetime] = mapped_column(default=now)


class Order(Base):
    __tablename__ = "orders"
    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    name: Mapped[str] = mapped_column(default="")
    phone: Mapped[str]
    address: Mapped[str]
    subtotal: Mapped[int] = mapped_column(default=0)
    discount: Mapped[int] = mapped_column(default=0)
    delivery: Mapped[int] = mapped_column(default=0)
    total: Mapped[int] = mapped_column(default=0)
    coupon: Mapped[str] = mapped_column(default="")
    payment: Mapped[str] = mapped_column(default="Cash on Delivery")
    status: Mapped[str] = mapped_column(default="Placed")
    # set when the order is cancelled; TIMESTAMPTZ so the time means the same
    # instant wherever it is read back from
    cancelled: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), default=None)
    cancel_reason: Mapped[str] = mapped_column(default="", server_default="")
    # "customer" or "shop"; blank on orders cancelled before this was recorded
    cancelled_by: Mapped[str] = mapped_column(default="", server_default="")
    created: Mapped[datetime] = mapped_column(default=now, index=True)
    items: Mapped[list["Item"]] = relationship(cascade="all, delete-orphan", lazy="selectin")

class Item(Base):
    __tablename__ = "order_items"
    id: Mapped[int] = mapped_column(primary_key=True)
    order_id: Mapped[int] = mapped_column(ForeignKey("orders.id", ondelete="CASCADE"), index=True)
    product_id: Mapped[int] = mapped_column(ForeignKey("products.id"))
    name: Mapped[str]
    price: Mapped[int]
    qty: Mapped[int]
    image: Mapped[str] = mapped_column(default="")

Index("ix_orders_user_created", Order.user_id, Order.created.desc())


# create_all() makes missing tables but never alters a table that already
# exists, so columns added after the first run need this. Each statement is
# written to be safe to run again, which is why it can run on every start.
LATER_COLUMNS = [
    "ALTER TABLE products ADD COLUMN IF NOT EXISTS low_stock_at INTEGER NOT NULL DEFAULT 10",
    # DEFAULT FALSE: anything already low gets one email the next time its stock
    # moves, which is the point of the feature. Nothing is sent on startup.
    "ALTER TABLE products ADD COLUMN IF NOT EXISTS alerted BOOLEAN NOT NULL DEFAULT FALSE",
    "ALTER TABLE orders ADD COLUMN IF NOT EXISTS cancelled TIMESTAMPTZ",
    "ALTER TABLE orders ADD COLUMN IF NOT EXISTS cancel_reason VARCHAR NOT NULL DEFAULT ''",
    "ALTER TABLE orders ADD COLUMN IF NOT EXISTS cancelled_by VARCHAR NOT NULL DEFAULT ''",
    "ALTER TABLE users ADD COLUMN IF NOT EXISTS token_version INTEGER NOT NULL DEFAULT 0",
    # DEFAULT TRUE on purpose: accounts that existed before verification was
    # added are treated as already confirmed, so nobody is locked out. New rows
    # are inserted with False explicitly, from the model default above.
    "ALTER TABLE users ADD COLUMN IF NOT EXISTS verified BOOLEAN NOT NULL DEFAULT TRUE",
    # Reset timestamps must carry their zone. Only runs where the column is
    # still the old zone-less kind, and reads the old values back in the zone
    # the server actually wrote them in.
    """
    DO $$
    BEGIN
      IF EXISTS (SELECT 1 FROM information_schema.columns
                 WHERE table_name = 'password_resets'
                   AND column_name = 'expires'
                   AND data_type = 'timestamp without time zone') THEN
        ALTER TABLE password_resets
          ALTER COLUMN created TYPE TIMESTAMPTZ
            USING created AT TIME ZONE current_setting('TimeZone'),
          ALTER COLUMN expires TYPE TIMESTAMPTZ
            USING expires AT TIME ZONE current_setting('TimeZone'),
          ALTER COLUMN used TYPE TIMESTAMPTZ
            USING used AT TIME ZONE current_setting('TimeZone');
      END IF;
    END $$;
    """,
]


def migrate():
    from sqlalchemy import text
    with engine.begin() as c:
        for sql in LATER_COLUMNS:
            c.execute(text(sql))
