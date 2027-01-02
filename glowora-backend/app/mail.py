"""Sending email.

Set the SMTP_* values in .env and mail goes out for real. Leave SMTP_HOST
blank and nothing is sent: the message is printed to the terminal and saved
under outbox/ instead, so password reset can be built and tested without an
email account. Uses Python's built-in smtplib, so there is no new dependency.
"""
import logging
import os
import smtplib
import ssl
from datetime import datetime, timezone
from email.message import EmailMessage
from pathlib import Path

OUTBOX = Path(__file__).resolve().parent.parent / "outbox"

# Goes through uvicorn's handlers, so failures land wherever the server's log
# lands rather than only on somebody's terminal.
log = logging.getLogger("glowora.mail")


def _production():
    return os.environ.get("APP_ENV", "development").strip().lower() == "production"


def settings():
    """Read the SMTP settings fresh each time, so .env changes need no restart."""
    return {
        "host": os.environ.get("SMTP_HOST", "").strip(),
        "port": int(os.environ.get("SMTP_PORT", "587") or 587),
        "user": os.environ.get("SMTP_USER", "").strip(),
        "password": os.environ.get("SMTP_PASSWORD", "").strip(),
        "sender": os.environ.get("MAIL_FROM", "Glowora <no-reply@glowora.local>").strip(),
        "ssl": os.environ.get("SMTP_SSL", "").strip().lower() in ("1", "true", "yes"),
    }


def app_url():
    return os.environ.get("APP_URL", "http://localhost:8000").rstrip("/")


def _save_to_outbox(to, subject, body):
    OUTBOX.mkdir(exist_ok=True)
    stamp = datetime.now(timezone.utc).strftime("%Y%m%d-%H%M%S-%f")
    safe = "".join(c if c.isalnum() or c in "-_." else "_" for c in to)
    path = OUTBOX / f"{stamp}-{safe}.txt"
    path.write_text(f"To: {to}\nSubject: {subject}\n\n{body}\n", encoding="utf-8")
    return path


def send(to: str, subject: str, body: str) -> bool:
    """Send one plain-text email. True if it really went out over SMTP.

    Never raises: a mail problem must not break the request that triggered it,
    and must not reveal whether an address is registered.

    A message body can carry a live password-reset link, so it is only ever
    written down or printed in development, where that is the point: there is
    no mail server and the link has to be reachable somehow. In production the
    body is never logged, never saved, and never printed.
    """
    cfg = settings()

    if not cfg["host"]:
        if _production():
            # Writing a working reset token to disk is not a fallback, it is a
            # second way in. Say loudly that mail is unconfigured and drop it.
            log.error("SMTP_HOST is not set and APP_ENV=production: "
                      "cannot send %r to %s. The message was discarded, not "
                      "saved, because its body may contain a reset link.",
                      subject, to)
            return False
        path = _save_to_outbox(to, subject, body)
        print("\n[email] SMTP_HOST is not set, so nothing was sent.")
        print(f"[email] To:      {to}")
        print(f"[email] Subject: {subject}")
        for line in body.strip().splitlines():
            print(f"[email] {line}")
        print(f"[email] saved to {path}\n", flush=True)
        return False

    msg = EmailMessage()
    msg["From"] = cfg["sender"]
    msg["To"] = to
    msg["Subject"] = subject
    msg.set_content(body)

    try:
        if cfg["ssl"]:
            with smtplib.SMTP_SSL(cfg["host"], cfg["port"],
                                  context=ssl.create_default_context(), timeout=20) as s:
                if cfg["user"]:
                    s.login(cfg["user"], cfg["password"])
                s.send_message(msg)
        else:
            with smtplib.SMTP(cfg["host"], cfg["port"], timeout=20) as s:
                s.starttls(context=ssl.create_default_context())
                if cfg["user"]:
                    s.login(cfg["user"], cfg["password"])
                s.send_message(msg)
        return True
    except Exception as e:
        # Log the failure and carry on: the caller still replies as if all went
        # well, because the reply must not say whether an address is registered.
        #
        # The recipient, the subject and the error are enough to diagnose this.
        # The body is deliberately not among them: it can hold a live reset
        # link, and this used to be saved to outbox/ on failure, which turned a
        # flaky mail server into a working reset token sitting on disk. The
        # SMTP password is never logged either -- it is only ever read from the
        # environment and handed to smtplib.
        log.error("could not send %r to %s: %s: %s",
                  subject, to, type(e).__name__, e)
        if not _production():
            _save_to_outbox(to, subject, body)      # dev convenience only
        return False


def grouped(n) -> str:
    """Indian digit grouping, without a currency mark: 124500 -> 1,24,500."""
    n = int(n or 0)
    s = str(abs(n))
    if len(s) > 3:                       # last three, then pairs, Indian style
        head, tail = s[:-3], s[-3:]
        parts = []
        while len(head) > 2:
            parts.insert(0, head[-2:])
            head = head[:-2]
        if head:
            parts.insert(0, head)
        s = ",".join(parts + [tail])
    return f"{'-' if n < 0 else ''}{s}"


def _money(n) -> str:
    """INR rather than the rupee sign, on purpose.

    The site says Rs. with the sign, but these go out as plain text to mail
    clients whose encoding we do not control, and a sign that arrives as a
    question mark beside a figure is worse than three plain letters. Anything
    shown in the browser uses the sign; see money() in glowora-frontend/app.js.
    """
    return f"INR {grouped(n)}"


def _order_lines(order: dict) -> str:
    rows = [f"  - {i['name']} x{i['qty']}  {_money(i['price'] * i['qty'])}"
            for i in order.get("items", [])]
    rows.append(f"  Total: {_money(order.get('total'))}")
    return "\n".join(rows)


def order_cancelled_customer(order: dict, by_admin: bool, link: str) -> tuple[str, str]:
    """Confirmation to the person whose order it is, whoever cancelled it."""
    ref = f"GLW-{order['id']}"
    subject = f"Your Glowora order {ref} has been cancelled"
    opening = ("We have cancelled this order:" if by_admin
               else "You cancelled this order:")
    reason = order.get("cancel_reason") or ""
    body = f"""Hello {order.get('name') or 'there'},

{opening}

Order {ref}
{_order_lines(order)}
{f"{chr(10)}Reason given: {reason}{chr(10)}" if reason else ""}
Nothing is owed. This order was Cash on Delivery, so no payment was ever
taken and there is nothing to refund.

You can see it here:
{link}

{"If this was not what you expected, please reply to this email and we will help."
 if by_admin else "Changed your mind again? You are welcome to order any time."}

— Glowora
"""
    return subject, body


def order_cancelled_admin(order: dict, link: str) -> tuple[str, str]:
    """Tells the shop a customer called an order off, so nobody keeps packing it."""
    ref = f"GLW-{order['id']}"
    subject = f"Customer cancelled order {ref}"
    reason = order.get("cancel_reason") or ""
    body = f"""Hello,

A customer has cancelled their own order. Do not pack it.

Order {ref}
Customer: {order.get('name') or 'Customer'} ({order.get('phone') or 'no phone'})
{_order_lines(order)}
{f"{chr(10)}Reason given: {reason}{chr(10)}" if reason else ""}
The items have already gone back into stock, so there is nothing to adjust.

Open the order:
{link}

— Glowora
"""
    return subject, body


def low_stock_email(products: list, link: str) -> tuple[str, str]:
    """products: dicts with name, stock and low_stock_at. One email, any number."""
    out = [p for p in products if p["stock"] == 0]
    if len(products) == 1:
        p = products[0]
        subject = (f"Out of stock: {p['name']}" if p["stock"] == 0
                   else f"Low stock: {p['name']} ({p['stock']} left)")
    else:
        subject = f"{len(products)} products need restocking"
        if out:
            subject += f" ({len(out)} out of stock)"

    lines = []
    for p in sorted(products, key=lambda x: x["stock"]):
        if p["stock"] == 0:
            lines.append(f"  - {p['name']}: OUT OF STOCK")
        else:
            lines.append(f"  - {p['name']}: {p['stock']} left"
                         f" (alert level {p['low_stock_at']})")

    body = f"""Hello,

{'This product needs' if len(products) == 1 else 'These products need'} restocking:

{chr(10).join(lines)}

Update stock here:
{link}

You get this once per product. Restocking it above its alert level arms the
warning again. To change a level, edit the product and set "Alert me below".

— Glowora
"""
    return subject, body


def reset_email(name: str, link: str, minutes: int) -> tuple[str, str]:
    subject = "Reset your Glowora password"
    body = f"""Hello {name},

Someone asked to reset the password for your Glowora account.
Open this link to choose a new one:

{link}

The link works once and expires in {minutes} minutes.

If you did not ask for this, you can ignore this email — your password
has not changed.

— Glowora
"""
    return subject, body
