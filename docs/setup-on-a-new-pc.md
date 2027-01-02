# Setting Glowora up on another PC

From a bare Windows machine to a running site, without using `run.ps1`.
Every command is typed by hand, so you can see what each one does.

Tested against Python 3.11.9 and PostgreSQL 16.13 on Windows 11.

---

## Before you start: install these three

| | Check it worked |
|---|---|
| **Git** — [git-scm.com](https://git-scm.com/download/win) | `git --version` |
| **Python 3.11** — [python.org](https://www.python.org/downloads/) — tick **"Add python.exe to PATH"** in the installer | `python --version` |
| **PostgreSQL 16** — [postgresql.org](https://www.postgresql.org/download/windows/) — **write down the postgres password** the installer asks for | `psql --version` |

Python 3.10 or newer will do; the project is written against 3.11. If
`psql` is not found after installing PostgreSQL, add
`C:\Program Files\PostgreSQL\16\bin` to your PATH, or use the full path to
`psql.exe` in step 3.

Open a **new** PowerShell window after installing, or PATH changes will not
have taken effect.

---

## Step 1 — Clone the repository

```powershell
cd ~\Downloads
git clone https://github.com/Magesh-Vel/glowora.git
cd glowora
```

You should now see `glowora-backend`, `glowora-frontend`, `docs`, `README.md`
and `run.ps1`. The 13 product photographs come with the clone; `.env`,
`venv/`, `uploads/` and `outbox/` do not — the next steps create them.

---

## Step 2 — Create the virtual environment and install dependencies

Run both from the repository root:

```powershell
python -m venv venv
.\venv\Scripts\python.exe -m pip install -r glowora-backend\requirements.txt
```

Eight pinned packages install: FastAPI, uvicorn, SQLAlchemy, psycopg,
Pydantic, PyJWT, python-dotenv and python-multipart.

**Put `venv` at the repository root, with that name.** It is the only spelling
`.gitignore` covers, so anywhere else and git will offer to commit thousands of
library files.

You do not have to activate the venv. Calling `.\venv\Scripts\python.exe`
directly, as above, uses it either way. If you prefer activating:

```powershell
.\venv\Scripts\Activate.ps1
```

If PowerShell refuses that with an execution-policy error, either keep using
the full path, or allow local scripts for your user:

```powershell
Set-ExecutionPolicy -Scope CurrentUser RemoteSigned
```

---

## Step 3 — Create the database

```powershell
psql -U postgres -c "CREATE DATABASE glowora"
```

It asks for the postgres password from the installer. On success it prints
`CREATE DATABASE`.

If it says the database already exists, that is fine — skip ahead.

---

## Step 4 — Write the `.env` file

**This is the step people get wrong: `.env` goes in `glowora-backend\`, not in
the repository root.** The backend looks for it beside `app/`, and nowhere
else.

```powershell
copy glowora-backend\.env.example glowora-backend\.env
```

Now generate a secret key and copy the line it prints:

```powershell
.\venv\Scripts\python.exe -c "import secrets; print(secrets.token_hex(32))"
```

Open `glowora-backend\.env` in an editor and set two values:

```ini
DATABASE_URL=postgresql://postgres:YOUR_POSTGRES_PASSWORD@localhost:5432/glowora
SECRET_KEY=paste_the_64_characters_you_just_generated
```

Leave everything else as it is. In particular leave `SMTP_HOST` blank — with no
mail server configured, password-reset and stock emails are written to
`glowora-backend\outbox\` as text files instead of being sent, which is what
you want while testing.

`.env` is ignored by git, so it never travels with the repository. Every new
machine needs its own.

---

## Step 5 — Create the tables and sample data

```powershell
cd glowora-backend
..\venv\Scripts\python.exe seed.py
cd ..
```

It prints `Added 8 products`, `Added 3 offers`, `Done`. This creates every
table, adds eight products and three coupon codes (`GLOW10`, `SHINE15`,
`FESTIVE25`), and writes a placeholder image per product into
`glowora-frontend\uploads\`.

Safe to run more than once: it skips rows that already exist.

---

## Step 6 — Start the server

```powershell
cd glowora-backend
..\venv\Scripts\uvicorn.exe app.main:app --reload
```

Wait for `Application startup complete`, then open <http://localhost:8000>.

**You must be inside `glowora-backend\` for this.** Python needs that folder on
its import path to find `app.main`, and it cannot be reached from the
repository root — `glowora-backend.app.main` is not a legal module name,
because a hyphen is not allowed in a Python identifier.

**You do not need to set any environment variables.** `app/db.py` loads
`glowora-backend\.env` itself when it is imported, which happens before
anything reads `SECRET_KEY`. That is also why `seed.py` works on its own in
step 5.

Stop the server with `Ctrl+C`.

---

## Step 7 — Make yourself an admin

The admin pages are hidden until an account is marked as one, and an account
has to exist before it can be promoted. So:

1. With the server running, open <http://localhost:8000/#/login/register>
   and create an account with a real email and password. (Clicking **Account**
   in the header while signed out gets you to the same place.)
2. Stop the server with `Ctrl+C`.
3. Promote that account:

   ```powershell
   .\venv\Scripts\python.exe seed.py you@your-email.com
   ```

   (from inside `glowora-backend`). It prints
   `you@your-email.com is now an admin`.
4. Start the server again and **log out and back in**. The browser saves the
   admin flag at the moment you sign in, so a session that began before the
   promotion still thinks it is an ordinary account and shows no Admin link.

An **Admin** link then appears in the header, leading to the dashboard,
products, orders, customers, offers, reviews, stock alerts and reports.

---

## That is it

The whole thing, once everything is installed:

```powershell
git clone https://github.com/Magesh-Vel/glowora.git
cd glowora
python -m venv venv
.\venv\Scripts\python.exe -m pip install -r glowora-backend\requirements.txt
psql -U postgres -c "CREATE DATABASE glowora"
copy glowora-backend\.env.example glowora-backend\.env
#   ... edit glowora-backend\.env: DATABASE_URL and SECRET_KEY ...
cd glowora-backend
..\venv\Scripts\python.exe seed.py
..\venv\Scripts\uvicorn.exe app.main:app --reload
```

To start it again another day, only the last line matters — from inside
`glowora-backend`.

---

## When something goes wrong

| What you see | What it means |
|---|---|
| `ModuleNotFoundError: No module named 'app'` | You are in the repository root. `cd glowora-backend` first. |
| `ModuleNotFoundError: No module named 'fastapi'` | You used the system `python` instead of the venv's. Use `..\venv\Scripts\python.exe`. |
| `KeyError: 'SECRET_KEY'` | No `glowora-backend\.env`, or it is sitting in the repository root instead. |
| `SECRET_KEY must be at least 32 characters` | `.env` still has the placeholder text. Generate one (step 4). |
| `connection to server at "localhost" failed` | PostgreSQL is not running, or the password in `DATABASE_URL` is wrong. Check the service is started in `services.msc`. |
| `database "glowora" does not exist` | Step 3 was skipped. |
| `password authentication failed for user "postgres"` | Wrong password in `DATABASE_URL`. |
| `psql: command not found` | PostgreSQL's `bin` folder is not on PATH. Use the full path to `psql.exe`. |
| Site loads but every product tile is blank | `seed.py` has not run, so `glowora-frontend\uploads\` is empty. |
| No **Admin** link after promoting yourself | Log out and back in — the browser stores the flag at sign-in. |
| `running scripts is disabled on this system` | PowerShell execution policy. See step 2. |

---

## Notes

- **Nothing needs building.** The frontend is plain HTML, CSS and JavaScript,
  served straight off disk by the backend. There is no Node, no npm, no bundler
  — a browser gets the same `app.js` that is in the folder.
- **`run.ps1` does steps 6's work in one line**, if you ever want it: it
  changes into `glowora-backend`, loads `.env`, and starts uvicorn with
  `--reload`. These instructions avoid it on purpose.
- **Do not copy `venv` between machines.** A virtualenv hard-codes absolute
  paths in its scripts, so a copied one points at the old PC and breaks.
  Recreate it with step 2.
- **Moving or renaming the two top folders breaks the app.** `app/main.py`
  finds the frontend as a sibling directory named exactly
  `glowora-frontend`.
- For what each file in the project actually does, see
  [how-it-works.md](how-it-works.md).
