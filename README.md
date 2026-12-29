# Glowora
Cosmetics store: HTML/CSS/JS, FastAPI, PostgreSQL, SQLAlchemy, Pydantic, JWT.

## Run
1. Create a PostgreSQL database named `glowora`:
   `psql -U postgres -c "CREATE DATABASE glowora"`
2. `python -m venv venv`, activate it, then `pip install -r requirements.txt`
3. Copy `.env.example` to `.env` and fill in your database URL and a random
   `SECRET_KEY` of 32+ characters (`python -c "import secrets; print(secrets.token_hex(32))"`).
4. `python seed.py` (loads `.env` automatically)
5. `.\run.ps1` on Windows, or set the env vars yourself and run
   `uvicorn app.main:app --reload`. Then open http://localhost:8000

Run both commands from this folder: the app serves `static/` by relative path.

Admin: register on the site, then `python seed.py you@mail.com`.
API testing (Postman or http://localhost:8000/docs): send `Authorization: Bearer <token>`.

## Database driver
SQLAlchemy 2.1+ maps plain `postgresql://` URLs to psycopg 3, so this project
uses `psycopg[binary]`. If you pin SQLAlchemy 2.0 with `psycopg2-binary`
instead, write the URL as `postgresql+psycopg2://`.

## Not done yet
Online payment, wishlist, offers, reports chart, image upload, addresses/profile page.
