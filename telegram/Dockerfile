# Telegram MCP (chigwell/telegram-mcp) for Railway, behind Caddy.
# Caddy exposes https://<domain>/mcp/<MCP_SECRET> and adds the bearer token,
# because Claude custom connectors can't send an Authorization header.
FROM python:3.13-alpine

# Pinned upstream commit (v3.5.43). Bump deliberately after reviewing changes.
ARG TELEGRAM_MCP_REF=efd0aa3c1cc7be9351e43b8d8498b45feffbfeb5

ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1

RUN apk add --no-cache git caddy ffmpeg \
 && git clone https://github.com/chigwell/telegram-mcp.git /app \
 && cd /app && git checkout "$TELEGRAM_MCP_REF" && rm -rf .git \
 && pip install --no-cache-dir -r requirements.txt \
 && apk del git

WORKDIR /app
COPY Caddyfile start.sh /srv/
RUN chmod +x /srv/start.sh \
 && adduser --disabled-password --gecos "" appuser \
 && mkdir -p /app/data /home/appuser/.local/share/caddy \
 && chown -R appuser:appuser /app /home/appuser

USER appuser

# Telegram MCP listens only inside the container; Caddy is the public face.
ENV MCP_TRANSPORT=http \
    MCP_HOST=127.0.0.1 \
    MCP_PORT=8765 \
    TELEGRAM_EXPOSED_TOOLS=read-only

CMD ["/srv/start.sh"]
