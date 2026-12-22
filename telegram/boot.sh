#!/bin/sh
# Railway boot for the telegram service when it runs from the public
# python:3.13-alpine image instead of building telegram/Dockerfile.
# Start command:
#   /bin/sh -c "wget -qO /tmp/boot.sh https://raw.githubusercontent.com/PavloJedi/google-tasks-mcp/<sha>/telegram/boot.sh && exec sh /tmp/boot.sh <sha>"
# No secrets here: they come from Railway variables.
set -eu
REF="${1:?usage: boot.sh <commit-sha>}"
# Pinned upstream commit, same as telegram/Dockerfile.
TG_REF=efd0aa3c1cc7be9351e43b8d8498b45feffbfeb5

echo "boot: installing caddy"
apk add --no-cache caddy >/dev/null

rm -rf /tmp/repo /tmp/tg /app && mkdir -p /tmp/repo /tmp/tg /srv
wget -qO /tmp/repo.tgz "https://codeload.github.com/PavloJedi/google-tasks-mcp/tar.gz/$REF"
tar xzf /tmp/repo.tgz -C /tmp/repo && rm /tmp/repo.tgz
wget -qO /tmp/tg.tgz "https://codeload.github.com/chigwell/telegram-mcp/tar.gz/$TG_REF"
tar xzf /tmp/tg.tgz -C /tmp/tg && rm /tmp/tg.tgz
mv /tmp/tg/* /app && mkdir -p /app/data
cp /tmp/repo/*/telegram/Caddyfile /tmp/repo/*/telegram/start.sh /srv/

echo "boot: installing telegram-mcp $TG_REF"
pip install --no-cache-dir --disable-pip-version-check -q --root-user-action=ignore -r /app/requirements.txt

export PYTHONUNBUFFERED=1 MCP_TRANSPORT=http MCP_HOST=127.0.0.1 MCP_PORT=8765
export TELEGRAM_EXPOSED_TOOLS="${TELEGRAM_EXPOSED_TOOLS:-read-only}"
cd /app
echo "boot: starting"
exec sh /srv/start.sh
