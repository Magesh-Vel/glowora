"""Seed Glowora.

    python seed.py                -> sample products, offers and placeholder images
    python seed.py you@mail.com   -> make that registered user an admin
    python seed.py --reset        -> drop every table, recreate and reseed
"""
import sys
from pathlib import Path
from sqlalchemy import select
from app.db import Base, engine, Session, User, Product, Offer

UPLOADS = Path(__file__).resolve().parents[1] / "glowora-frontend" / "uploads"

# name, category, price, stock, description, (background, accent)
PRODUCTS = [
    ("Hydration Cream", "Skincare", 599, 24,
     "A light daily moisturiser that keeps skin soft without feeling greasy.",
     ("#f3e3ec", "#9c4f7d")),
    ("Face Cleanser", "Skincare", 349, 8,
     "Gentle gel cleanser that lifts away dirt and make-up.", ("#e8eef0", "#44707d")),
    ("Vitamin C Serum", "Skincare", 799, 24,
     "Brightening serum for an even tone and a healthy glow.", ("#fdeede", "#b86b21")),
    ("Lip Color", "Makeup", 429, 24,
     "Creamy, long-wear lip colour with a soft matte finish.", ("#f7dfe2", "#a83244")),
    ("Sunscreen", "Skincare", 499, 24,
     "Broad spectrum SPF 50, light on skin and leaves no white cast.", ("#fdf3dc", "#9a7a22")),
    ("Body Lotion", "Body Care", 399, 24,
     "Everyday body lotion with shea butter for lasting softness.", ("#eae6f2", "#5d4f8c")),
    ("Argan Hair Oil", "Haircare", 649, 15,
     "Nourishing hair oil that tames frizz and adds shine.", ("#eff0e2", "#6b7a33")),
    ("Matte Foundation", "Makeup", 899, 6,
     "Buildable medium coverage foundation with a natural matte finish.",
     ("#f6e7dc", "#8a5a3b")),
]

OFFERS = [
    ("GLOW10", "10% off your order", 10, 0),
    ("SHINE15", "15% off orders above INR 1000", 15, 1000),
    ("FESTIVE25", "25% off orders above INR 2000", 25, 2000),
]


def placeholder(name, bg, accent):
    """Write a simple SVG so every product has an image out of the box."""
    UPLOADS.mkdir(parents=True, exist_ok=True)
    slug = name.lower().replace(" ", "-")
    path = UPLOADS / f"{slug}.svg"
    initials = "".join(w[0] for w in name.split()[:2]).upper()
    path.write_text(
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 400" role="img" '
        f'aria-label="{name}">'
        f'<rect width="400" height="400" fill="{bg}"/>'
        f'<circle cx="200" cy="168" r="96" fill="{accent}" opacity="0.14"/>'
        f'<text x="200" y="196" text-anchor="middle" font-family="Georgia,serif" '
        f'font-size="78" fill="{accent}">{initials}</text>'
        f'<text x="200" y="312" text-anchor="middle" font-family="system-ui,sans-serif" '
        f'font-size="23" fill="{accent}" opacity="0.85">{name}</text></svg>',
        encoding="utf-8")
    return f"/uploads/{slug}.svg"


def main():
    args = [a for a in sys.argv[1:]]

    if "--reset" in args:
        Base.metadata.drop_all(engine)
        print("Dropped all tables")
        args.remove("--reset")

    Base.metadata.create_all(engine)

    with Session() as db:
        if args:  # promote a user to admin
            email = args[0].strip().lower()
            u = db.scalar(select(User).where(User.email == email))
            if not u:
                sys.exit(f"No user with email {email}. Register on the site first.")
            u.is_admin = True
            db.commit()
            print(f"{email} is now an admin")
            return

        if not db.scalar(select(Product)):
            for name, cat, price, stock, desc, (bg, accent) in PRODUCTS:
                db.add(Product(name=name, category=cat, price=price, stock=stock,
                               description=desc, image=placeholder(name, bg, accent)))
            print(f"Added {len(PRODUCTS)} products")
        else:
            # keep existing rows but make sure each one has an image
            filled = 0
            for p in db.scalars(select(Product)):
                if not p.image:
                    match = next((x for x in PRODUCTS if x[0] == p.name), None)
                    bg, accent = match[5] if match else ("#f3e3ec", "#9c4f7d")
                    p.image = placeholder(p.name, bg, accent)
                    filled += 1
            print(f"Products already seeded ({filled} images added)")

        if not db.scalar(select(Offer)):
            for code, title, percent, min_total in OFFERS:
                db.add(Offer(code=code, title=title, percent=percent, min_total=min_total))
            print(f"Added {len(OFFERS)} offers")

        db.commit()
        print("Done")


if __name__ == "__main__":
    main()
