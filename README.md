# google-tasks-mcp

MCP server for the Google Tasks API. It allows any AI agent (Claude, Cursor, and others) to read, create, update, and delete tasks via Google Tasks.

## Tools

| Tool | What it does |
|------|--------------|
| `list_task_lists` | Lists all task lists |
| `list_tasks` | Lists tasks from a list (filters: date, status) |
| `get_task` | Returns a single task by ID |
| `create_task` | Creates a task (`title`, `notes`, `due`, `parent`) |
| `update_task` | Updates any task field |
| `complete_task` | Marks a task as completed |
| `delete_task` | Permanently deletes a task |
| `move_task` | Moves/reorders a task |

---

## Setup (one-time)

### 1. Google Cloud Console

1. Go to [console.cloud.google.com](https://console.cloud.google.com/)
2. **Create a project** (or select an existing one)
3. Open **APIs & Services -> Library** -> find **"Tasks API"** -> Enable
4. Open **APIs & Services -> Credentials**
5. **Create Credentials -> OAuth client ID**
   - Application type: **Desktop app**
   - Name: `google-tasks-mcp`
6. Download the JSON file -> rename it to `.credentials.json` -> place it in the project root

### 2. Install dependencies

```bash
npm install
```

### 3. Authorize (one-time)

```bash
npm run auth
```

A browser window will open -> approve Google access -> tokens will be saved to `.tokens.json`.
After this, re-authorization is not required because tokens are refreshed automatically.

---

## Connect to Claude Desktop

Open `claude_desktop_config.json`:

- **macOS:** `~/Library/Application Support/Claude/claude_desktop_config.json`
- **Windows:** `%APPDATA%\Claude\claude_desktop_config.json`

Add:

```json
{
  "mcpServers": {
    "google-tasks": {
      "command": "node",
      "args": ["/ABSOLUTE/PATH/TO/google-tasks-mcp/src/index.js"]
    }
  }
}
```

Restart Claude Desktop -> new tools will appear in the interface.

## Connect to Claude Code

```bash
claude mcp add google-tasks -- node /ABSOLUTE/PATH/TO/google-tasks-mcp/src/index.js
```

## Connect to Cursor / Windsurf / other agents

Any agent that supports MCP (stdio transport):

```json
{
  "mcpServers": {
    "google-tasks": {
      "command": "node",
      "args": ["/ABSOLUTE/PATH/TO/google-tasks-mcp/src/index.js"]
    }
  }
}
```

---

## Remote deploy (Railway) + Claude custom connector

`npm start` runs the HTTP version (`src/http.js`, Streamable HTTP transport).
Credentials come from env vars instead of files.

### 1. Get a refresh token (once, on your laptop)

1. In Google Cloud: enable **Tasks API**, create an **OAuth client ID** of type **Desktop app**, save it as `.credentials.json`.
2. **OAuth consent screen → Publish app** (status "In production"). In "Testing" mode Google expires refresh tokens after 7 days.
   You'll see an "unverified app" warning on login: **Advanced → Go to … (unsafe)**. It's your own app, that's fine.
3. `npm install && npm run auth` → approve in the browser. The script prints `GOOGLE_CLIENT_ID` and `GOOGLE_REFRESH_TOKEN`.

### 2. Deploy

Railway → **New Project → Deploy from GitHub repo** → this repo. Variables:

| Variable | Value |
|----------|-------|
| `MCP_SECRET` | long random string, e.g. `openssl rand -hex 32` |
| `GOOGLE_CLIENT_ID` | from `.credentials.json` |
| `GOOGLE_CLIENT_SECRET` | from `.credentials.json` |
| `GOOGLE_REFRESH_TOKEN` | printed by `npm run auth` |

Then **Settings → Networking → Generate Domain**. Check `https://<domain>/health` → `{"ok":true}`.

### 3. Add to Claude

**Settings → Connectors → Add custom connector**, URL:

```
https://<domain>/mcp/<MCP_SECRET>
```

The secret in the path is the only protection: anyone with the URL can read and edit your tasks. Keep it private; to revoke, change `MCP_SECRET`.

---

## Telegram MCP

The `telegram/` folder deploys a Telegram MCP server as a second Railway service (Root Directory `telegram`). See [telegram/README.md](telegram/README.md).

---

## Example prompts for your agent

```
"Show all my tasks for this week"
"Create a task 'Open PR' with deadline 2026-03-05"
"Mark task X as completed"
"Move task Y to the top of the list"
```

---

## Project structure

```
google-tasks-mcp/
├── src/
│   ├── server.js         — MCP server (tools + handlers)
│   ├── index.js          — stdio entry (local agents)
│   ├── http.js           — HTTP entry (remote deploy)
│   ├── auth.js           — OAuth2 one-time setup
│   └── tasks-api.js      — Google Tasks API wrapper
├── .credentials.json     — (gitignored) your OAuth credentials
├── .tokens.json          — (gitignored) access + refresh tokens
├── .credentials.example.json
├── .gitignore
└── package.json
```

## Security

- `.credentials.json` and `.tokens.json` must **never be committed** (already in `.gitignore`)
- Tokens are refreshed automatically via the `googleapis` OAuth2 client
