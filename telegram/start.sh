#!/bin/sh
set -eu

if [ "${#MCP_SECRET}" -lt 32 ]; then
  echo "MCP_SECRET is missing or shorter than 32 characters. Refusing to start." >&2
  exit 1
fi
: "${TELEGRAM_API_ID:?set TELEGRAM_API_ID}"
: "${TELEGRAM_API_HASH:?set TELEGRAM_API_HASH}"
: "${TELEGRAM_SESSION_STRING:?set TELEGRAM_SESSION_STRING}"

# The upstream server also checks this token, so even inside the container
# nothing talks to it without the secret.
export TELEGRAM_MCP_HTTP_TOKEN="$MCP_SECRET"

python /app/main.py &
MCP_PID=$!

caddy run --config /srv/Caddyfile --adapter caddyfile &
CADDY_PID=$!

# Exit (and let Railway restart us) as soon as either process dies.
while kill -0 "$MCP_PID" 2>/dev/null && kill -0 "$CADDY_PID" 2>/dev/null; do
  sleep 5
done
kill "$MCP_PID" "$CADDY_PID" 2>/dev/null || true
exit 1
