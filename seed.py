"""python seed.py  -> sample products | python seed.py you@mail.com -> make that user admin"""
import sys
from sqlalchemy import select
from app.db import Base, engine, Session, User, Product

Base.metadata.create_all(engine)
with Session() as db:
    if len(sys.argv) > 1:
        u = db.scalar(select(User).where(User.email == sys.argv[1]))
        if not u:
            sys.exit("Register this email on the site first")
        u.is_admin = True
    elif not db.scalar(select(Product)):
        for n, c, p in [("Hydration Cream","Skincare",599), ("Face Cleanser","Skincare",349),
                        ("Vitamin C Serum","Skincare",799), ("Lip Color","Makeup",429),
                        ("Sunscreen","Skincare",499), ("Body Lotion","Body Care",399)]:
            db.add(Product(name=n, category=c, price=p, stock=24, description=f"{n} for everyday care."))
    db.commit()
    print("Done")
