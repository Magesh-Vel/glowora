#!/bin/sh
# Starts Glowora for real. Expects the environment to be set already (systemd,
# a container, or `set -a; . ./.env; set +a` in a shell) and APP_ENV=production.
#
# No --reload: the file watcher is for development only.
# --proxy-headers with --forwarded-allow-ips lets uvicorn trust the
# X-Forwarded-* headers from the proxy in front of it, so the app sees the real
# client address and scheme rather than the proxy's. Only set the allow-list to
# the proxy's own address; trusting anything else lets a client forge them.
set -eu

: "${APP_ENV:?set APP_ENV=production}"
: "${SECRET_KEY:?set SECRET_KEY}"
: "${DATABASE_URL:?set DATABASE_URL}"

if [ "$APP_ENV" != "production" ]; then
  echo "APP_ENV is '$APP_ENV'; this script is for production only." >&2
  exit 1
fi

# The venv's own uvicorn, not whatever is first on PATH: under systemd the
# PATH is not the one your shell has.
UVICORN="${UVICORN:-./venv/bin/uvicorn}"
[ -x "$UVICORN" ] || UVICORN="$(command -v uvicorn)" || {
  echo "uvicorn not found; set UVICORN to its path" >&2; exit 1; }

exec "$UVICORN" app.main:app \
  --host 127.0.0.1 \
  --port 8000 \
  --workers "${WEB_WORKERS:-4}" \
  --proxy-headers \
  --forwarded-allow-ips "${PROXY_IPS:-127.0.0.1}" \
  --no-server-header \
  --log-level info
