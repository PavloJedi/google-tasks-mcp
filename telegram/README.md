# Telegram MCP on Railway

Deploys [chigwell/telegram-mcp](https://github.com/chigwell/telegram-mcp) (pinned commit) on Railway
so Claude can use it as a custom connector. Caddy in front exposes `/mcp/<MCP_SECRET>` and adds the
bearer token the upstream server checks.

By default only read-only tools are exposed (`TELEGRAM_EXPOSED_TOOLS=read-only`).

## 1. Telegram credentials (once, on your laptop)

1. https://my.telegram.org → API development tools → create an app → copy `api_id` and `api_hash`.
2. Make a session string (QR login, nothing is sent anywhere):

   ```bash
   git clone https://github.com/chigwell/telegram-mcp.git && cd telegram-mcp
   printf 'TELEGRAM_API_ID=...\nTELEGRAM_API_HASH=...\n' > .env
   uv sync && uv run telegram-mcp-generate-session
   ```

   Choose QR, scan it in Telegram (Settings → Devices → Link Desktop Device), enter your
   2FA password if asked. Copy the printed session string. Use a fresh one only for this server.

## 2. Deploy

Railway → in the same project: New → GitHub Repo → `google-tasks-mcp`, then service Settings → Source → **Root Directory: `telegram`**. Railway builds the Dockerfile in this folder. Variables:

| Variable | Value |
|----------|-------|
| `MCP_SECRET` | `openssl rand -hex 32` (hex only, 64 chars) |
| `TELEGRAM_API_ID` | from my.telegram.org |
| `TELEGRAM_API_HASH` | from my.telegram.org |
| `TELEGRAM_SESSION_STRING` | from step 1 |
| `TELEGRAM_EXPOSED_TOOLS` | optional: `all` to allow sending/editing (default `read-only`) |

Settings → Networking → Generate Domain. `https://<domain>/health` should return `{"ok":true}`.

## 3. Add to Claude

Custom connector URL: `https://<domain>/mcp/<MCP_SECRET>`

Anyone with this URL can read your Telegram. Keep it private. To cut access: change `MCP_SECRET`,
and/or end the session in Telegram → Settings → Devices.
